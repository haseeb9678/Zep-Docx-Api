import { createHash, randomUUID } from "node:crypto";
import { dispatchCommittedJobs } from "../../common/jobs/job-dispatch.js";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { PDFDict, PDFDocument } from "pdf-lib";

import type { FileAsset } from "../../generated/prisma/client.js";
import { AppError } from "../../common/errors/app.error.js";
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../infrastructure/database/prisma.js";
import { getStorageProvider } from "../../infrastructure/storage/storage.service.js";
import { supportsPdfPageRotation } from "../pdf/pdf-coordinate.js";
import { fileRepository } from "./file.repository.js";
import { fileIdSchema, requestFileUploadSchema } from "./file.validation.js";
import type {
    FileAssetView,
    FileAuditContext,
} from "./file.types.js";
import { toFileAssetView } from "./file.types.js";

const MiB = 1024 * 1024;

const allowedActivePdfKeys = new Set([
    "/JavaScript",
    "/JS",
    "/OpenAction",
    "/AA",
    "/Launch",
    "/EmbeddedFiles",
    "/RichMedia",
]);


class UploadTooLargeError extends AppError {
    constructor() { super("Uploaded file exceeds the configured size limit", 413, "PAYLOAD_TOO_LARGE"); }
}

export const fileService = {
    async requestUpload(
        ownerId: string,
        input: unknown,
        audit: FileAuditContext = {}
    ): Promise<{
        asset: FileAssetView;
        uploadUrl: string;
        method: "PUT";
        requiredHeaders: Record<string, string>;
        expiresAt: string;
    }> {
        const request = requestFileUploadSchema.parse(input);
        const storage = getStorageProvider();
        const bucket = env.STORAGE_BUCKET;
        if (!bucket) {
            throw new AppError("File storage is not configured", 503, "SERVICE_UNAVAILABLE");
        }
        const maximumSize = request.purpose === "SOURCE_PDF"
            ? env.PDF_MAX_SOURCE_BYTES
            : env.STORAGE_MAX_FILE_SIZE_MB * MiB;
        if (request.sizeBytes > maximumSize) {
            throw new AppError(
                "File exceeds the configured size limit",
                413,
                "PAYLOAD_TOO_LARGE"
            );
        }

        const assetId = randomUUID();
        const uploadExpiresAt = new Date(
            Date.now() + env.STORAGE_PENDING_UPLOAD_TTL_SECONDS * 1000
        );
        const finalObjectKey = request.purpose === "PROFILE_PHOTO"
            ? `profiles/${ownerId}/${assetId}.png`
            : `assets/users/${ownerId}/${assetId}/${randomUUID()}.pdf`;
        const temporaryObjectKey = getTemporaryKey(ownerId, assetId);

        let asset: Awaited<ReturnType<typeof prisma.fileAsset.create>>;
        try {
            asset = await prisma.$transaction(async (tx) => {
                const activeCount = await tx.fileAsset.count({
                    where: {
                        ownerId,
                        deletedAt: null,
                        status: { in: ["PENDING", "UPLOADED"] },
                        uploadExpiresAt: { gt: new Date() },
                    },
                });
                if (activeCount >= env.STORAGE_MAX_PENDING_UPLOADS) {
                    throw new AppError(
                        "Too many pending uploads",
                        429,
                        "TOO_MANY_REQUESTS"
                    );
                }

                const startOfDay = new Date();
                startOfDay.setUTCHours(0, 0, 0, 0);
                const dailyUsage = await tx.fileAsset.aggregate({
                    where: {
                        ownerId,
                        createdAt: { gte: startOfDay },
                        status: { in: ["PENDING", "UPLOADED", "READY"] },
                    },
                    _sum: { sizeBytes: true },
                });
                const usedBytes = dailyUsage._sum.sizeBytes ?? 0n;
                const dailyLimit = BigInt(env.STORAGE_MAX_DAILY_UPLOAD_MB) *
                    BigInt(MiB);
                if (usedBytes + BigInt(request.sizeBytes) > dailyLimit) {
                    throw new AppError(
                        "Daily upload quota exceeded",
                        429,
                        "TOO_MANY_REQUESTS"
                    );
                }

                const created = await tx.fileAsset.create({
                    data: {
                        id: assetId,
                        ownerId,
                        provider: "AWS_S3",
                        bucket,
                        objectKey: finalObjectKey,
                        temporaryObjectKey,
                        originalFilename: request.filename,
                        mimeType: request.mimeType,
                        sizeBytes: BigInt(request.sizeBytes),
                        purpose: request.purpose,
                        status: "PENDING",
                        uploadExpiresAt,
                    },
                });
                await tx.auditEvent.create({
                    select: { id: true },
                    data: {
                        actorType: "USER",
                        actorUserId: ownerId,
                        eventType: "FILE_UPLOAD_REQUESTED",
                        entityType: "FileAsset",
                        entityId: assetId,
                        metadata: { purpose: request.purpose },
                        ...auditData(audit),
                    },
                });
                return created;
            }, {
                isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
                maxWait: 5_000,
                timeout: 10_000,
            });
        } catch (error) {
            if (isSerializationConflict(error)) {
                throw new AppError(
                    "Upload quota changed concurrently; retry the request",
                    409,
                    "CONFLICT"
                );
            }
            throw error;
        }

        const expiresAt = new Date(
            Date.now() + env.STORAGE_UPLOAD_URL_TTL_SECONDS * 1000
        );
        try {
            const presigned = await storage.createPresignedUploadUrl({
                bucket: asset.bucket,
                key: temporaryObjectKey,
                contentType: request.mimeType,
                sizeBytes: request.sizeBytes,
                expiresInSeconds: env.STORAGE_UPLOAD_URL_TTL_SECONDS,
            });
            return {
                asset: toFileAssetView(asset),
                uploadUrl: presigned.url,
                method: "PUT",
                requiredHeaders: presigned.requiredHeaders,
                expiresAt: expiresAt.toISOString(),
            };
        } catch (error) {
            await prisma.fileAsset.updateMany({
                where: { id: assetId, ownerId, status: "PENDING" },
                data: { status: "FAILED" },
            });
            logger.error(
                {
                    assetId,
                    errorName: error instanceof Error ? error.name : "UnknownError",
                },
                "Could not create file upload URL"
            );
            if (error instanceof AppError) throw error;
            throw new AppError(
                "Could not create a file upload URL",
                503,
                "SERVICE_UNAVAILABLE"
            );
        }
    },

    async confirmUpload(ownerId: string, assetIdValue: unknown, audit: FileAuditContext = {}, signal?: AbortSignal): Promise<FileAssetView> {
        const assetId = fileIdSchema.parse(assetIdValue);
        const current = await fileRepository.findOwnedAsset(ownerId, assetId);
        if (!current || current.provider !== "AWS_S3") throw notFound();
        if (current.status !== "PENDING") return toFileAssetView(current);
        if (!current.uploadExpiresAt || current.uploadExpiresAt <= new Date()) {
            throw new AppError("Upload has expired. Choose the PDF again.", 409, "CONFLICT");
        }
        const metadata = await getStorageProvider().headObject({ bucket: current.bucket, key: current.temporaryObjectKey ?? getTemporaryKey(ownerId, assetId), signal }).catch(error => {
            if (isStorageNotFound(error)) throw new AppError("Upload did not reach storage. Choose the PDF and upload again.", 409, "CONFLICT");
            throw error;
        });
        assertExpectedSize(metadata.contentLength, current.sizeBytes, maxFileSizeForPurpose(current.purpose));
        if (metadata.contentType?.toLowerCase() !== current.mimeType) {
            throw new AppError("Uploaded file type does not match the authorized type", 415, "UNSUPPORTED_MEDIA_TYPE");
        }
        if (!metadata.versionId || metadata.versionId === "null" || !metadata.eTag) {
            throw new AppError("Versioned file storage is required", 503, "SERVICE_UNAVAILABLE");
        }
        await prisma.$transaction(async tx => {
            const changed = await tx.fileAsset.updateMany({
                where: { id: assetId, ownerId, status: "PENDING", deletedAt: null, uploadExpiresAt: { gt: new Date() } },
                data: { status: "UPLOADED" },
            });
            if (!changed.count) return;
            await tx.outboxEvent.create({ data: {
                id: assetId, eventType: "FILE_VERIFICATION_REQUESTED", aggregateType: "FileAsset", aggregateId: assetId,
                payload: { ownerId, versionId: metadata.versionId!, eTag: metadata.eTag!, audit: auditData(audit) },
            } });
        });
        await dispatchCommittedJobs({ fileJobId: assetId });
        return resolveLostConfirmation(ownerId, assetId);
    },

    /** Worker only. The READY transaction fences publication with the durable outbox lease. */
    async verifyUpload(ownerId: string, assetId: string, jobId: string, lockToken: string,
        versionId: string, eTag: string, signal?: AbortSignal, audit: FileAuditContext = {}): Promise<FileAssetView> {
        const claim = await fileRepository.findOwnedAsset(ownerId, assetId);
        if (!claim || claim.provider !== "AWS_S3") throw notFound();
        if (claim.status !== "UPLOADED") {
            await prisma.outboxEvent.updateMany({
                where: { id: jobId, status: "PROCESSING", lockToken, lockExpiresAt: { gt: new Date() } },
                data: { status: "PROCESSED", processedAt: new Date(), lockToken: null, lockExpiresAt: null },
            });
            return toFileAssetView(claim);
        }
        const storage = getStorageProvider();
        // File identity is immutable in PostgreSQL. S3's destination precondition also fences stale copies.
        const destinationKey = claim.objectKey;
        const temporaryKey = claim.temporaryObjectKey
            ?? getTemporaryKey(ownerId, assetId);
        try {
            const temporaryMetadata = { versionId, eTag };
            const source = await storage.getObjectStream({
                bucket: claim.bucket,
                key: temporaryKey,
                versionId: temporaryMetadata.versionId,
                ifMatch: temporaryMetadata.eTag,
                signal,
            });
            const maximumSize = maxFileSizeForPurpose(claim.purpose);
            assertExpectedSize(source.contentLength, claim.sizeBytes, maximumSize);
            const { bytes, checksum } = await readBoundedObject(
                source.stream,
                Number(claim.sizeBytes),
                maximumSize,
                signal
            );
            let pdfPageCount: number | null = null;
            if (claim.purpose === "PROFILE_PHOTO") {
                await validateProfilePhoto(bytes);
            } else {
                pdfPageCount = await validatePdf(bytes);
            }

            try { await storage.copyObject({
                sourceBucket: claim.bucket,
                sourceKey: temporaryKey,
                sourceVersionId: versionId,
                sourceETag: eTag,
                bucket: claim.bucket,
                key: destinationKey,
                ifNoneMatch: "*",
                contentType: claim.mimeType,
                metadata: { sha256: checksum },
                signal,
            }); } catch (error) {
                // An interrupted attempt may already have copied it. Independently verify the existing bytes below.
                if (!(typeof error === "object" && error !== null &&
                    (("name" in error && error.name === "PreconditionFailed") ||
                    ("$metadata" in error && (error.$metadata as { httpStatusCode?: number })?.httpStatusCode === 412)))) throw error;
            }
            const finalMetadata = await storage.headObject({
                bucket: claim.bucket,
                key: destinationKey,
                signal,
            });

            assertExpectedSize(
                finalMetadata.contentLength,
                claim.sizeBytes,
                maximumSize
            );

            const expectedChecksum = Buffer
                .from(checksum, "hex")
                .toString("base64");

            const hasFullObjectChecksum =
                finalMetadata.checksumType === "FULL_OBJECT" &&
                !!finalMetadata.checksumSha256;

            if (hasFullObjectChecksum) {
                if (finalMetadata.checksumSha256 !== expectedChecksum) {
                    throw new AppError(
                        "Stored file verification failed",
                        400,
                        "BAD_USER_INPUT"
                    );
                }
            } else {
                const finalObject = await storage.getObjectStream({
                    bucket: claim.bucket,
                    key: destinationKey,
                    versionId: finalMetadata.versionId,
                    ifMatch: finalMetadata.eTag,
                    signal,
                });

                assertExpectedSize(
                    finalObject.contentLength,
                    claim.sizeBytes,
                    maximumSize
                );

                const finalChecksum = await checksumStream(
                    finalObject.stream,
                    Number(claim.sizeBytes),
                    maximumSize,
                    signal
                );

                if (finalChecksum !== checksum) {
                    throw new AppError(
                        "Stored file verification failed",
                        400,
                        "BAD_USER_INPUT"
                    );
                }
            }

            const verifiedAt = new Date();
            const ready = await prisma.$transaction(async (tx) => {
                const lease = await tx.outboxEvent.updateMany({
                    where: { id: jobId, status: "PROCESSING", lockToken, lockExpiresAt: { gt: new Date() } },
                    data: { status: "PROCESSED", processedAt: new Date(), lockToken: null, lockExpiresAt: null },
                });
                if (lease.count !== 1) throw new AppError("Verification lease was lost", 409, "CONFLICT");
                const updated = await tx.fileAsset.updateMany({
                    where: {
                        id: assetId,
                        ownerId,
                        status: "UPLOADED",
                        updatedAt: claim.updatedAt,
                        deletedAt: null,
                    },
                    data: {
                        status: "READY",
                        checksum,
                        pdfPageCount,
                        verifiedAt,
                    },
                });
                if (updated.count !== 1) {
                    throw new AppError(
                        "Upload confirmation claim was lost",
                        409,
                        "CONFLICT"
                    );
                }
                await tx.auditEvent.create({
                    select: { id: true },
                    data: {
                        actorType: "USER",
                        actorUserId: ownerId,
                        eventType: "FILE_UPLOAD_CONFIRMED",
                        entityType: "FileAsset",
                        entityId: assetId,
                        metadata: { sizeBytes: bytes.byteLength },
                        ...auditData(audit),
                    },
                });
                return tx.fileAsset.findFirstOrThrow({
                    where: { id: assetId, ownerId, status: "READY" },
                });
            });
            return toFileAssetView(ready);
        } catch (error) {
            // A different lease may have published this immutable key. Cleanup is handled from terminal file state.
            throw error;
        }
    },

    async requireOwnedProfilePhoto(ownerId: string, value: unknown): Promise<void> {
        const asset = await fileRepository.findOwnedAsset(ownerId, fileIdSchema.parse(value));
        if (asset?.purpose !== "PROFILE_PHOTO") throw notFound();
    },

    async getOwnedAsset(ownerId: string, assetIdValue: unknown): Promise<FileAssetView> {
        const assetId = fileIdSchema.parse(assetIdValue);
        const asset = await fileRepository.findOwnedAsset(ownerId, assetId);
        if (!asset) throw notFound();
        return toFileAssetView(asset);
    },

    async requestDownload(
        ownerId: string,
        assetIdValue: unknown,
        audit: FileAuditContext = {},
        signal?: AbortSignal
    ): Promise<{ downloadUrl: string; expiresAt: string }> {
        const assetId = fileIdSchema.parse(assetIdValue);
        const asset = await fileRepository.findOwnedAsset(ownerId, assetId);
        if (!asset || asset.status !== "READY" || asset.provider !== "AWS_S3") throw notFound();

        const expiresAt = new Date(
            Date.now() + env.STORAGE_DOWNLOAD_URL_TTL_SECONDS * 1000
        );
        try {
            const downloadUrl = await getStorageProvider()
                .createPresignedDownloadUrl({
                    bucket: asset.bucket,
                    key: asset.objectKey,
                    filename: asset.originalFilename,
                    mimeType: asset.mimeType,
                    expiresInSeconds: env.STORAGE_DOWNLOAD_URL_TTL_SECONDS,
                    signal,
                });
            await prisma.auditEvent.create({
                select: { id: true },
                data: {
                    actorType: "USER",
                    actorUserId: ownerId,
                    eventType: "FILE_DOWNLOAD_AUTHORIZED",
                    entityType: "FileAsset",
                    entityId: assetId,
                    ...auditData(audit),
                },
            });
            return { downloadUrl, expiresAt: expiresAt.toISOString() };
        } catch (error) {
            if (error instanceof AppError) throw error;
            logger.error(
                {
                    assetId,
                    errorName: error instanceof Error ? error.name : "UnknownError",
                },
                "Could not create file download URL"
            );
            throw new AppError(
                "Could not create a file download URL",
                503,
                "SERVICE_UNAVAILABLE"
            );
        }
    },

    async cancelUpload(
        ownerId: string,
        assetIdValue: unknown,
        audit: FileAuditContext = {},
        signal?: AbortSignal
    ): Promise<void> {
        const assetId = fileIdSchema.parse(assetIdValue);
        const asset = await fileRepository.findOwnedAssetIncludingDeleted(ownerId, assetId);
        if (!asset) throw notFound();
        if (asset.status === "DELETED" && asset.temporaryCleanedAt) return;
        if (asset.status === "READY") {
            throw new AppError(
                "Verified files cannot be cancelled",
                409,
                "CONFLICT"
            );
        }
        if (asset.status !== "DELETED") {
            if (asset.status !== "PENDING") {
                throw new AppError(
                    "Upload cannot be cancelled while confirmation is in progress",
                    409,
                    "CONFLICT"
                );
            }
            await prisma.$transaction(async (tx) => {
                const changed = await tx.fileAsset.updateMany({
                    where: {
                        id: assetId,
                        ownerId,
                        status: "PENDING",
                        deletedAt: null,
                    },
                    data: { status: "DELETED", deletedAt: new Date() },
                });
                if (changed.count !== 1) {
                    throw new AppError("Upload cannot be cancelled", 409, "CONFLICT");
                }
                await tx.auditEvent.create({
                    select: { id: true },
                    data: {
                        actorType: "USER",
                        actorUserId: ownerId,
                        eventType: "FILE_UPLOAD_CANCELLED",
                        entityType: "FileAsset",
                        entityId: assetId,
                        ...auditData(audit),
                    },
                });
            });
        }

        try {
            await getStorageProvider().deleteObject({
                bucket: asset.bucket,
                key: asset.temporaryObjectKey ?? getTemporaryKey(ownerId, assetId),
                signal,
            });
            if (asset.uploadExpiresAt && asset.uploadExpiresAt <= new Date()) {
                await prisma.fileAsset.updateMany({
                    where: {
                        id: assetId,
                        ownerId,
                        status: "DELETED",
                        temporaryCleanedAt: null,
                    },
                    data: { temporaryCleanedAt: new Date() },
                });
            }
        } catch (error) {
            logger.error(
                {
                    assetId,
                    errorName: error instanceof Error ? error.name : "UnknownError",
                },
                "Could not remove cancelled upload object"
            );
            throw new AppError(
                "Upload was cancelled but temporary object cleanup failed",
                503,
                "SERVICE_UNAVAILABLE"
            );
        }
    },
};

