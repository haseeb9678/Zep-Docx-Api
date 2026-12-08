export type JobDispatchScope = { envelopeId: string } | { emailId: string };

type Dispatcher = (scope: JobDispatchScope) => Promise<void>;

let dispatcher: Dispatcher | undefined;

export const configureJobDispatcher = (dispatch: Dispatcher): void => {
    dispatcher = dispatch;
};

/** Call after the enclosing transaction resolves. The pending row remains recoverable if transport is unavailable. */
export const dispatchCommittedJobs = async (scope: JobDispatchScope): Promise<void> => {
    await dispatcher?.(scope);
};

