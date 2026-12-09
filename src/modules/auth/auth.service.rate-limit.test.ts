import { afterEach, describe, expect, it, vi } from "vitest";
import type { Request } from "express";

const repositoryMocks = vi.hoisted(() => ({
    findUserByEmail: vi.fn(),
}));

vi.mock("./auth.repository.js", () => ({
    authRepository: repositoryMocks,
}));

import { env } from "../../config/env.js";
import {
    enforceAccountCodeRequestLimit,
    enforceLoginRateLimit,
    getAccountRateLimitKey,
    loginAccountRateLimiter,
    loginIpRateLimiter,
} from "../../common/rate-limit/auth.rate-limit.js";
import { authService } from "./auth.service.js";

describe("login rate-limit integration", () => {
    const ip = "198.51.100.38";
    const email = "login-rate-limit-test@example.test";
    const accountKey = getAccountRateLimitKey(email);
    const request = {
        ip,
        socket: { remoteAddress: ip },
    } as Request;

    afterEach(async () => {
        await loginIpRateLimiter.reset(ip);
        await loginAccountRateLimiter.reset(accountKey);
        repositoryMocks.findUserByEmail.mockReset();
    });

    it("blocks an over-limit login before looking up the account", async () => {
        for (let attempt = 0; attempt < env.AUTH_RATE_LIMIT_MAX; attempt++) {
            await enforceLoginRateLimit(ip, email);
        }

        await expect(authService.login(
            { email, password: "not-used" },
            request
        )).rejects.toMatchObject({
            statusCode: 429,
            code: "TOO_MANY_REQUESTS",
        });
        expect(repositoryMocks.findUserByEmail).not.toHaveBeenCalled();
    });
});

describe("account code request limits", () => {
    it("enforces the resend cooldown across IPs and normalized email spellings", async () => {
        await enforceAccountCodeRequestLimit("198.51.100.42", "Reader@example.test", "reset");
        await expect(enforceAccountCodeRequestLimit("198.51.100.43", " reader@example.test ", "reset"))
            .rejects.toMatchObject({ statusCode: 429 });
        await expect(enforceAccountCodeRequestLimit("198.51.100.43", "reader@example.test", "verify"))
            .resolves.toBeUndefined();
    });

    it("caps requests from an IP even when every email address is different", async () => {
        const ip = "198.51.100.44";
        for (let index = 0; index < 20; index++) {
            await enforceAccountCodeRequestLimit(ip, `reader-${index}@example.test`, "reset");
        }
        await expect(enforceAccountCodeRequestLimit(ip, "another-reader@example.test", "reset"))
            .rejects.toMatchObject({ statusCode: 429, details: { retryAfterSeconds: expect.any(Number) } });
    });
});