const resolveLostConfirmation = async (
    ownerId: string,
    assetId: string
): Promise<FileAssetView> => {
    const current = await fileRepository.findOwnedAsset(ownerId, assetId);
    if (current) return toFileAssetView(current);
    throw notFound();
};

const getTemporaryKey = (ownerId: string, assetId: string): string =>
    `temporary/users/${ownerId}/${assetId}/upload`;

async function validateProfilePhoto(bytes: Buffer): Promise<void> {
    const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    try {
        if (bytes.length < 45 || !bytes.subarray(0, 8).equals(pngSignature) ||
            bytes.readUInt32BE(8) !== 13 || bytes.toString("ascii", 12, 16) !== "IHDR") {
            throw new Error("Invalid PNG header");
        }
        const width = bytes.readUInt32BE(16);
        const height = bytes.readUInt32BE(20);
        if (width < 1 || height < 1 || width > 192 || height > 192 ||
            bytes.includes("acTL") || bytes.toString("ascii", bytes.length - 8, bytes.length - 4) !== "IEND") {
            throw new Error("Unsupported PNG");
        }
        const pdf = await PDFDocument.create();
        await pdf.embedPng(bytes);
    } catch {
        throw new AppError("Upload a supported PNG profile photo", 415, "UNSUPPORTED_MEDIA_TYPE");
    }
}

