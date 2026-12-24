import { processFileVerification, recoverUnscheduledFileVerifications } from "../../workers/file-verification.worker.js";
import { env } from "../../config/env.js";
import { prisma } from "../database/prisma.js";
import { revisionService } from "../../modules/revisions/revision.service.js";
import { claimOutboxBatch, processOutboxEvent } from "../../workers/outbox.worker.js";
import { claimPdfJobBatch, processPdfJob } from "../../workers/pdf.worker.js";
import type { JobMessage, QueueProvider } from "./job-message.js";
import { dispatchDueJobs, EMAIL_EVENT_TYPES } from "./job-dispatcher.js";

export const reconciliationHandler = async (queue: QueueProvider) => {
    await recoverUnscheduledFileVerifications();
    await revisionService.expireDueEnvelopes(env.OUTBOX_WORKER_BATCH_SIZE);
    const unpublished = {
        finalizationArtifacts: { none: {} },
        recipients: {
            some: { role: { not: "CC" as const }, status: "COMPLETED" as const },
            none: { role: { not: "CC" as const }, status: { not: "COMPLETED" as const } },
        },
    };
    const envelopes = await prisma.envelope.findMany({
        where: {
            status: "FINALIZING", deletedAt: null,
            currentRevision: { is: {
                pdfGenerationJob: { is: null },
                ...unpublished,
            } },
        },
        orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
        take: env.PDF_WORKER_CONCURRENT,
        select: { id: true, currentRevisionId: true },
    });
    if (envelopes.length) {
        await prisma.pdfGenerationJob.createMany({
            data: envelopes.flatMap(({ id, currentRevisionId }) => currentRevisionId
                ? [{ envelopeId: id, envelopeRevisionId: currentRevisionId }] : []),
            skipDuplicates: true,
        });
    }

    const inconsistent = {
        status: "COMPLETED" as const,
        signedDocuments: { none: {} },
        artifacts: { none: {} },
        revision: { is: { ...unpublished, currentFor: { is: { status: "FINALIZING" as const, deletedAt: null } } } },
    };
    const recoverable = await prisma.pdfGenerationJob.findMany({
        where: inconsistent, orderBy: { updatedAt: "asc" }, take: env.PDF_WORKER_CONCURRENT, select: { id: true },
    });
    if (recoverable.length) await prisma.pdfGenerationJob.updateMany({
        where: { ...inconsistent, id: { in: recoverable.map(({ id }) => id) } },
        data: { status: "PENDING", processingStage: "QUEUED", attempts: 0, availableAt: new Date(),
            lockedAt: null, completedAt: null, lockToken: null, lockExpiresAt: null },
    });

    // Retries normally return to PENDING. An interrupted last attempt must stop being claimable.
    const now = new Date();
    const stale = { OR: [
        { status: "PROCESSING" as const, OR: [{ lockExpiresAt: null }, { lockExpiresAt: { lte: now } }] },
        { status: "PENDING" as const, availableAt: { lte: now } },
    ] };
    const exhaustedEmails = { ...stale, eventType: { in: EMAIL_EVENT_TYPES }, aggregateType: "EnvelopeRevision", attempts: { gte: env.OUTBOX_MAX_ATTEMPTS } };
    const exhaustedPdfs = { ...stale, attempts: { gte: prisma.pdfGenerationJob.fields.maxAttempts } };
    const [emails, pdfs] = await Promise.all([
        prisma.outboxEvent.findMany({ where: exhaustedEmails, select: { id: true }, orderBy: { availableAt: "asc" }, take: 20 }),
        prisma.pdfGenerationJob.findMany({ where: exhaustedPdfs, select: { id: true }, orderBy: { availableAt: "asc" }, take: 20 }),
    ]);
    await Promise.all([
        emails.length ? prisma.outboxEvent.updateMany({
            where: { ...exhaustedEmails, id: { in: emails.map(({ id }) => id) } },
            data: { status: "FAILED", processedAt: now, lastError: "Email retry limit exceeded", lockToken: null, lockExpiresAt: null },
        }) : undefined,
        pdfs.length ? prisma.pdfGenerationJob.updateMany({
            where: { ...exhaustedPdfs, id: { in: pdfs.map(({ id }) => id) } },
            data: { status: "FAILED", completedAt: now, lastErrorCode: "RETRY_LIMIT_EXCEEDED", lastError: "PDF retry limit exceeded", lockToken: null, lockExpiresAt: null },
        }) : undefined,
    ]);
    return dispatchDueJobs(queue);
};

export const handleJob = async (message: JobMessage): Promise<void> => {
    const budgetMs = env.JOB_EXECUTION_BUDGET_SECONDS * 1000;
    if (message.type === "FILE") {
        await processFileVerification(message.jobId);
    } else if (message.type === "EMAIL") {
        const [event] = await claimOutboxBatch(1, message.jobId);
        if (event) await processOutboxEvent(event, AbortSignal.timeout(budgetMs));
    } else {
        const [job] = await claimPdfJobBatch(1, message.jobId);
        if (job) await processPdfJob(job, budgetMs);
    }
};

