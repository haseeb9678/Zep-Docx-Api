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
import { prisma } from "./infrastructure/database/prisma.js";
import { healthRouter } from "./modules/health/health.routes.js";
import { notFoundMiddleware } from "./common/middleware/not-found.middleware.js";
import { errorMiddleware } from "./common/middleware/error.middleware.js";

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
app.use(
    contentSecurityPolicy(), crossOriginOpenerPolicy(), crossOriginResourcePolicy(),
    originAgentCluster(), referrerPolicy(), strictTransportSecurity(), xContentTypeOptions(),
    xDnsPrefetchControl(), xDownloadOptions(), xFrameOptions(), xPermittedCrossDomainPolicies(),
    xPoweredBy(), xXssProtection(),
);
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
    void prisma.$queryRaw`SELECT 1`
        .then(() => res.json({ success: true }))
        .catch(() => res.status(503).json({ success: false }));
});

const isAllowedHealthQuery: RequestHandler = (req, res, next) => {
    const body: unknown = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        res.status(403).json({ errors: [{ message: "Operation is not available." }] });
        return;
    }
    const payload = body as Record<string, unknown>;
    if (Object.keys(payload).some(key => key !== "query") || typeof payload.query !== "string") {
        res.status(403).json({ errors: [{ message: "Operation is not available." }] });
        return;
    }
    try {
        const document = parse(payload.query);
        const operation = document.definitions.length === 1 ? document.definitions[0] : undefined;
        if (operation?.kind !== Kind.OPERATION_DEFINITION || operation.operation !== "query" ||
            (operation.variableDefinitions?.length ?? 0) !== 0 || (operation.directives?.length ?? 0) !== 0 ||
            operation.selectionSet.selections.length !== 1) throw new Error("not allowed");
        const health = operation.selectionSet.selections[0];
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

app.post("/graphql", isAllowedHealthQuery, (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    graphQLRequestHandler(req, res, next);
});

app.use(notFoundMiddleware);
app.use(errorMiddleware);

export default app;
