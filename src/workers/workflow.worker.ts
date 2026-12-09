import { setTimeout } from "node:timers/promises";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { emailRuntimeSummary } from "../config/email-runtime.js";
import { disconnectDatabase } from "../infrastructure/database/prisma.js";
import { runOutboxWorkerOnce } from "./outbox.worker.js";
import { runPdfWorkerOnce } from "./pdf.worker.js";

export const runWorkflowWorkerOnce = async (): Promise<number> => {
    const [pdf, outbox] = await Promise.allSettled([runPdfWorkerOnce(), runOutboxWorkerOnce()]);
    if (pdf.status === "rejected") throw pdf.reason;
    if (outbox.status === "rejected") throw outbox.reason;
    return pdf.value + outbox.value;
};

const watch = async (): Promise<void> => {
    const stop = new AbortController();
    process.once("SIGINT", () => stop.abort());
    process.once("SIGTERM", () => stop.abort());
    logger.info({ eventName: "email.worker.started", ...emailRuntimeSummary() }, "Workflow worker started");
    try {
        while (!stop.signal.aborted) {
            try {
                const processed = await runWorkflowWorkerOnce();
                if (processed > 0) logger.info({ processed }, "Workflow worker batch completed");
            } catch (error) {
                logger.error({ errorName: error instanceof Error ? error.name : "UnknownError" }, "Workflow worker batch failed");
            }
            if (stop.signal.aborted) break;
            await setTimeout(Math.min(env.PDF_WORKER_POLL_INTERVAL_MS, 2_000), undefined, { signal: stop.signal })
                .catch((error: unknown) => {
                    if (!(error instanceof Error && error.name === "AbortError")) throw error;
                });
        }
    } finally {
        await disconnectDatabase();
    }
};

if (/[/\\]workflow\.worker\.(ts|js)$/.test(process.argv[1] ?? "")) {
    watch().catch((error: unknown) => {
        logger.error({ errorName: error instanceof Error ? error.name : "UnknownError" }, "Workflow worker stopped");
        process.exitCode = 1;
    });
}
