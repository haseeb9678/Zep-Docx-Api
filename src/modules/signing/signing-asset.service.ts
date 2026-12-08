import { createHash, randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { PDFDocument } from "pdf-lib";
import { z } from "zod";

import { AppError } from "../../common/errors/app.error.js";
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import { prisma } from "../../infrastructure/database/prisma.js";
import { getStorageProvider } from "../../infrastructure/storage/storage.service.js";
import type { FilePurpose } from "../../generated/prisma/client.js";

const MiB = 1024 * 1024;
const MAX_SIGNATURE_BYTES = 5 * MiB;
const MAX_SIGNATURE_PIXELS = 12_000_000;
const MAX_ACTIVE_UPLOADS_PER_SESSION = 5;
const CONFIRMATION_LEASE_MS = 15 * 60 * 1000;
const MAX_ACTIVE_CONFIRMATIONS = 2;
let activeConfirmations = 0;

export const getRecipientAssetPrefix = (revisionRecipientId: string): string =>
    `assets/signing-recipients/${revisionRecipientId}/sessions/`;

export interface SigningAssetScope {
    envelopeId: string;
    revisionId: string;
    revisionRecipientId: string;
    signingSessionId: string;
    recipientId: string;
    purpose: Extract<FilePurpose, "SIGNATURE" | "INITIALS">;
}

export interface SigningAssetAudit {
    ipAddress?: string;
    userAgent?: string;
    requestId?: string;
}

export interface SigningAssetUploadRequest {
    assetId: string;
    uploadUrl: string;
    method: "PUT";
    requiredHeaders: Record<string, string>;
    expiresAt: string;
    maxSizeBytes: number;
}

export interface VerifiedSigningAsset {
    assetId: string;
    checksum: string;
    mimeType: "image/png";
    sizeBytes: number;
}

export const signingAssetService = {
    async requestUpload(
        scope: SigningAssetScope,
        sizeBytesValue: unknown,
        audit: SigningAssetAudit = {},
    ): Promise<SigningAssetUploadRequest> {
        const sizeBytes = parseImageSize(sizeBytesValue);
        const storage = getStorageProvider();
        const bucket = env.STORAGE_BUCKET;
        if (!bucket) {
            throw new AppError("File storage is not configured", 503, "SERVICE_UNAVAILABLE");
        }

        const assetId = randomUUID();
        const expiresAt = new Date(Date.now() + env.STORAGE_UPLOAD_URL_TTL_SECONDS * 1000);
        const scopePrefix = getSessionPrefix(scope);
        const temporaryObjectKey = getTemporaryKey(scope, assetId);
        const objectKey = getObjectKey(scope, assetId);

        await prisma.$transaction(async (tx) => {
            const activeCount = await tx.fileAsset.count({
                where: {
                    ownerId: null,
                    purpose: scope.purpose,
                    status: { in: ["PENDING", "UPLOADED"] },
                    deletedAt: null,
                    uploadExpiresAt: { gt: new Date() },
                    objectKey: { startsWith: scopePrefix },
                },
            });
            if (activeCount >= MAX_ACTIVE_UPLOADS_PER_SESSION) {
                throw new AppError("Too many pending signature uploads", 429, "TOO_MANY_REQUESTS");
            }
            await tx.fileAsset.create({
                data: {
                    id: assetId,
                    ownerId: null,
                    provider: env.STORAGE_PROVIDER,
                    bucket,
                    objectKey,
                    temporaryObjectKey,
                    originalFilename: scope.purpose === "INITIALS" ? "initials.png" : "signature.png",
                    mimeType: "image/png",
                    sizeBytes: BigInt(sizeBytes),
                    purpose: scope.purpose,
                    status: "PENDING",
                    uploadExpiresAt: expiresAt,
                },
            });
            await tx.auditEvent.create({
                data: {
                    envelopeId: scope.envelopeId,
                    envelopeRevisionId: scope.revisionId,
                    actorRecipientId: scope.recipientId,
                    actorType: "RECIPIENT",
                    eventType: "SIGNATURE_ASSET_UPLOAD_REQUESTED",
                    entityType: "FileAsset",
                    entityId: assetId,
                    metadata: {
                        fieldPurpose: scope.purpose,
                        sizeBytes,
                    },
                    ...auditData(audit),
                },
            });
        });

        try {
            const presigned = await storage.createPresignedUploadUrl({
                bucket,
                key: temporaryObjectKey,
                contentType: "image/png",
                sizeBytes,
                expiresInSeconds: env.STORAGE_UPLOAD_URL_TTL_SECONDS,
            });
            return {
                assetId,
                uploadUrl: presigned.url,
                method: "PUT",
                requiredHeaders: presigned.requiredHeaders,
                expiresAt: expiresAt.toISOString(),
                maxSizeBytes: MAX_SIGNATURE_BYTES,
            };
        } catch (error) {
            await prisma.fileAsset.updateMany({
                where: { id: assetId, ownerId: null, status: "PENDING" },
                data: { status: "FAILED" },
            });
            logger.error(
                { assetId, errorName: error instanceof Error ? error.name : "UnknownError" },
                "Could not create restricted signature upload URL",
            );
            if (error instanceof AppError) throw error;
            throw new AppError("Could not create a signature upload URL", 503, "SERVICE_UNAVAILABLE");
        }
    },

    async confirmUpload(
        scope: SigningAssetScope,
        assetIdValue: unknown,
        fieldId: string,
        audit: SigningAssetAudit = {},
    ): Promise<VerifiedSigningAsset> {
        const assetId = parseAssetId(assetIdValue);
        const storage = getStorageProvider();
        const objectPrefix = getSessionPrefix(scope);
        const current = await prisma.fileAsset.findFirst({
            where: {
                id: assetId,
                ownerId: null,
                purpose: scope.purpose,
                objectKey: { startsWith: objectPrefix },
                deletedAt: null,
            },
        });
        if (!current) throw notFound();
        if (current.status === "READY") return toVerifiedAsset(current);

        const now = new Date();
        if (!current.uploadExpiresAt || current.uploadExpiresAt <= now) {
            await prisma.fileAsset.updateMany({
                where: { id: assetId, ownerId: null, status: { in: ["PENDING", "UPLOADED"] } },
                data: { status: "FAILED" },
            });
            throw new AppError("Signature upload has expired", 409, "CONFLICT");
        }

        const reclaimingStaleClaim = current.status === "UPLOADED" &&
            current.updatedAt.getTime() <= now.getTime() - CONFIRMATION_LEASE_MS;
        const changed = await prisma.fileAsset.updateMany({
            where: {
                id: assetId,
                ownerId: null,
                purpose: scope.purpose,
                objectKey: { startsWith: objectPrefix },
                status: reclaimingStaleClaim ? "UPLOADED" : "PENDING",
                updatedAt: current.updatedAt,
                uploadExpiresAt: { gt: now },
            },
            data: { status: "UPLOADED" },
        });
        if (changed.count !== 1) {
            const latest = await prisma.fileAsset.findFirst({
                where: { id: assetId, ownerId: null, objectKey: { startsWith: objectPrefix } },
            });
            if (latest?.status === "READY") return toVerifiedAsset(latest);
            throw new AppError("Signature upload confirmation is already in progress", 409, "CONFLICT");
        }

        const claim = await prisma.fileAsset.findFirst({
            where: {
                id: assetId,
                ownerId: null,
                purpose: scope.purpose,
                status: "UPLOADED",
                objectKey: { startsWith: objectPrefix },
            },
        });
        if (!claim) throw new AppError("Signature upload claim was lost", 409, "CONFLICT");

        const temporaryObjectKey = claim.temporaryObjectKey;
        if (!temporaryObjectKey || !temporaryObjectKey.startsWith(getTemporaryPrefix(scope))) {
            await markFailed(assetId, claim.updatedAt);
            throw new AppError("Signature upload scope is invalid", 409, "CONFLICT");
        }
        if (activeConfirmations >= MAX_ACTIVE_CONFIRMATIONS) {
            await prisma.fileAsset.updateMany({
                where: {
                    id: assetId,
                    ownerId: null,
                    status: "UPLOADED",
                    updatedAt: claim.updatedAt,
                },
                data: { status: "PENDING" },
            });
            throw new AppError("Signature verification capacity is busy; retry shortly", 429, "TOO_MANY_REQUESTS");
        }

        activeConfirmations += 1;
        try {
            const metadata = await storage.headObject({ bucket: claim.bucket, key: temporaryObjectKey });
            assertExpectedSize(metadata.contentLength, Number(claim.sizeBytes));
            const source = await storage.getObjectStream({ bucket: claim.bucket, key: temporaryObjectKey });
            assertExpectedSize(source.contentLength, Number(claim.sizeBytes));
            const { bytes, checksum } = await readBoundedObject(source.stream, Number(claim.sizeBytes));
            await validateSignaturePng(bytes);

            await storage.uploadStream({
                bucket: claim.bucket,
                key: claim.objectKey,
                body: Readable.from([bytes]),
                contentLength: bytes.byteLength,
                contentType: "image/png",
                metadata: { sha256: checksum },
            });
            const stored = await storage.getObjectStream({ bucket: claim.bucket, key: claim.objectKey });
            assertExpectedSize(stored.contentLength, Number(claim.sizeBytes));
            const storedChecksum = await checksumStream(stored.stream, Number(claim.sizeBytes));
            if (storedChecksum !== checksum) {
                throw new AppError("Stored signature image verification failed", 400, "BAD_USER_INPUT");
            }

            const verifiedAt = new Date();
            const ready = await prisma.$transaction(async (tx) => {
                const updated = await tx.fileAsset.updateMany({
                    where: {
                        id: assetId,
                        ownerId: null,
                        purpose: scope.purpose,
                        status: "UPLOADED",
                        updatedAt: claim.updatedAt,
                        objectKey: { startsWith: objectPrefix },
                    },
                    data: { status: "READY", checksum, verifiedAt },
                });
                if (updated.count !== 1) {
                    throw new AppError("Signature upload confirmation claim was lost", 409, "CONFLICT");
                }
                await tx.auditEvent.create({
                    data: {
                        envelopeId: scope.envelopeId,
                        envelopeRevisionId: scope.revisionId,
                        actorRecipientId: scope.recipientId,
                        actorType: "RECIPIENT",
                        eventType: "SIGNATURE_ASSET_UPLOAD_CONFIRMED",
                        entityType: "FileAsset",
                        entityId: assetId,
                        metadata: {
                            fieldId,
                            fieldPurpose: scope.purpose,
                            sizeBytes: bytes.byteLength,
                            checksum,
                        },
                        ...auditData(audit),
                    },
                });
                return tx.fileAsset.findFirstOrThrow({
                    where: { id: assetId, ownerId: null, purpose: scope.purpose, status: "READY" },
                });
            });
            return toVerifiedAsset(ready);
        } catch (error) {
            await markFailed(assetId, claim.updatedAt);
            await deleteObjectAfterFailure(storage, { bucket: claim.bucket, key: claim.objectKey }, assetId);
            await deleteObjectAfterFailure(storage, { bucket: claim.bucket, key: temporaryObjectKey }, assetId);
            if (error instanceof AppError) throw error;
            logger.error(
                { assetId, errorName: error instanceof Error ? error.name : "UnknownError" },
                "Could not verify restricted signature image",
            );
            throw new AppError("Could not verify signature image", 400, "BAD_USER_INPUT");
        } finally {
            activeConfirmations -= 1;
        }
    },
};

export const validateSignaturePng = async (bytes: Buffer): Promise<{ width: number; height: number }> => {
    const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    if (
        bytes.byteLength < 33 ||
        !bytes.subarray(0, 8).equals(pngSignature) ||
        bytes.toString("ascii", 12, 16) !== "IHDR"
    ) {
        throw new AppError("Signature must be a valid PNG image", 415, "UNSUPPORTED_MEDIA_TYPE");
    }

    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    if (
        width < 1 ||
        height < 1 ||
        width > 4096 ||
        height > 4096 ||
        width * height > MAX_SIGNATURE_PIXELS
    ) {
        throw new AppError("Signature image dimensions exceed the supported limit", 413, "PAYLOAD_TOO_LARGE");
    }

    try {
        const pdf = await PDFDocument.create();
        const image = await pdf.embedPng(bytes);
        if (image.width !== width || image.height !== height) {
            throw new Error("PNG dimensions could not be verified");
        }
    } catch (error) {
        if (error instanceof AppError) throw error;
        throw new AppError("Signature PNG is corrupted or unsupported", 400, "BAD_USER_INPUT");
    }
    return { width, height };
};

const parseImageSize = (value: unknown): number => {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MAX_SIGNATURE_BYTES) {
        throw new AppError("Signature image must be no larger than 5 MiB", 413, "PAYLOAD_TOO_LARGE");
    }
    return value;
};

