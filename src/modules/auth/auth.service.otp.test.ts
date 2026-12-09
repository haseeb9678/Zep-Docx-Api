import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";

const mocks = vi.hoisted(() => ({
    repository: {
        findUserByEmail: vi.fn(),
        findLocalIdentity: vi.fn(),
        createLocalUser: vi.fn(),
        createSecurityToken: vi.fn(),
        findAuthOtpChallenge: vi.fn(),
        hasKnownDevice: vi.fn(),
        updateLastLogin: vi.fn(),
        createSession: vi.fn(),
        rotateSecurityToken: vi.fn(),
        rotateRefreshToken: vi.fn(),
        revokeSession: vi.fn(),
        completeAuthOtpAndCreateSession: vi.fn(),
    },
    email: {
        ensureAvailable: vi.fn(),
        sendAuthOtpEmail: vi.fn(),
        sendWelcomeEmail: vi.fn(),
        sendNewLoginEmail: vi.fn(),
    },
    password: {
        hashPassword: vi.fn(),
        verifyPassword: vi.fn(),
        needsPasswordRehash: vi.fn(),
    },
    tokens: {
        generateAccessToken: vi.fn(),
        generateRefreshToken: vi.fn(),
        hashRefreshToken: vi.fn(),
        getRefreshTokenExpiry: vi.fn(),
    },
    cookies: {
        setRefreshCookie: vi.fn(),
        getCookie: vi.fn(),
    },
}));

vi.mock("./auth.repository.js", () => ({ authRepository: mocks.repository }));
vi.mock("../../infrastructure/email/email.service.js", () => ({ emailService: mocks.email }));
vi.mock("../../common/security/password.js", () => mocks.password);
vi.mock("../../common/security/token.js", () => mocks.tokens);
vi.mock("../../common/security/cookie.js", () => ({
    clearRefreshCookie: vi.fn(),
    setRefreshCookie: mocks.cookies.setRefreshCookie,
    getCookie: mocks.cookies.getCookie,
}));
vi.mock("./account-email.js", () => ({
    dispatchAccountEmail: vi.fn().mockResolvedValue(undefined),
    queueAccountEmails: vi.fn().mockReturnValue(false),
}));

import {
    authOtpChallengeRateLimiter,
    authOtpIpRateLimiter,
    authOtpResendChallengeRateLimiter,
    authOtpResendCooldownRateLimiter,
    authOtpResendIpRateLimiter,
    getAccountRateLimitKey,
    loginAccountRateLimiter,
    loginIpRateLimiter,
} from "../../common/rate-limit/auth.rate-limit.js";
import { env } from "../../config/env.js";
import { hashAuthOtp } from "./auth-otp.js";
import { authService } from "./auth.service.js";

const ip = "198.51.100.221";
const challengeId = "e3972bd4-6cb2-4caf-a8cc-e634a9f568a0";
const email = "otp-flow@example.test";
const user = {
    id: "f948fc92-3c29-4dfb-8292-c259073841e3",
    email,
    firstName: "Ada",
    lastName: "Lovelace",
    avatarUrl: null,
    role: "USER" as const,
    status: "ACTIVE" as const,
    emailVerifiedAt: new Date(),
};

const request = {
    ip,
    socket: { remoteAddress: ip },
    get: (name: string) => name.toLowerCase() === "user-agent" ? "OTP test client" : undefined,
} as unknown as Request;

const response = {} as Response;

