
import express from "express";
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

import { randomUUID, timingSafeEqual } from "node:crypto";

import { env } from "./config/env.js";
import { logger } from "./config/logger.js";

import { apiRateLimiter } from
    "./common/middleware/rate-limit.middleware.js";

import { healthRouter } from
    "./modules/health/health.routes.js";

import { homeRouter } from
    "./modules/home/home.routes.js";
import { cognitoRuntime } from "./modules/auth/cognito-runtime.js";
import { graphQLRequestHandler } from "./graphql/express.js";
import { notFoundMiddleware } from "./common/middleware/not-found.middleware.js";
import { errorMiddleware } from "./common/middleware/error.middleware.js";
import { corsMiddleware } from "./common/middleware/cors.middleware.js";
import { fileRouter } from "./modules/files/file.routes.js";
import { envelopeRouter } from "./modules/envelopes/envelope.routes.js";
import { contactRouter } from "./modules/contacts/contact.routes.js";
import { adminRouter } from "./modules/admin/admin.routes.js";
import { templateRouter } from "./modules/templates/template.routes.js";
import { signingRouter } from "./modules/signing/signing.routes.js";
import { initializeJobRuntime } from "./infrastructure/jobs/job-runtime.js";
import { requestPerformance } from "./common/observability/request-performance.js";

export function createApp(options: { lambda?: boolean } = {}) {
    const app = express();

    app.set("trust proxy", env.TRUST_PROXY_HOPS);

    // Disable framework identification
    app.disable("x-powered-by");

    // HTTP request logging and request correlation
    app.use(
        pinoHttp({
            logger,

            genReqId: (_req, res) => {
                const requestId = randomUUID();

                res.setHeader(
                    "X-Request-Id",
                    requestId
                );

                return requestId;
            },

            autoLogging: {
                ignore: (req) => req.url === "/health",
            },

            serializers: {
                req: (req) => ({
                    id: req.id,
                    method: req.method,
                }),

                res: (res) => ({
                    statusCode: res.statusCode,
                }),
            },
        })
    );

    app.use(requestPerformance);

    // Security headers
    app.use(
        contentSecurityPolicy(),
        crossOriginOpenerPolicy(),
        crossOriginResourcePolicy(),
        originAgentCluster(),
        referrerPolicy(),
        strictTransportSecurity(),
        xContentTypeOptions(),
        xDnsPrefetchControl(),
        xDownloadOptions(),
        xFrameOptions(),
        xPermittedCrossDomainPolicies(),
        xPoweredBy(),
        xXssProtection()
    );

    app.use(corsMiddleware);
    app.use("/api/auth", cognitoRuntime.router);

    // Configure file verification and signing job dispatch before handling requests.
    initializeJobRuntime();

    // General API rate limiting
    app.use(apiRateLimiter);

    // JSON request parser
    if (options.lambda) app.use("/graphql", express.json({ limit: "16kb" }));
    app.use(express.json({ limit: "1mb" }));

    // GraphQL initializes once per runtime.
    app.use("/graphql", (_req, res, next) => {
        res.set("Cache-Control", "private, no-store");
        next();
    }, graphQLRequestHandler);

    // REST health endpoints
    if (options.lambda) {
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
    }
    app.use("/health", healthRouter);
    app.use("/api/v1/files", fileRouter);
    app.use("/api/v1/envelopes", envelopeRouter);
    app.use("/api/v1/templates", templateRouter);
    app.use("/api/v1/contacts", contactRouter);
    app.use("/api/v1/admin", adminRouter);
    app.use("/api/v1/signing", (_req, res, next) => {
        res.set("Cache-Control", "private, no-store");
        next();
    }, signingRouter);


    // HTML API landing page
    if (!options.lambda) app.use("/", homeRouter);

    // Handle unmatched routes and REST errors in both deployment modes.
    app.use(notFoundMiddleware);
    app.use(errorMiddleware);

    return app;
}
