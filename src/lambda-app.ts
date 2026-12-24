import { timingSafeEqual } from "node:crypto";
import express, { type RequestHandler } from "express";
import { Kind, parse } from "graphql";
import {
    contentSecurityPolicy,
    crossOriginOpenerPolicy,
    crossOriginResourcePolicy,
    originAgentCluster,
    referrerPolicy,
    strictTransportSecurity,
    xContentTypeOptions,
    xDnsPrefetchControl,
    xDownloadOptions,
    xFrameOptions,
    xPermittedCrossDomainPolicies,
    xPoweredBy,
    xXssProtection,
} from "helmet";
import { pinoHttp } from "pino-http";
import { randomUUID } from "node:crypto";
import { graphQLRequestHandler } from "./graphql/express.js";
import { env } from "./config/env.js";
import { logger } from "./config/logger.js";
import { healthRouter } from "./modules/health/health.routes.js";
import { notFoundMiddleware } from "./common/middleware/not-found.middleware.js";
import { errorMiddleware } from "./common/middleware/error.middleware.js";
import { corsMiddleware } from "./common/middleware/cors.middleware.js";
import { requestPerformance } from "./common/observability/request-performance.js";

let jobRuntime: Promise<void> | undefined;
function prepareJobDispatch() {
    if (!env.SQS_JOB_QUEUE_URL) return;
    jobRuntime ??= import("./infrastructure/jobs/job-runtime.js")
        .then(({ initializeJobRuntime }) => initializeJobRuntime())
        .catch((error: unknown) => {
            jobRuntime = undefined;
            throw error;
        });
    return jobRuntime;
}

const app = express();
app.set("trust proxy", env.TRUST_PROXY_HOPS);
app.disable("x-powered-by");
app.use(pinoHttp({
    logger,
    genReqId: (_req, res) => {
        const requestId = randomUUID();
        res.setHeader("X-Request-Id", requestId);
        return requestId;
    },
    serializers: {
        req: req => ({ id: req.id, method: req.method }),
        res: res => ({ statusCode: res.statusCode }),
    },
}));
app.use(requestPerformance);
app.use(
    contentSecurityPolicy(), crossOriginOpenerPolicy(), crossOriginResourcePolicy(),
    originAgentCluster(), referrerPolicy(), strictTransportSecurity(), xContentTypeOptions(),
    xDnsPrefetchControl(), xDownloadOptions(), xFrameOptions(), xPermittedCrossDomainPolicies(),
    xPoweredBy(), xXssProtection(),
);
app.use(["/health", "/graphql", "/api/auth"], corsMiddleware);
app.use("/api/auth", async (req, res, next) => {
    const { cognitoRuntime } = await import("./modules/auth/cognito-runtime.js");
    cognitoRuntime.router(req, res, next);
});
app.use(express.json({ limit: "16kb" }));

app.use("/health", healthRouter);

app.get("/health/db", (req, res) => {
    const token = env.DB_HEALTH_TOKEN;
    const authorization = req.get("authorization") ?? "";
    const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    const expectedBytes = Buffer.from(token ?? "");
    const suppliedBytes = Buffer.from(supplied);
    if (!token || expectedBytes.length !== suppliedBytes.length || !timingSafeEqual(expectedBytes, suppliedBytes)) {
        res.status(401).json({ success: false });
        return;
    }
    void import("./infrastructure/database/prisma.js")
        .then(({ prisma }) => prisma.$queryRaw`SELECT 1`)
        .then(() => res.json({ success: true }))
        .catch(() => res.status(503).json({ success: false }));
});

const allowLambdaGraphQLOperation: RequestHandler = (req, res, next) => {
    const body: unknown = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        res.status(403).json({ errors: [{ message: "Operation is not available." }] });
        return;
    }
    const payload = body as Record<string, unknown>;
    if (Object.keys(payload).some(key => key !== "query" && key !== "operationName" && key !== "variables") ||
        typeof payload.query !== "string" ||
        (payload.operationName !== undefined && typeof payload.operationName !== "string")) {
        res.status(403).json({ errors: [{ message: "Operation is not available." }] });
        return;
    }
    try {
        const document = parse(payload.query, { maxTokens: env.GRAPHQL_MAX_TOKENS });
        const operation = document.definitions.length === 1 ? document.definitions[0] : undefined;
        if (env.STORAGE_ENABLED && operation?.kind === Kind.OPERATION_DEFINITION &&
            operation.selectionSet.selections.length === 1) {
            const field = operation.selectionSet.selections[0];
            const supported = operation.operation === "mutation"
                ? ["requestFileUpload", "confirmFileUpload", "cancelFileUpload", "requestFileDownload", "updateMyProfile", "updateAdminProfile"]
                : operation.operation === "query" ? ["fileAsset", "adminProfile"] : [];
            if (field?.kind === Kind.FIELD && supported.includes(field.name.value)) {
                res.locals.lambdaStorageRequest = true;
                const ready = prepareJobDispatch();
                if (ready) void ready.then(() => next(), next);
                else next();
                return;
            }
        }
        if (operation?.kind !== Kind.OPERATION_DEFINITION || operation.operation !== "query" ||
            (operation.variableDefinitions?.length ?? 0) !== 0 || (operation.directives?.length ?? 0) !== 0 ||
            operation.selectionSet.selections.length !== 1) throw new Error("not allowed");
        if (typeof payload.operationName === "string" && payload.operationName !== operation.name?.value) throw new Error("not allowed");
        const health = operation.selectionSet.selections[0];
        if (health.kind === Kind.FIELD && !health.alias &&
            !health.arguments?.length && !health.directives?.length) {
            if (health.name.value === "workspaceRole" && !health.selectionSet) return next();
            const fields = new Set(["id", "email", "firstName", "lastName", "avatarUrl", "role", "status", "emailVerifiedAt", "lastLoginAt", "createdAt", "updatedAt"]);
            if (health.name.value === "me" && health.selectionSet?.selections.every(field =>
                field.kind === Kind.FIELD && fields.has(field.name.value) && !field.alias &&
                !field.selectionSet && !field.arguments?.length && !field.directives?.length)) return next();
        }
        if (health.kind !== Kind.FIELD || health.name.value !== "health" || health.alias || (health.arguments?.length ?? 0) || (health.directives?.length ?? 0) ||
            health.selectionSet?.selections.length !== 1) throw new Error("not allowed");
        const success = health.selectionSet.selections[0];
        if (success.kind !== Kind.FIELD || success.name.value !== "success" || success.alias || (success.arguments?.length ?? 0) || (success.directives?.length ?? 0)) {
            throw new Error("not allowed");
        }
    } catch {
        res.status(403).json({ errors: [{ message: "Operation is not available." }] });
        return;
    }
    next();
};

app.post("/graphql", allowLambdaGraphQLOperation, (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    graphQLRequestHandler(req, res, next);
});

app.use(notFoundMiddleware);
app.use(errorMiddleware);

export default app;
