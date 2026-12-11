import cors from "cors";
import type { RequestHandler } from "express";

import { env } from "../../config/env.js";
import { AppError } from "../errors/app.error.js";

const allowedOrigins = new Set(env.CORS_ALLOWED_ORIGINS);

const browserCors = cors({
    origin: (origin, callback) => {
        if (origin === undefined) {
            callback(null, false);
        } else if (allowedOrigins.has(origin)) {
            callback(null, true);
        } else {
            // Reject before routing so a browser cannot trigger a cookie-authenticated mutation.
            callback(new AppError("Origin is not allowed", 403, "FORBIDDEN"));
        }
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
        "Content-Type",
        "Authorization",
        "Apollo-Require-Preflight",
        "X-Apollo-Operation-Name",
        "Idempotency-Key",
        "X-Signing-Credential",
    ],
    exposedHeaders: ["X-Request-Id", "RateLimit", "RateLimit-Policy", "Retry-After", "Content-Disposition"],
    credentials: true,
    maxAge: 300,
});

export const corsMiddleware: RequestHandler = (req, res, next) => {
    // Include denials and requests without Origin in cache variation too.
    res.vary("Origin");
    browserCors(req, res, next);
};
