
import { rateLimit } from "express-rate-limit";

import { env } from "../../config/env.js";

import { AppError } from "../errors/app.error.js";

// General API rate limiter
export const apiRateLimiter = rateLimit({

    // Rate-limit window duration
    windowMs: env.RATE_LIMIT_WINDOW_MS,

    // Maximum requests per client
    limit: env.RATE_LIMIT_MAX,

    // Modern standardized rate-limit headers
    standardHeaders: "draft-8",

    // Disable legacy X-RateLimit headers
    legacyHeaders: false,

    // Exclude health checks from the general limiter
    skip: (req) => req.path === "/health",

    // Count successful and unsuccessful requests
    skipSuccessfulRequests: false,

    skipFailedRequests: false,

    // Reject excessive requests through global error handling
    handler: (_req, _res, next) => {
        next(
            new AppError(
                "Too many requests. Please try again later.",
                429,
                "TOO_MANY_REQUESTS"
            )
        );
    },
});
