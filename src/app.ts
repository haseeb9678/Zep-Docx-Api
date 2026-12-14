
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
import { corsMiddleware } from "./common/middleware/cors.middleware.js";
import { fileRouter } from "./modules/files/file.routes.js";
import { envelopeRouter } from "./modules/envelopes/envelope.routes.js";
import { contactRouter } from "./modules/contacts/contact.routes.js";
import { adminRouter } from "./modules/admin/admin.routes.js";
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

app.use(corsMiddleware);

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
app.use("/api/v1/admin", adminRouter);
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