const parseAssetId = (value: unknown): string => {
    const result = z.uuid().safeParse(value);
    if (!result.success) throw new AppError("Invalid signature asset", 400, "BAD_USER_INPUT");
    return result.data;
};

const getRecipientPrefix = (revisionRecipientId: string): string =>
    `assets/signing-recipients/${revisionRecipientId}/`;

const getSessionPrefix = (scope: SigningAssetScope): string =>
    `${getRecipientPrefix(scope.revisionRecipientId)}sessions/${scope.signingSessionId}/`;

const getObjectKey = (scope: SigningAssetScope, assetId: string): string =>
    `${getSessionPrefix(scope)}${assetId}/image.png`;

const getTemporaryPrefix = (scope: SigningAssetScope): string =>
    `temporary/signing-recipients/${scope.revisionRecipientId}/sessions/${scope.signingSessionId}/`;

const getTemporaryKey = (scope: SigningAssetScope, assetId: string): string =>
    `${getTemporaryPrefix(scope)}${assetId}/upload`;

const toVerifiedAsset = (asset: {
    id: string;
    checksum: string | null;
    mimeType: string;
    sizeBytes: bigint;
    status: string;
    verifiedAt: Date | null;
}): VerifiedSigningAsset => {
    if (asset.status !== "READY" || !asset.checksum || !asset.verifiedAt || asset.mimeType !== "image/png") {
        throw new AppError("Signature image is not verified", 409, "CONFLICT");
    }
    return {
        assetId: asset.id,
        checksum: asset.checksum,
        mimeType: "image/png",
        sizeBytes: Number(asset.sizeBytes),
    };
};

