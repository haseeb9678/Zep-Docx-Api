import { logger } from "../../config/logger.js";

export type JobDispatchScope = { envelopeId: string } | { emailId: string } | { fileJobId: string };

type Dispatcher = (scope: JobDispatchScope) => Promise<void>;

let dispatcher: Dispatcher | undefined;

export const configureJobDispatcher = (dispatch: Dispatcher): void => {
    dispatcher = dispatch;
};

/** Call after the enclosing transaction resolves. The pending row remains recoverable if transport is unavailable. */
export const dispatchCommittedJobs = async (scope: JobDispatchScope): Promise<void> => {
    if ("emailId" in scope) {
        logger.info({
            eventName: "email.outbox.committed", jobId: scope.emailId, dispatchMode: dispatcher ? "queue" : "deferred",
        }, "Account email job committed");
    }
    await dispatcher?.(scope);
};

