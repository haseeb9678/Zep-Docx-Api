import { createHash } from "node:crypto";

import { env } from "../../config/env.js";

import { RateLimitService } from "./rate-limit.service.js";

const duration = Math.ceil(
    env.AUTH_RATE_LIMIT_WINDOW_MS / 1000
);

// Login rate limiter per IP address
export const loginIpRateLimiter = new RateLimitService({
    keyPrefix: "auth:login:ip",
    points: env.AUTH_RATE_LIMIT_MAX * 4,
    duration,
});

// Login rate limiter per account
export const loginAccountRateLimiter = new RateLimitService({
    keyPrefix: "auth:login:account",
    points: env.AUTH_RATE_LIMIT_MAX,
    duration,
});

// Generate a consistent account identifier
export const getAccountRateLimitKey = (
    email: string
): string => {
    return createHash("sha256")
        .update(email.trim().toLowerCase())
        .digest("hex");
};

// Enforce login rate limits
export const enforceLoginRateLimit = async (
    ip: string,
    email: string
): Promise<void> => {
    const accountKey = getAccountRateLimitKey(email);

    await loginIpRateLimiter.consume(ip);

    await loginAccountRateLimiter.consume(accountKey);
};