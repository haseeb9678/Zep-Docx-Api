import { afterEach, describe, expect, it } from "vitest";

import { env } from "../../config/env.js";
import {
    enforceLoginRateLimit,
    getAccountRateLimitKey,
    loginAccountRateLimiter,
    loginIpRateLimiter,
} from "./auth.rate-limit.js";

describe("authentication rate limits", () => {
    const ip = "198.51.100.27";
    const email = "rate-limit-test@example.test";
    const accountKey = getAccountRateLimitKey(email);

    afterEach(async () => {
        await loginIpRateLimiter.reset(ip);
        await loginAccountRateLimiter.reset(accountKey);
    });

    it("uses a normalized, non-reversible account key", () => {
        expect(getAccountRateLimitKey(" RATE-LIMIT-TEST@example.test "))
            .toBe(accountKey);
        expect(accountKey).not.toContain(email);
    });

    it("blocks further login attempts after the per-account allowance", async () => {
        for (let attempt = 0; attempt < env.AUTH_RATE_LIMIT_MAX; attempt++) {
            await enforceLoginRateLimit(ip, email);
        }

        await expect(enforceLoginRateLimit(ip, email)).rejects.toMatchObject({
            statusCode: 429,
            code: "TOO_MANY_REQUESTS",
            details: { retryAfterSeconds: expect.any(Number) },
        });
    });

    it("blocks further login attempts after the per-IP allowance", async () => {
        const ipLimit = env.AUTH_RATE_LIMIT_MAX * 4;
        for (let attempt = 0; attempt < ipLimit; attempt++) {
            await enforceLoginRateLimit(ip, `user-${attempt}@example.test`);
        }

        await expect(
            enforceLoginRateLimit(ip, "another-user@example.test")
        ).rejects.toMatchObject({
            statusCode: 429,
            code: "TOO_MANY_REQUESTS",
        });
    });
});