beforeEach(() => {
    vi.clearAllMocks();
    env.AUTH_SIGNUP_OTP_ENABLED = false;
    mocks.repository.findUserByEmail.mockResolvedValue(user);
    mocks.repository.createLocalUser.mockResolvedValue({
        ...user,
        emailVerifiedAt: new Date(),
        emailJobId: null,
        verificationChallengeId: null,
    });
    mocks.repository.findLocalIdentity.mockResolvedValue({ id: "identity", password_hash: "password-hash" });
    mocks.repository.createSecurityToken.mockImplementation(async (input: { id: string }) => ({
        id: input.id,
        emailJobId: null,
    }));
    mocks.repository.findAuthOtpChallenge.mockResolvedValue({
        id: challengeId,
        userId: user.id,
        kind: "EMAIL_VERIFICATION",
        tokenHash: hashAuthOtp(challengeId, "042681"),
        expiresAt: new Date(Date.now() + 5 * 60_000),
        consumedAt: null,
        user,
    });
    mocks.repository.hasKnownDevice.mockResolvedValue(true);
    mocks.repository.createSession.mockResolvedValue({ id: "session-id", emailJobId: null });
    mocks.repository.rotateRefreshToken.mockResolvedValue({
        replayed: false,
        invalid: false,
        sessionId: "session-id",
        user: { ...user, emailVerifiedAt: null },
    });
    mocks.repository.rotateSecurityToken.mockResolvedValue(true);
    mocks.repository.completeAuthOtpAndCreateSession.mockResolvedValue({
        user,
        sessionId: "session-id",
        loginEmailJobId: null,
        welcomeEmailJobId: null,
        newlyVerified: false,
    });
    mocks.email.ensureAvailable.mockImplementation(() => undefined);
    mocks.email.sendAuthOtpEmail.mockResolvedValue({ status: "ACCEPTED", provider: "test" });
    mocks.email.sendWelcomeEmail.mockResolvedValue({ status: "ACCEPTED", provider: "test" });
    mocks.email.sendNewLoginEmail.mockResolvedValue({ status: "ACCEPTED", provider: "test" });
    mocks.password.hashPassword.mockResolvedValue("new-hash");
    mocks.password.verifyPassword.mockResolvedValue(true);
    mocks.password.needsPasswordRehash.mockReturnValue(false);
    mocks.tokens.generateAccessToken.mockResolvedValue("access-token");
    mocks.tokens.generateRefreshToken.mockReturnValue("refresh-token");
    mocks.tokens.hashRefreshToken.mockReturnValue("refresh-token-hash");
    mocks.tokens.getRefreshTokenExpiry.mockReturnValue(new Date(Date.now() + 60_000));
    mocks.cookies.setRefreshCookie.mockImplementation(() => undefined);
});

afterEach(async () => {
    await Promise.all([
        loginIpRateLimiter.reset(ip),
        loginAccountRateLimiter.reset(getAccountRateLimitKey(email)),
        authOtpIpRateLimiter.reset(ip),
        authOtpChallengeRateLimiter.reset(challengeId),
        authOtpResendIpRateLimiter.reset(ip),
        authOtpResendChallengeRateLimiter.reset(challengeId),
        authOtpResendCooldownRateLimiter.reset(challengeId),
    ]);
});