const maxFileSizeForPurpose = (purpose: string): number =>
    purpose === "SOURCE_PDF"
        ? env.PDF_MAX_SOURCE_BYTES
        : env.STORAGE_MAX_FILE_SIZE_MB * MiB;

const assertExpectedSize = (
    actual: number,
    expected: bigint,
    maximumSize = env.STORAGE_MAX_FILE_SIZE_MB * MiB
): void => {
    if (actual > maximumSize) {
        throw new UploadTooLargeError();
    }
    if (BigInt(actual) !== expected) {
        throw new AppError(
            "Uploaded file size does not match the requested size",
            400,
            "BAD_USER_INPUT"
        );
    }
};

const readBoundedObject = async (
    stream: Readable,
    expectedSize: number,
    maximumSize: number,
    signal?: AbortSignal
): Promise<{ bytes: Buffer; checksum: string }> => {
    if (
        !Number.isSafeInteger(expectedSize) ||
        expectedSize < 1 ||
        expectedSize > maximumSize
    ) {
        stream.destroy();
        throw new UploadTooLargeError();
    }

    const bytes = Buffer.allocUnsafe(expectedSize);
    const hash = createHash("sha256");

    let total = 0;

    const sink = new Writable({
        write(chunk: Buffer | string, _encoding, callback) {
            const buffer = Buffer.isBuffer(chunk)
                ? chunk
                : Buffer.from(chunk);

            if (total + buffer.byteLength > maximumSize) {
                callback(new UploadTooLargeError());
                return;
            }

            if (total + buffer.byteLength > expectedSize) {
                callback(
                    new AppError(
                        "Uploaded file size does not match the requested size",
                        400,
                        "BAD_USER_INPUT"
                    )
                );
                return;
            }

            buffer.copy(bytes, total);
            hash.update(buffer);

            total += buffer.byteLength;
            callback();
        },
    });

    await pipeline(
        stream,
        sink,
        signal ? { signal } : {}
    );

    if (total !== expectedSize) {
        throw new AppError(
            "Uploaded file size does not match the requested size",
            400,
            "BAD_USER_INPUT"
        );
    }

    return {
        bytes,
        checksum: hash.digest("hex"),
    };
};

