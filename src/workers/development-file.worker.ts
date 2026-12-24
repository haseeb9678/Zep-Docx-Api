import { configureJobDispatcher } from "../common/jobs/job-dispatch.js";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { prisma } from "../infrastructure/database/prisma.js";
import { dispatchDueJobs } from "../infrastructure/jobs/job-dispatcher.js";
import { sqsJobQueue } from "../infrastructure/jobs/sqs.queue.js";
import { processFileVerification, recoverUnscheduledFileVerifications } from "./file-verification.worker.js";

/** The deployed Lambda cannot execute newly edited local worker code. Reuse its processor locally. */
export function startDevelopmentFileWorker(): () => void {
    if (env.NODE_ENV !== "development") return () => {};
    let running = false;
    let stopped = false;
    const tick = async () => {
        if (running || stopped) return;
        running = true;
        try {
            await recoverUnscheduledFileVerifications();
            const jobs = await prisma.outboxEvent.findMany({
                where: { eventType: "FILE_VERIFICATION_REQUESTED", aggregateType: "FileAsset", OR: [
                    { status: "PENDING", availableAt: { lte: new Date() } },
                    { status: "PROCESSING", OR: [{ lockExpiresAt: null }, { lockExpiresAt: { lte: new Date() } }] },
                ] },
                orderBy: [{ availableAt: "asc" }, { id: "asc" }], take: 2, select: { id: true },
            });
            // Sequential execution bounds PDF memory. The shared database lease excludes other workers.
            for (const job of jobs) {
                if (stopped) break;
                await processFileVerification(job.id);
            }
        } catch (error) {
            logger.warn({ errorName: error instanceof Error ? error.name : "UnknownError" }, "Local file worker will retry pending verification");
        } finally { running = false; }
    };
    configureJobDispatcher(async scope => {
        if ("fileJobId" in scope) { setImmediate(() => { void tick(); }); return; }
        if (sqsJobQueue) {
            try { await dispatchDueJobs(sqsJobQueue, scope); }
            catch { logger.warn("Job dispatch deferred to reconciliation"); }
        }
    });
    const timer = setInterval(() => { void tick(); }, 5_000);
    timer.unref();
    setImmediate(() => { void tick(); });
    return () => { stopped = true; clearInterval(timer); };
}
