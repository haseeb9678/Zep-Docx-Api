import { randomUUID } from "node:crypto";
import { z } from "zod";
import { AppError } from "../common/errors/app.error.js";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { prisma } from "../infrastructure/database/prisma.js";
import type { QueueProvider } from "../infrastructure/jobs/job-message.js";
import { fileService } from "../modules/files/file.service.js";

const eventScope = { eventType: "FILE_VERIFICATION_REQUESTED", aggregateType: "FileAsset" };
const leaseMs = 15 * 60_000; // Longer than the existing 270 second Lambda timeout.
const maxAttempts = 5;
const payloadSchema = z.object({ ownerId: z.uuid(), versionId: z.string().min(1), eTag: z.string().min(1),
    audit: z.object({ ipAddress: z.string().max(45).optional(), userAgent: z.string().max(1024).optional(), requestId: z.string().max(128).optional() }).optional() });
const due = (now: Date) => ({ ...eventScope, OR: [
    { status: "PENDING" as const, availableAt: { lte: now } },
    { status: "PROCESSING" as const, OR: [{ lockExpiresAt: null }, { lockExpiresAt: { lte: now } }] },
] });

/** Recover old synchronous confirmations interrupted before this release had an outbox job. */
export async function recoverUnscheduledFileVerifications() {
    const cutoff = new Date(Date.now() - leaseMs);
    const rows = await prisma.$queryRaw<{ id: string; ownerId: string; updatedAt: Date; uploadExpiresAt: Date | null }[]>`
        SELECT f.id, f.owner_id AS "ownerId", f.updated_at AS "updatedAt", f.upload_expires_at AS "uploadExpiresAt"
        FROM file_assets f
        WHERE f.status = 'UPLOADED' AND f.provider = 'AWS_S3' AND f.deleted_at IS NULL AND f.updated_at <= ${cutoff}
          AND NOT EXISTS (SELECT 1 FROM outbox_events o WHERE o.id = f.id)
        ORDER BY f.updated_at, f.id LIMIT 12
    `;
    for (const row of rows) {
        const expired = !row.uploadExpiresAt || row.uploadExpiresAt <= new Date();
        const changed = await prisma.fileAsset.updateMany({
            where: { id: row.id, status: "UPLOADED", updatedAt: row.updatedAt, deletedAt: null },
            data: { status: expired ? "FAILED" : "PENDING" },
        });
        if (!changed.count || expired) continue;
        try { await fileService.confirmUpload(row.ownerId, row.id); }
        catch { logger.warn({ assetId: row.id }, "Legacy upload recovery awaits confirmation or expiry"); }
    }
}

export async function dispatchFileVerifications(queue: QueueProvider, jobId?: string) {
    const now = new Date();
    // Stop waiting before the existing one-day temporary-object lifecycle can remove the source.
    const expired = await prisma.outboxEvent.findMany({
        where: { ...due(now), createdAt: { lte: new Date(now.getTime() - 20 * 60 * 60_000) }, ...(jobId && { id: jobId }) },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 12,
    });
    for (const row of expired) await prisma.$transaction(async tx => {
        const changed = await tx.outboxEvent.updateMany({
            where: { ...due(now), id: row.id, updatedAt: row.updatedAt },
            data: { status: "FAILED", lastError: "Verification deadline expired. Upload the PDF again.", processedAt: now, lockToken: null, lockExpiresAt: null },
        });
        if (changed.count) await tx.fileAsset.updateMany({ where: { id: row.aggregateId, status: "UPLOADED", deletedAt: null }, data: { status: "FAILED" } });
    });
    const rows = await prisma.outboxEvent.findMany({
        where: { ...eventScope, ...(jobId && { id: jobId }),
            AND: [ { OR: due(now).OR }, { OR: [{ lockedAt: null }, { lockedAt: { lte: new Date(now.getTime() - leaseMs) } }] } ] },
        orderBy: [{ availableAt: "asc" }, { id: "asc" }], take: jobId ? 1 : 12,
    });
    let published = 0, failed = 0;
    for (const row of rows) {
        const reservation = await prisma.outboxEvent.updateMany({
            where: { ...due(now), id: row.id, updatedAt: row.updatedAt }, data: { lockedAt: now },
        });
        if (!reservation.count) continue;
        try { await queue.publish({ version: 1, type: "FILE", jobId: row.id }); published++; }
        catch {
            failed++;
            await prisma.outboxEvent.updateMany({ where: { id: row.id, lockedAt: now, lockToken: row.lockToken }, data: { lockedAt: null } });
            logger.warn({ assetId: row.aggregateId }, "File job dispatch failed; reconciliation will retry");
        }
    }
    return { published, failed };
}

export async function processFileVerification(jobId: string) {
    const now = new Date(), lockToken = randomUUID();
    const claimed = await prisma.outboxEvent.updateMany({
        where: { ...due(now), id: jobId },
        data: { status: "PROCESSING", lockToken, lockedAt: now, lockExpiresAt: new Date(now.getTime() + leaseMs), attempts: { increment: 1 } },
    });
    if (!claimed.count) return; // Duplicate delivery or an unexpired lease.
    const job = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: jobId } });
    if (job.lockToken !== lockToken) return;
    const owned = { id: jobId, status: "PROCESSING" as const, lockToken, lockExpiresAt: { gt: new Date() } };
    try {
        if (job.attempts > maxAttempts) throw new AppError("PDF verification retry limit exceeded", 400, "BAD_USER_INPUT");
        const payload = payloadSchema.parse(job.payload);
        const started = performance.now();
        await fileService.verifyUpload(payload.ownerId, job.aggregateId, jobId, lockToken,
            payload.versionId, payload.eTag, AbortSignal.timeout(env.JOB_EXECUTION_BUDGET_SECONDS * 1000), payload.audit ?? {});
        logger.info({ assetId: job.aggregateId, durationMs: Math.round(performance.now() - started), attempts: job.attempts,
            queueAgeMs: Date.now() - job.createdAt.getTime(), rssBytes: process.memoryUsage().rss,
            processPeakRssBytes: process.resourceUsage().maxRSS * 1024 }, "File verification completed");
    } catch (error) {
        const permanent = (error instanceof AppError && [400, 404, 413, 415].includes(error.statusCode)) ||
            (error instanceof Error && ["NoSuchKey", "NoSuchVersion", "NotFound"].includes(error.name)) || error instanceof z.ZodError || job.attempts >= maxAttempts;
        const delayMs = Math.min(300_000, 1000 * 2 ** job.attempts) * (0.5 + Math.random());
        await prisma.$transaction(async tx => {
            const changed = await tx.outboxEvent.updateMany({ where: { ...owned, lockExpiresAt: { gt: new Date() } }, data: {
                status: permanent ? "FAILED" : "PENDING", availableAt: new Date(Date.now() + delayMs),
                lockedAt: null, lockToken: null, lockExpiresAt: null,
                lastError: permanent ? (error instanceof AppError ? error.message.slice(0, 300) : `Verification system failure (${error instanceof Error ? error.name : "UnknownError"})`) : "Verification temporarily unavailable; automatic retry scheduled",
            } });
            if (changed.count && permanent) await tx.fileAsset.updateMany({
                where: { id: job.aggregateId, status: "UPLOADED", deletedAt: null }, data: { status: "FAILED" },
            });
        });
        logger.warn({ assetId: job.aggregateId, permanent, attempts: job.attempts,
            errorCode: typeof error === "object" && error !== null && "code" in error ? String(error.code) : undefined,
            errorName: error instanceof Error ? error.name : "UnknownError" }, "File verification attempt failed");
    }
}
