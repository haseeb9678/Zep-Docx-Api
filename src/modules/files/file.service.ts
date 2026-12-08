import { createHash, randomUUID } from "node:crypto";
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
import { fileRepository } from "./file.repository.js";
import { fileIdSchema, requestFileUploadSchema } from "./file.validation.js";
import type {
    FileAssetView,
    FileAuditContext,
} from "./file.types.js";
import { toFileAssetView } from "./file.types.js";

const MiB = 1024 * 1024;
const CLAIM_LEASE_MS = 15 * 60 * 1000;
const allowedActivePdfKeys = new Set([
    "/JavaScript",
    "/JS",
    "/OpenAction",
    "/AA",
    "/Launch",
    "/EmbeddedFiles",
    "/RichMedia",
]);
const MAX_ACTIVE_CONFIRMATIONS = 1;
let activeConfirmations = 0;

class UploadTooLargeError extends Error {}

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
        const maximumSize = env.STORAGE_MAX_FILE_SIZE_MB * MiB;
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
        const finalObjectKey = `assets/users/${ownerId}/${assetId}/${randomUUID()}.pdf`;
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
                        provider: env.STORAGE_PROVIDER,
                        bucket,
                        objectKey: finalObjectKey,
                        temporaryObjectKey,
                        originalFilename: request.filename,
                        mimeType: "application/pdf",
                        sizeBytes: BigInt(request.sizeBytes),
                        purpose: request.purpose,
                        status: "PENDING",
                        uploadExpiresAt,
                    },
                });
                await tx.auditEvent.create({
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
                contentType: "application/pdf",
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

    async confirmUpload(
        ownerId: string,
        assetIdValue: unknown,
        audit: FileAuditContext = {},
        signal?: AbortSignal
    ): Promise<FileAssetView> {
        const assetId = fileIdSchema.parse(assetIdValue);
        const current = await fileRepository.findOwnedAsset(ownerId, assetId);
        if (!current) throw notFound();
        if (current.status === "READY") return toFileAssetView(current);

        const now = new Date();
        if (!current.uploadExpiresAt || current.uploadExpiresAt <= now) {
            await prisma.fileAsset.updateMany({
                where: { id: assetId, ownerId, status: { in: ["PENDING", "UPLOADED"] } },
                data: { status: "FAILED" },
            });
            throw new AppError("Upload has expired", 409, "CONFLICT");
        }

        const storage = getStorageProvider();
        let claim: Awaited<ReturnType<typeof fileRepository.findOwnedAsset>> = null;
        if (current.status === "PENDING") {
            const claimed = await fileRepository.updateOwnedAsset(
                {
                    id: assetId,
                    ownerId,
                    status: "PENDING",
                    deletedAt: null,
                    uploadExpiresAt: { gt: now },
                },
                { status: "UPLOADED" }
            );
            if (claimed.count !== 1) {
                return resolveLostConfirmation(ownerId, assetId);
            }
        } else if (current.status === "UPLOADED") {
            const leaseExpiredAt = new Date(Date.now() - CLAIM_LEASE_MS);
            if (current.updatedAt > leaseExpiredAt) {
                throw new AppError(
                    "Upload confirmation is already in progress",
                    409,
                    "CONFLICT"
                );
            }
            const claimed = await fileRepository.updateOwnedAsset(
                {
                    id: assetId,
                    ownerId,
                    status: "UPLOADED",
                    updatedAt: current.updatedAt,
                    uploadExpiresAt: { gt: now },
                },
                { status: "UPLOADED" }
            );
            if (claimed.count !== 1) {
                return resolveLostConfirmation(ownerId, assetId);
            }
        } else {
            throw new AppError("Upload cannot be confirmed", 409, "CONFLICT");
        }

        claim = await fileRepository.findOwnedAsset(ownerId, assetId);
        if (!claim || claim.status !== "UPLOADED") {
            throw new AppError("Upload confirmation claim was lost", 409, "CONFLICT");
        }

        const temporaryKey = claim.temporaryObjectKey
            ?? getTemporaryKey(ownerId, assetId);
        let verificationStarted = false;
        try {
            return await withConfirmationSlot(signal, async () => {
                verificationStarted = true;
                if (claim.uploadExpiresAt && claim.uploadExpiresAt <= new Date()) {
                    throw new AppError("Upload has expired", 409, "CONFLICT");
                }
                const temporaryMetadata = await storage.headObject({
                    bucket: claim.bucket,
                    key: temporaryKey,
                    signal,
                });
                assertExpectedSize(temporaryMetadata.contentLength, claim.sizeBytes);

                const source = await storage.getObjectStream({
                    bucket: claim.bucket,
                    key: temporaryKey,
                    signal,
                });
                assertExpectedSize(source.contentLength, claim.sizeBytes);
                const { bytes, checksum } = await readBoundedObject(
                    source.stream,
                    Number(claim.sizeBytes),
                    signal
                );
                const pdfPageCount = await validatePdf(bytes);

                await storage.uploadStream({
                    bucket: claim.bucket,
                    key: claim.objectKey,
                    body: Readable.from([bytes]),
                    contentLength: bytes.byteLength,
                    contentType: "application/pdf",
                    metadata: { sha256: checksum },
                    signal,
                });
                const finalMetadata = await storage.headObject({
                    bucket: claim.bucket,
                    key: claim.objectKey,
                    signal,
                });
                assertExpectedSize(finalMetadata.contentLength, claim.sizeBytes);
                const finalObject = await storage.getObjectStream({
                    bucket: claim.bucket,
                    key: claim.objectKey,
                    signal,
                });
                assertExpectedSize(finalObject.contentLength, claim.sizeBytes);
                const finalChecksum = await checksumStream(
                    finalObject.stream,
                    Number(claim.sizeBytes),
                    signal
                );
                if (finalChecksum !== checksum) {
                    throw new AppError(
                        "Stored file verification failed",
                        400,
                        "BAD_USER_INPUT"
                    );
                }

                const verifiedAt = new Date();
                const ready = await prisma.$transaction(async (tx) => {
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
            });
        } catch (error) {
            if (!verificationStarted) {
                await prisma.fileAsset.updateMany({
                    where: {
                        id: assetId,
                        ownerId,
                        status: "UPLOADED",
                        updatedAt: claim.updatedAt,
                    },
                    data: { status: "PENDING" },
                });
                throw error;
            }
            const failed = await prisma.fileAsset.updateMany({
                where: {
                    id: assetId,
                    ownerId,
                    status: "UPLOADED",
                    updatedAt: claim.updatedAt,
                },
                data: { status: "FAILED" },
            });
            let cleanupSafe = failed.count === 1;
            if (!cleanupSafe) {
                const latest = await fileRepository.findOwnedAssetIncludingDeleted(
                    ownerId,
                    assetId
                );
                if (latest?.status === "READY") return toFileAssetView(latest);
                if (
                    latest?.status === "UPLOADED" &&
                    latest.updatedAt.getTime() !== claim.updatedAt.getTime()
                ) {
                    throw new AppError(
                        "Upload confirmation claim was replaced",
                        409,
                        "CONFLICT"
                    );
                }
                cleanupSafe = latest?.status === "DELETED" ||
                    latest?.status === "FAILED";
            }
            if (cleanupSafe) {
                await deleteObjectAfterFailure(storage, {
                    bucket: claim.bucket,
                    key: claim.objectKey,
                }, assetId);
                await deleteObjectAfterFailure(storage, {
                    bucket: claim.bucket,
                    key: temporaryKey,
                }, assetId);
            } else {
                throw new AppError(
                    "Upload state changed before verification completed",
                    409,
                    "CONFLICT"
                );
            }
            if (error instanceof AppError) throw error;
            if (isStorageNotFound(error)) {
                throw new AppError(
                    "Uploaded object was not found",
                    409,
                    "CONFLICT"
                );
            }
            if (error instanceof UploadTooLargeError) {
                throw new AppError(
                    "Uploaded file exceeds the configured size limit",
                    413,
                    "PAYLOAD_TOO_LARGE"
                );
            }
            logger.error(
                {
                    assetId,
                    errorName: error instanceof Error ? error.name : "UnknownError",
                },
                "Could not confirm uploaded file"
            );
            if (signal?.aborted) {
                throw new AppError("Upload confirmation was cancelled", 409, "CONFLICT");
            }
            throw new AppError(
                "Could not verify uploaded file",
                503,
                "SERVICE_UNAVAILABLE"
            );
        }
    },

    async getOwnedAsset(ownerId: string, assetIdValue: unknown): Promise<FileAssetView> {
        const assetId = fileIdSchema.parse(assetIdValue);
        const asset = await fileRepository.findOwnedAsset(ownerId, assetId);
        if (!asset || asset.status !== "READY") throw notFound();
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
        if (!asset || asset.status !== "READY") throw notFound();

        const expiresAt = new Date(
            Date.now() + env.STORAGE_DOWNLOAD_URL_TTL_SECONDS * 1000
        );
        try {
            const downloadUrl = await getStorageProvider()
                .createPresignedDownloadUrl({
                    bucket: asset.bucket,
                    key: asset.objectKey,
                    filename: asset.originalFilename,
                    expiresInSeconds: env.STORAGE_DOWNLOAD_URL_TTL_SECONDS,
                    signal,
                });
            await prisma.auditEvent.create({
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
    if (current?.status === "READY") return toFileAssetView(current);
    throw new AppError(
        "Upload confirmation is already in progress",
        409,
        "CONFLICT"
    );
};

const getTemporaryKey = (ownerId: string, assetId: string): string =>
    `temporary/users/${ownerId}/${assetId}/upload`;

const assertExpectedSize = (actual: number, expected: bigint): void => {
    if (actual > env.STORAGE_MAX_FILE_SIZE_MB * MiB) {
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
    signal?: AbortSignal
): Promise<{ bytes: Buffer; checksum: string }> => {
    const chunks: Buffer[] = [];
    let total = 0;
    const hash = createHash("sha256");
    const sink = new Writable({
        write(chunk: Buffer | string, _encoding, callback) {
            const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            total += buffer.byteLength;
            if (total > env.STORAGE_MAX_FILE_SIZE_MB * MiB) {
                callback(new UploadTooLargeError());
                return;
            }
            hash.update(buffer);
            chunks.push(buffer);
            callback();
        },
    });
    await pipeline(stream, sink, signal ? { signal } : {});
    if (total !== expectedSize) {
        throw new AppError(
            "Uploaded file size does not match the requested size",
            400,
            "BAD_USER_INPUT"
        );
    }
    return {
        bytes: Buffer.concat(chunks, total),
        checksum: hash.digest("hex"),
    };
};

const withConfirmationSlot = async <T>(
    signal: AbortSignal | undefined,
    operation: () => Promise<T>
): Promise<T> => {
    if (signal?.aborted) {
        throw new AppError("Upload confirmation was cancelled", 409, "CONFLICT");
    }

    if (activeConfirmations >= MAX_ACTIVE_CONFIRMATIONS) {
        throw new AppError(
            "File verification capacity is busy; retry shortly",
            429,
            "TOO_MANY_REQUESTS"
        );
    }
    activeConfirmations += 1;

    try {
        if (signal?.aborted) {
            throw new AppError("Upload confirmation was cancelled", 409, "CONFLICT");
        }
        return await operation();
    } finally {
        activeConfirmations -= 1;
    }
};

const checksumStream = async (
    stream: Readable,
    expectedSize: number,
    signal?: AbortSignal
): Promise<string> => {
    const hash = createHash("sha256");
    let total = 0;
    const sink = new Writable({
        write(chunk: Buffer | string, _encoding, callback) {
            const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            total += buffer.byteLength;
            if (total > env.STORAGE_MAX_FILE_SIZE_MB * MiB) {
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
    if (pageCount < 1 || pageCount > 1000) {
        throw new AppError("PDF page count is outside the supported range", 400, "BAD_USER_INPUT");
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
    if (asset.pdfPageCount !== null) return asset.pdfPageCount;

    const storage = getStorageProvider();
    const object = await storage.getObjectStream({
        bucket: asset.bucket,
        key: asset.objectKey,
        signal,
    });
    assertExpectedSize(object.contentLength, asset.sizeBytes);
    const { bytes, checksum } = await readBoundedObject(
        object.stream,
        Number(asset.sizeBytes),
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
