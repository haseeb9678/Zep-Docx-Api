import express from "express";
import helmet from "helmet";
import cors from "cors";
import pinoHttp from "pino-http";

import { env } from "./config/env.js";
import { logger } from "./config/logger.js";

import { healthService } from "./modules/health/health.service.js";
import { healthRouter } from "./modules/health/health.routes.js";

const app = express();

// Disable framework identification
app.disable("x-powered-by");

// HTTP request logging
app.use(
    pinoHttp({
        logger,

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
app.use(helmet());

// CORS configuration
app.use(
    cors({
        origin: env.CLIENT_URL,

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
        ],

        credentials: true,
    })
);

// JSON request parser
app.use(express.json({ limit: "1mb" }));

// REST health endpoints
app.use("/health", healthRouter);

// Root endpoint
app.get("/", (_req, res) => {
    res.status(200).json({
        message: "Hello, from Zep-Dot server!",
    });
});

export default app;