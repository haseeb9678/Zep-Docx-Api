import { dispatchFileVerifications } from "../../workers/file-verification.worker.js";
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import type { JobDispatchScope } from "../../common/jobs/job-dispatch.js";
import { prisma } from "../database/prisma.js";
import type { QueueProvider } from "./job-message.js";

export const EMAIL_EVENT_TYPES = [
    "SIGNING_INVITATION_REQUESTED", "ENVELOPE_FINALIZED", "RECIPIENT_ACTION_COMPLETED",
];

const DISPATCH_BATCH = 12;
const DISPATCH_VISIBILITY_MS = 30 * 60_000;
const ordering = [{ availableAt: "asc" }, { createdAt: "asc" }, { id: "asc" }] as const;

export const dispatchDueJobs = async (queue: QueueProvider, scope?: JobDispatchScope) => {
    if (scope && "fileJobId" in scope) return dispatchFileVerifications(queue, scope.fileJobId);
    const files = scope ? { published: 0, failed: 0 } : await dispatchFileVerifications(queue);
    const now = new Date();
    const cutoff = new Date(now.getTime() - DISPATCH_VISIBILITY_MS);
    // In PENDING, lockedAt records the last dispatch reservation. Execution ownership still requires a lock token.
    const due = {
        AND: [
            { OR: [
                { status: "PENDING" as const, availableAt: { lte: now } },
                { status: "PROCESSING" as const, OR: [{ lockExpiresAt: null }, { lockExpiresAt: { lte: now } }] },
            ] },
            { OR: [{ lockedAt: null }, { lockedAt: { lte: cutoff } }] },
        ],
    };
    const envelope = scope && "envelopeId" in scope ? { envelopeId: scope.envelopeId } : {};
    const email = {
        ...due, ...envelope, eventType: { in: EMAIL_EVENT_TYPES }, aggregateType: "EnvelopeRevision", attempts: { lt: env.OUTBOX_MAX_ATTEMPTS },
        ...(scope && "emailId" in scope ? { id: scope.emailId } : {}),
    };
    const pdf = { ...due, ...envelope, attempts: { lt: prisma.pdfGenerationJob.fields.maxAttempts } };
    const select = { id: true, lockedAt: true } as const;
    const emailLimit = scope && "envelopeId" in scope ? env.MAX_RECIPIENTS_PER_ENVELOPE : DISPATCH_BATCH;
    const [emails, pdfs] = await Promise.all([
        prisma.outboxEvent.findMany({ where: email, orderBy: [...ordering], take: emailLimit, select }),
        scope && "emailId" in scope ? [] : prisma.pdfGenerationJob.findMany({
            where: pdf, orderBy: [...ordering], take: DISPATCH_BATCH, select,
        }),
    ]);

    const candidates = [
        ...pdfs.map((row) => ({
            type: "PDF" as const, ...row,
            reserve: () => prisma.pdfGenerationJob.updateMany({ where: { ...pdf, id: row.id, lockedAt: row.lockedAt }, data: { lockedAt: now } }),
            release: () => prisma.pdfGenerationJob.updateMany({ where: { id: row.id, lockedAt: now }, data: { lockedAt: row.lockedAt } }),
        })),
        ...emails.map((row) => ({
            type: "EMAIL" as const, ...row,
            reserve: () => prisma.outboxEvent.updateMany({ where: { ...email, id: row.id, lockedAt: row.lockedAt }, data: { lockedAt: now } }),
            release: () => prisma.outboxEvent.updateMany({ where: { id: row.id, lockedAt: now }, data: { lockedAt: row.lockedAt } }),
        })),
    ];
    let published = files.published;
    let failed = files.failed;
    const deadline = Date.now() + (scope ? 5_000 : 25_000);
    for (let offset = 0; offset < candidates.length; offset += 4) {
        if (Date.now() >= deadline) break;
        await Promise.all(candidates.slice(offset, offset + 4).map(async (candidate) => {
            if ((await candidate.reserve()).count !== 1) return;
            try {
                await queue.publish({ version: 1, type: candidate.type, jobId: candidate.id });
                if (candidate.type === "EMAIL") {
                    logger.info({ eventName: "email.job.dispatched", jobId: candidate.id }, "Email job dispatched");
                }
                published++;
            } catch {
                failed++;
                logger.warn({ jobId: candidate.id, jobType: candidate.type }, "Job dispatch failed; PostgreSQL retains the job");
                await candidate.release();
            }
        }));
    }
    return { published, failed };
};

