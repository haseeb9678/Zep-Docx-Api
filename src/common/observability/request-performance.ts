import { AsyncLocalStorage } from "node:async_hooks";
import { performance } from "node:perf_hooks";
import type { RequestHandler } from "express";
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";

type Phase = "context" | "authentication" | "jwt" | "session" | "poolAcquire" | "cognito" | "rateLimit" | "identity";
type RequestTiming = {
    phases: Partial<Record<Phase, number>>;
    operations: string[];
    queryCount: number;
    queryMs: number;
    executionMs?: number;
    responseStartedAt?: number;
};

const timing = new AsyncLocalStorage<RequestTiming>();

export const requestPerformance: RequestHandler = (req, res, next) => {
    if (env.PERFORMANCE_LOG_SAMPLE_RATE <= 0 || Math.random() >= env.PERFORMANCE_LOG_SAMPLE_RATE) return next();

    const started = performance.now();
    const sample: RequestTiming = { phases: {}, operations: [], queryCount: 0, queryMs: 0 };
    res.once("finish", () => logger.info({
        eventName: "request.performance",
        requestId: req.id,
        method: req.method,
        statusCode: res.statusCode,
        operationNames: sample.operations.length || typeof req.route?.path !== "string"
            ? sample.operations : [`${req.method} ${req.route.path}`],
        durationMs: performance.now() - started,
        ...sample.phases,
        prismaQueryCount: sample.queryCount,
        prismaQueryMs: sample.queryMs,
        graphqlExecutionMs: sample.executionMs,
        graphqlResponseWriteMs: sample.responseStartedAt === undefined ? undefined : performance.now() - sample.responseStartedAt,
    }, "Request performance"));
    timing.run(sample, next);
};

export function getRequestTiming() {
    return timing.getStore();
}

export function startRequestPhase(phase: Phase) {
    const sample = timing.getStore();
    if (!sample) return undefined;
    const start = performance.now();
    return () => { sample.phases[phase] = (sample.phases[phase] ?? 0) + performance.now() - start; };
}

export async function measureRequestPhase<T>(phase: Phase, work: () => Promise<T>) {
    const finish = startRequestPhase(phase);
    try {
        return await work();
    } finally {
        finish?.();
    }
}
