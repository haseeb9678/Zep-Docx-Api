import { AppError } from "../../common/errors/app.error.js";
import { logger } from "../../config/logger.js";
import { prisma } from "../../infrastructure/database/prisma.js";
import { getStorageProvider } from "../../infrastructure/storage/storage.service.js";

const MAX_BATCH_SIZE = 500;

export const cleanupExpiredFileUploads = async (
    batchSize = 100
): Promise<{ expired: number; cleaned: number }> => {
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > MAX_BATCH_SIZE) {
        throw new AppError("Invalid cleanup batch size", 400, "BAD_USER_INPUT");
    }

    const now = new Date();
    const expired = await prisma.$transaction(async (tx) => {
        const candidates = await tx.fileAsset.findMany({
            where: {
                status: { in: ["PENDING", "UPLOADED"] },
                deletedAt: null,
                uploadExpiresAt: { lte: now },
            },
            select: { id: true },
            orderBy: [{ uploadExpiresAt: "asc" }, { id: "asc" }],
            take: batchSize,
        });
        if (candidates.length === 0) return 0;

        const ids = candidates.map(({ id }) => id);
        const changed = await tx.fileAsset.updateMany({
            where: {
                id: { in: ids },
                status: { in: ["PENDING", "UPLOADED"] },
                deletedAt: null,
                uploadExpiresAt: { lte: now },
            },
            data: { status: "DELETED", deletedAt: now },
        });
        if (changed.count === 0) return 0;

        const transitioned = await tx.fileAsset.findMany({
            where: {
                id: { in: ids },
                status: "DELETED",
                deletedAt: now,
            },
            select: { id: true, ownerId: true },
        });
        await tx.auditEvent.createMany({
            data: transitioned.map((asset) => ({
                actorType: "SYSTEM",
                eventType: "FILE_UPLOAD_EXPIRED",
                entityType: "FileAsset",
                entityId: asset.id,
                metadata: { ownerId: asset.ownerId },
            })),
        });
        return transitioned.length;
    }, {
        maxWait: 5_000,
        timeout: 10_000,
    });

    const candidates = await prisma.fileAsset.findMany({
        where: {
            temporaryCleanedAt: null,
            OR: [
                {
                    status: { in: ["DELETED", "FAILED"] },
                    uploadExpiresAt: { lte: now },
                },
                { status: "READY", uploadExpiresAt: { lte: now } },
            ],
        },
        select: {
            id: true,
            bucket: true,
            objectKey: true,
            temporaryObjectKey: true,
            status: true,
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: batchSize,
    });

    const storage = getStorageProvider();
    const cleanedIds: string[] = [];
    const failedIds: string[] = [];
    for (const asset of candidates) {
        if (!asset.temporaryObjectKey) {
            failedIds.push(asset.id);
            logger.error(
                { assetId: asset.id },
                "Cannot clean a file asset with no temporary object key"
            );
            continue;
        }
        try {
            if (asset.status !== "READY") {
                await storage.deleteObject({
                    bucket: asset.bucket,
                    key: asset.objectKey,
                });
            }
            await storage.deleteObject({
                bucket: asset.bucket,
                key: asset.temporaryObjectKey,
            });
            cleanedIds.push(asset.id);
        } catch (error) {
            failedIds.push(asset.id);
            logger.error(
                {
                    assetId: asset.id,
                    errorName: error instanceof Error ? error.name : "UnknownError",
                },
                "Could not remove expired temporary upload"
            );
        }
    }

    if (cleanedIds.length > 0) {
        await prisma.fileAsset.updateMany({
            where: {
                id: { in: cleanedIds },
                temporaryCleanedAt: null,
            },
            data: { temporaryCleanedAt: new Date() },
        });
    }
    if (failedIds.length > 0) {
        throw new AppError(
            `Temporary object cleanup failed for ${failedIds.length} file asset(s)`,
            503,
            "SERVICE_UNAVAILABLE"
        );
    }

    return { expired, cleaned: cleanedIds.length };
};