const checksumStream = async (
    stream: Readable,
    expectedSize: number,
    maximumSize: number,
    signal?: AbortSignal
): Promise<string> => {
    const hash = createHash("sha256");
    let total = 0;
    const sink = new Writable({
        write(chunk: Buffer | string, _encoding, callback) {
            const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            total += buffer.byteLength;
            if (total > maximumSize) {
                callback(new UploadTooLargeError());
                return;
            }
            hash.update(buffer);
            callback();
        },
    });
    await pipeline(stream, sink, signal ? { signal } : {});
    if (total !== expectedSize) {
        throw new AppError(
            "Stored file size does not match its verified size",
            400,
            "BAD_USER_INPUT"
        );
    }
    return hash.digest("hex");
};

export const validatePdf = async (bytes: Buffer): Promise<number> => {
    if (bytes.length > env.PDF_MAX_SOURCE_BYTES) {
        throw new AppError("PDF exceeds the configured source size limit", 413, "PAYLOAD_TOO_LARGE");
    }
    if (bytes.length < 5 || bytes.subarray(0, 5).toString("ascii") !== "%PDF-") {
        throw new AppError("Uploaded file is not a PDF", 415, "UNSUPPORTED_MEDIA_TYPE");
    }
    let document: PDFDocument;
    try {
        document = await PDFDocument.load(bytes, {
            ignoreEncryption: true,
            throwOnInvalidObject: true,
            updateMetadata: false,
        });
    } catch {
        throw new AppError("Uploaded PDF is corrupted or unsupported", 400, "BAD_USER_INPUT");
    }
    if (document.isEncrypted) {
        throw new AppError("Password-protected PDFs are not supported", 400, "BAD_USER_INPUT");
    }
    const pageCount = document.getPageCount();
    if (pageCount < 1 || pageCount > env.PDF_MAX_SOURCE_PAGES) {
        throw new AppError("PDF page count is outside the supported range", 400, "BAD_USER_INPUT");
    }
    if (document.getPages().some((page) => !supportsPdfPageRotation(page))) {
        throw new AppError("PDF pages with rotation are not supported", 400, "BAD_USER_INPUT");
    }
    const objects = document.context.enumerateIndirectObjects();
    if (objects.length > 100_000) {
        throw new AppError("PDF structure is too complex", 400, "BAD_USER_INPUT");
    }
    for (const [, object] of objects) {
        if (!(object instanceof PDFDict)) continue;
        if (object.keys().some((key) => allowedActivePdfKeys.has(key.toString()))) {
            throw new AppError(
                "PDF contains unsupported active or embedded content",
                400,
                "BAD_USER_INPUT"
            );
        }
    }
    return pageCount;
};

