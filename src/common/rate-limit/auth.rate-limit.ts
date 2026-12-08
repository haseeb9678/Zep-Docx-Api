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

export const authOtpIpRateLimiter = new RateLimitService({
    keyPrefix: "auth:otp:ip",
    points: env.AUTH_RATE_LIMIT_MAX * 4,
    duration,
});

export const authOtpChallengeRateLimiter = new RateLimitService({
    keyPrefix: "auth:otp:challenge",
    points: 5,
    duration,
});

export const authOtpResendIpRateLimiter = new RateLimitService({
    keyPrefix: "auth:otp:resend:ip",
    points: 20,
    duration: 60 * 60,
});

export const authOtpResendChallengeRateLimiter = new RateLimitService({
    keyPrefix: "auth:otp:resend:challenge",
    points: 5,
    duration: 60 * 60,
});

export const authOtpResendCooldownRateLimiter = new RateLimitService({
    keyPrefix: "auth:otp:resend:cooldown",
    points: 1,
    duration: 60,
});

// Generate a consistent account identifier
export const getAccountRateLimitKey = (
    email: string
): string => {
    return createHash("sha256")
        .update(email.trim().toLowerCase())
        .digest("hex");
};

const accountCodeRequestIpLimit = new RateLimitService({ keyPrefix: "auth:code-request:ip", points: 20, duration: 3600 });
const accountCodeRequestAccountLimit = new RateLimitService({ keyPrefix: "auth:code-request:account", points: 5, duration: 3600 });
const accountCodeRequestCooldown = new RateLimitService({ keyPrefix: "auth:code-request:cooldown", points: 1, duration: 60 });

export async function enforceAccountCodeRequestLimit(ip: string, account: string, purpose: "reset" | "verify" | "change") {
    const key = purpose + ":" + getAccountRateLimitKey(account);
    await accountCodeRequestIpLimit.consume(ip);
    await accountCodeRequestCooldown.consume(key);
    await accountCodeRequestAccountLimit.consume(key);
}

// Enforce login rate limits
export const enforceLoginRateLimit = async (
    ip: string,
    email: string
): Promise<void> => {
    const accountKey = getAccountRateLimitKey(email);

    await loginIpRateLimiter.consume(ip);

    await loginAccountRateLimiter.consume(accountKey);
};

export const enforceAuthOtpVerificationRateLimit = async (
    ip: string,
    challengeId: string
): Promise<void> => {
    await authOtpIpRateLimiter.consume(ip);
    await authOtpChallengeRateLimiter.consume(challengeId);
};

export const enforceAuthOtpResendRateLimit = async (
    ip: string,
    challengeId: string
): Promise<void> => {
    await authOtpResendIpRateLimiter.consume(ip);
    await authOtpResendChallengeRateLimiter.consume(challengeId);
    await authOtpResendCooldownRateLimiter.consume(challengeId);
};