const assertExpectedSize = (actual: number, expected: number): void => {
    if (actual > MAX_SIGNATURE_BYTES) {
        throw new AppError("Signature image exceeds the 5 MiB limit", 413, "PAYLOAD_TOO_LARGE");
    }
    if (actual !== expected) {
        throw new AppError("Uploaded signature size does not match the requested size", 400, "BAD_USER_INPUT");
    }
};

const readBoundedObject = async (
    stream: Readable,
    expectedSize: number,
): Promise<{ bytes: Buffer; checksum: string }> => {
    const chunks: Buffer[] = [];
    let total = 0;
    const hash = createHash("sha256");
    const sink = new Writable({
        write(chunk: Buffer | string, _encoding, callback) {
            const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            total += buffer.byteLength;
            if (total > MAX_SIGNATURE_BYTES) {
                callback(new AppError("Signature image exceeds the 5 MiB limit", 413, "PAYLOAD_TOO_LARGE"));
                return;
            }
            hash.update(buffer);
            chunks.push(buffer);
            callback();
        },
    });
    await pipeline(stream, sink);
    if (total !== expectedSize) {
        throw new AppError("Uploaded signature size does not match the requested size", 400, "BAD_USER_INPUT");
    }
    return { bytes: Buffer.concat(chunks, total), checksum: hash.digest("hex") };
};

