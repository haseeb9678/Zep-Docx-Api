import { configureJobDispatcher } from "../../common/jobs/job-dispatch.js";
import { logger } from "../../config/logger.js";
import { dispatchDueJobs } from "./job-dispatcher.js";
import { sqsJobQueue } from "./sqs.queue.js";

export const initializeJobRuntime = () => {
    const queue = sqsJobQueue;
    if (!queue) return;

    configureJobDispatcher(async (scope) => {
        try {
            await dispatchDueJobs(queue, scope);
        } catch {
            logger.warn("Immediate job dispatch failed; reconciliation will recover pending jobs");
        }
    });
};