export const ensureVerifiedPdfPageCount = async (
    asset: FileAsset,
    signal?: AbortSignal
): Promise<number> => {
    if (
        asset.status !== "READY" ||
        asset.purpose !== "SOURCE_PDF" ||
        asset.mimeType !== "application/pdf" ||
        !asset.verifiedAt ||
        !asset.checksum
    ) {
        throw new AppError(
            "A verified PDF source asset is required",
            409,
            "CONFLICT"
        );
    }
    if (asset.pdfPageCount !== null) {
        if (asset.pdfPageCount < 1 || asset.pdfPageCount > env.PDF_MAX_SOURCE_PAGES) {
            throw new AppError("PDF page count is outside the supported range", 400, "BAD_USER_INPUT");
        }
        return asset.pdfPageCount;
    }

    const storage = getStorageProvider();
    const object = await storage.getObjectStream({
        bucket: asset.bucket,
        key: asset.objectKey,
        signal,
    });
    assertExpectedSize(object.contentLength, asset.sizeBytes, env.PDF_MAX_SOURCE_BYTES);
    const { bytes, checksum } = await readBoundedObject(
        object.stream,
        Number(asset.sizeBytes),
        env.PDF_MAX_SOURCE_BYTES,
        signal
    );
    if (checksum !== asset.checksum) {
        throw new AppError(
            "Stored file checksum does not match verified metadata",
            409,
            "CONFLICT"
        );
    }
    const pdfPageCount = await validatePdf(bytes);
    const saved = await prisma.fileAsset.updateMany({
        where: {
            id: asset.id,
            ownerId: asset.ownerId,
            status: "READY",
            checksum: asset.checksum,
            pdfPageCount: null,
        },
        data: { pdfPageCount },
    });
    if (saved.count === 1) return pdfPageCount;

    const latest = await prisma.fileAsset.findUnique({
        where: { id: asset.id },
        select: { pdfPageCount: true },
    });
    if (latest?.pdfPageCount) return latest.pdfPageCount;
    throw new AppError(
        "PDF metadata changed while it was being verified",
        409,
        "CONFLICT"
    );
};

