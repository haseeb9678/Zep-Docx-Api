import { afterEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";

const repositoryMocks = vi.hoisted(() => ({
    findUserByEmail: vi.fn(),
}));

vi.mock("./auth.repository.js", () => ({
    authRepository: repositoryMocks,
}));

import { env } from "../../config/env.js";
import {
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
            request,
            {} as Response
        )).rejects.toMatchObject({
            statusCode: 429,
            code: "TOO_MANY_REQUESTS",
        });
        expect(repositoryMocks.findUserByEmail).not.toHaveBeenCalled();
    });
});