const checksumStream = async (stream: Readable, expectedSize: number): Promise<string> => {
    const hash = createHash("sha256");
    let total = 0;
    const sink = new Writable({
        write(chunk: Buffer | string, _encoding, callback) {
            const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            total += buffer.byteLength;
            if (total > MAX_SIGNATURE_BYTES) {
                callback(new AppError("Stored signature image exceeds the 5 MiB limit", 413, "PAYLOAD_TOO_LARGE"));
                return;
            }
            hash.update(buffer);
            callback();
        },
    });
    await pipeline(stream, sink);
    if (total !== expectedSize) {
        throw new AppError("Stored signature image size changed during verification", 400, "BAD_USER_INPUT");
    }
    return hash.digest("hex");
};

const markFailed = async (assetId: string, updatedAt: Date): Promise<void> => {
    await prisma.fileAsset.updateMany({
        where: { id: assetId, ownerId: null, status: "UPLOADED", updatedAt },
        data: { status: "FAILED" },
    });
};

const deleteObjectAfterFailure = async (
    storage: ReturnType<typeof getStorageProvider>,
    location: { bucket: string; key: string },
    assetId: string,
): Promise<void> => {
    try {
        await storage.deleteObject(location);
    } catch (error) {
        logger.error(
            { assetId, errorName: error instanceof Error ? error.name : "UnknownError" },
            "Could not clean up failed signature upload",
        );
    }
};

const auditData = (audit: SigningAssetAudit) => ({
    ...(audit.ipAddress && { ipAddress: audit.ipAddress.slice(0, 45) }),
    ...(audit.userAgent && { userAgent: audit.userAgent.slice(0, 1024) }),
    ...(audit.requestId && { requestId: audit.requestId.slice(0, 128) }),
});

const notFound = () => new AppError("Signature asset was not found", 404, "NOT_FOUND");
