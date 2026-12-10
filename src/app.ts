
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
import cors from "cors";
import { pinoHttp } from "pino-http";

import { randomUUID } from "node:crypto";

import { env } from "./config/env.js";
import { logger } from "./config/logger.js";

import { apiRateLimiter } from
    "./common/middleware/rate-limit.middleware.js";

import { healthRouter } from
    "./modules/health/health.routes.js";

import { homeRouter } from
    "./modules/home/home.routes.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { graphQLRequestHandler } from "./graphql/express.js";
import { notFoundMiddleware } from "./common/middleware/not-found.middleware.js";
import { errorMiddleware } from "./common/middleware/error.middleware.js";
import { AppError } from "./common/errors/app.error.js";
import { fileRouter } from "./modules/files/file.routes.js";
import { envelopeRouter } from "./modules/envelopes/envelope.routes.js";
import { contactRouter } from "./modules/contacts/contact.routes.js";
import { templateRouter } from "./modules/templates/template.routes.js";
import { signingRouter } from "./modules/signing/signing.routes.js";
import { newsletterRouter } from "./modules/newsletter/newsletter.routes.js";
import { outboxCronRouter } from "./modules/outbox/outbox-cron.routes.js";
import { initializeJobRuntime } from "./infrastructure/jobs/job-runtime.js";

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

// CORS configuration
app.use(
    cors({
        origin: (origin, callback) => {
            const trusted = [
                env.CLIENT_URL,
                ...(env.TRUSTED_FRONTEND_ORIGINS?.split(",").map((item) => item.trim()).filter(Boolean) ?? []),
            ];
            if (!origin || trusted.includes(origin)) {
                callback(null, true);
                return;
            }
            callback(new AppError("Origin is not allowed", 403, "FORBIDDEN"));
        },

        methods: [
            "GET",
            "POST",
            "PUT",
            "PATCH",
            "DELETE",
            "OPTIONS",
        ],

        allowedHeaders: [
            "Content-Type",
            "Authorization",
            "Apollo-Require-Preflight",
            "X-Apollo-Operation-Name",
            "Idempotency-Key",
        ],

        exposedHeaders: [
            "X-Request-Id",
            "RateLimit",
            "RateLimit-Policy",
            "Retry-After",
        ],

        credentials: true,
    })
);

// Signed callbacks have their own parser and authentication, before the public API limiter and parser.
const jobs = initializeJobRuntime();
if (jobs) app.use(jobs);

// General API rate limiting
app.use(apiRateLimiter);

// JSON request parser
app.use(express.json({ limit: "1mb" }));

// GraphQL is initialized once per runtime and is shared by Vercel and standalone.
app.use("/graphql", (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
}, graphQLRequestHandler);

// REST health endpoints
app.use("/health", healthRouter);
app.use("/api/v1/files", fileRouter);
app.use("/api/v1/envelopes", envelopeRouter);
app.use("/api/v1/templates", templateRouter);
app.use("/api/v1/contacts", contactRouter);
app.use("/api/v1/newsletter", newsletterRouter);
app.use("/api/v1/signing", (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
}, signingRouter);
if (env.JOB_PROVIDER !== "qstash") app.use("/api/internal/outbox", outboxCronRouter);

// Authentication redirects and OAuth callbacks
app.use(authRouter);

// HTML API landing page
app.use("/", homeRouter);

// Handle unmatched routes and REST errors in both deployment modes.
app.use(notFoundMiddleware);
app.use(errorMiddleware);

export default app;