const auditData = (audit: FileAuditContext) => ({
    ...(audit.ipAddress && { ipAddress: audit.ipAddress.slice(0, 45) }),
    ...(audit.userAgent && { userAgent: audit.userAgent.slice(0, 1024) }),
    ...(audit.requestId && { requestId: audit.requestId.slice(0, 128) }),
});

const deleteObjectAfterFailure = async (
    storage: ReturnType<typeof getStorageProvider>,
    location: { bucket: string; key: string },
    assetId: string
): Promise<void> => {
    try {
        await storage.deleteObject(location);
    } catch (error) {
        logger.error(
            {
                assetId,
                errorName: error instanceof Error ? error.name : "UnknownError",
            },
            "Could not clean up failed file upload"
        );
    }
};

const isStorageNotFound = (error: unknown): boolean => {
    if (typeof error !== "object" || error === null) return false;
    if ("$metadata" in error) {
        const metadata = error.$metadata;
        if (
            typeof metadata === "object" &&
            metadata !== null &&
            "httpStatusCode" in metadata &&
            metadata.httpStatusCode === 404
        ) return true;
    }
    return "name" in error &&
        (error.name === "NoSuchKey" || error.name === "NotFound");
};

const notFound = (): AppError =>
    new AppError("File asset not found", 404, "NOT_FOUND");

const isSerializationConflict = (error: unknown): boolean =>
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2034";