describe("email OTP authentication", () => {
    it("creates an unverified account without a signup OTP when disabled", async () => {
        mocks.repository.findUserByEmail.mockResolvedValueOnce(null);
        mocks.repository.createLocalUser.mockResolvedValueOnce({
            ...user,
            emailVerifiedAt: null,
            emailJobId: null,
            verificationChallengeId: null,
        });
        const result = await authService.register({
            email,
            password: "correct password",
            firstName: "Ada",
            lastName: "Lovelace",
        });

        expect(result).toMatchObject({
            challengeId: null,
            emailVerified: false,
            session: null,
        });
        expect(mocks.repository.createLocalUser).toHaveBeenCalledWith(expect.objectContaining({
            passwordHash: "new-hash",
        }));
        expect(mocks.repository.createSecurityToken).not.toHaveBeenCalled();
        expect(mocks.email.ensureAvailable).not.toHaveBeenCalled();
        expect(mocks.repository.createSession).not.toHaveBeenCalled();
        expect(mocks.cookies.setRefreshCookie).not.toHaveBeenCalled();
    });

    it("retains the signup OTP challenge when the feature flag is enabled", async () => {
        env.AUTH_SIGNUP_OTP_ENABLED = true;
        mocks.repository.findUserByEmail.mockResolvedValueOnce(null);
        mocks.repository.createLocalUser.mockResolvedValueOnce({
            ...user,
            emailVerifiedAt: null,
            emailJobId: null,
            verificationChallengeId: challengeId,
        });

        const result = await authService.register({
            email,
            password: "correct password",
            firstName: "Ada",
            lastName: "Lovelace",
        });

        expect(result).toMatchObject({ challengeId, session: null, emailVerified: false, emailDeliveryStatus: "ACCEPTED" });
        expect(mocks.email.ensureAvailable).toHaveBeenCalledOnce();
        expect(mocks.email.sendAuthOtpEmail).toHaveBeenCalledOnce();
        expect(mocks.repository.createSession).not.toHaveBeenCalled();
    });

    it("signs in a verified account with a correct password and creates no OTP", async () => {
        const result = await authService.signIn({ email, password: "correct password" }, request, response);

        expect(result).toMatchObject({
            session: { accessToken: "access-token", user: { emailVerified: true } },
            challenge: null,
            emailVerified: true,
        });
        expect(mocks.repository.createSession).toHaveBeenCalledWith(expect.objectContaining({ userId: user.id }));
        expect(mocks.cookies.setRefreshCookie).toHaveBeenCalledOnce();
        expect(mocks.repository.createSecurityToken).not.toHaveBeenCalled();
        expect(mocks.email.sendAuthOtpEmail).not.toHaveBeenCalled();
    });

    it("issues a restricted session for an unverified account without sending a login OTP", async () => {
        mocks.repository.findUserByEmail.mockResolvedValue({ ...user, emailVerifiedAt: null });

        await expect(authService.signIn({ email, password: "correct password" }, request, response))
            .resolves.toMatchObject({
                session: { accessToken: "access-token", user: { emailVerified: false } },
                challenge: null,
                emailVerified: false,
            });
        expect(mocks.email.sendAuthOtpEmail).not.toHaveBeenCalled();
        expect(mocks.repository.createSession).toHaveBeenCalledOnce();
        expect(mocks.cookies.setRefreshCookie).toHaveBeenCalledOnce();
    });

    it("keeps an unverified session alive through refresh", async () => {
        mocks.cookies.getCookie.mockReturnValue("refresh-token");

        const result = await authService.refresh(request, response);

        expect(result).toMatchObject({ accessToken: "access-token", user: { emailVerified: false } });
        expect(mocks.repository.revokeSession).not.toHaveBeenCalled();
        expect(mocks.cookies.setRefreshCookie).toHaveBeenCalledOnce();
    });

    it("rejects an incorrect password before creating a session or verification challenge", async () => {
        mocks.password.verifyPassword.mockResolvedValue(false);
        await expect(authService.signIn({ email, password: "wrong password" }, request, response))
            .rejects.toMatchObject({ code: "UNAUTHENTICATED" });
        expect(mocks.repository.createSecurityToken).not.toHaveBeenCalled();
        expect(mocks.repository.createSession).not.toHaveBeenCalled();
    });
    it("requires a code after a valid password and does not issue a session at that step", async () => {
        const result = await authService.login({ email, password: "correct password" }, request);

        expect(result).toMatchObject({ challengeId: expect.any(String), emailDeliveryStatus: "ACCEPTED" });
        expect(mocks.email.sendAuthOtpEmail).toHaveBeenCalledOnce();
        expect(mocks.repository.completeAuthOtpAndCreateSession).not.toHaveBeenCalled();
        expect(mocks.tokens.generateAccessToken).not.toHaveBeenCalled();
        expect(mocks.cookies.setRefreshCookie).not.toHaveBeenCalled();
    });

    it("does not create a session when the submitted code is incorrect", async () => {
        await expect(authService.verifyAuthOtp(challengeId, "999999", request, response))
            .rejects.toMatchObject({ code: "BAD_USER_INPUT" });

        expect(mocks.repository.completeAuthOtpAndCreateSession).not.toHaveBeenCalled();
        expect(mocks.cookies.setRefreshCookie).not.toHaveBeenCalled();
    });

    it("consumes a valid code and issues the authenticated session", async () => {
        const result = await authService.verifyAuthOtp(challengeId, "042681", request, response);

        expect(mocks.repository.completeAuthOtpAndCreateSession).toHaveBeenCalledWith(
            expect.objectContaining({ challengeId, userId: user.id, tokenHash: hashAuthOtp(challengeId, "042681") + ".1" })
        );
        expect(mocks.tokens.generateAccessToken).toHaveBeenCalledWith({ userId: user.id, sessionId: "session-id" });
        expect(mocks.cookies.setRefreshCookie).toHaveBeenCalledOnce();
        expect(result).toMatchObject({ accessToken: "access-token", user: { id: user.id, emailVerified: true } });
    });
});
