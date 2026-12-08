import { configureJobDispatcher } from "../../common/jobs/job-dispatch.js";
import { logger } from "../../config/logger.js";
import { dispatchDueJobs } from "./job-dispatcher.js";
import { handleJob } from "./job-handlers.js";
import { createJobQueue } from "./job-queue.js";
import { createJobRouter } from "./job.routes.js";
import { QStashAdapter } from "./qstash.adapter.js";

export const initializeJobRuntime = () => {
    const queue = createJobQueue();
    if (!(queue instanceof QStashAdapter)) return undefined;

    configureJobDispatcher(async (scope) => {
        try {
            await dispatchDueJobs(queue, scope);
        } catch {
            logger.warn("Immediate job dispatch failed; reconciliation will recover pending jobs");
        }
    });
    return createJobRouter(queue.verify.bind(queue), (message) => handleJob(queue, message));
};

