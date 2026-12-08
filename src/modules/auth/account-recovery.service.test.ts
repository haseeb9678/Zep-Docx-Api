import { createHash } from "node:crypto";
import type { Request } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { repository, emailService, limits, requireCurrentPassword } = vi.hoisted(() => ({
    repository: {
        findUserByEmail: vi.fn(), findUserById: vi.fn(), findLocalIdentity: vi.fn(), createAccountCode: vi.fn(),
        findAuthOtpChallenge: vi.fn(), rotateSecurityToken: vi.fn(), completeEmailVerification: vi.fn(),
    },
    emailService: { ensureAvailable: vi.fn(), sendAuthOtpEmail: vi.fn(), sendWelcomeEmail: vi.fn() },
    limits: { enforceAccountCodeRequestLimit: vi.fn(), enforceAuthOtpVerificationRateLimit: vi.fn() },
    requireCurrentPassword: vi.fn(),
}));

vi.mock("./auth.repository.js", () => ({ authRepository: repository }));
vi.mock("./auth.service.js", () => ({ requestIp: () => "198.51.100.2", authService: { requireCurrentPassword } }));
vi.mock("./account-email.js", () => ({ dispatchAccountEmail: vi.fn() }));
vi.mock("../../infrastructure/email/email.service.js", () => ({ emailService }));
vi.mock("../../common/rate-limit/auth.rate-limit.js", () => limits);

import { accountRecoveryService } from "./account-recovery.service.js";
import { accountCodeDigest } from "./auth-otp.js";

const req = {} as Request;
const code = "123456";
const id = "4a99e61b-9cf5-4054-9bb8-70e174542fd1";
const user = { id: "owner", email: "reader@example.test", firstName: "Reader", status: "ACTIVE" };
const challenge = {
    id, user, userId: user.id, kind: "PASSWORD_RESET", consumedAt: null,
    expiresAt: new Date(Date.now() + 300_000),
    tokenHash: accountCodeDigest("reset", id, code) + ".0",
};

beforeEach(() => {
    vi.resetAllMocks();
    repository.findUserByEmail.mockResolvedValue(user);
    repository.findUserById.mockResolvedValue(user);
    repository.findLocalIdentity.mockResolvedValue({ password_hash: "password-hash" });
    repository.createAccountCode.mockResolvedValue({ emailJobId: null });
    repository.findAuthOtpChallenge.mockResolvedValue(challenge);
    repository.rotateSecurityToken.mockResolvedValue(true);
});

describe("account recovery codes", () => {
    it("returns a challenge-shaped response for unknown addresses without sending anything", async () => {
        repository.findUserByEmail.mockResolvedValue(null);
        await expect(accountRecoveryService.requestPasswordCode(user.email, req)).resolves.toMatch(/^[a-f0-9-]{36}$/);
        expect(repository.createAccountCode).not.toHaveBeenCalled();
        expect(emailService.sendAuthOtpEmail).not.toHaveBeenCalled();
    });

    it("checks sending limits before looking up the account", async () => {
        limits.enforceAccountCodeRequestLimit.mockRejectedValueOnce(new Error("limited"));
        await expect(accountRecoveryService.requestPasswordCode(user.email, req)).rejects.toThrow("limited");
        expect(repository.findUserByEmail).not.toHaveBeenCalled();
    });

    it("issues a reset code with a purpose-bound hash", async () => {
        const challengeId = await accountRecoveryService.requestPasswordCode(user.email, req);
        const [input, mail] = repository.createAccountCode.mock.calls[0];
        expect(input).toMatchObject({
            id: challengeId, userId: user.id, kind: "PASSWORD_RESET",
            tokenHash: accountCodeDigest("reset", challengeId, mail.code) + ".0",
        });
        expect(mail).toMatchObject({ code: expect.stringMatching(/^\d{6}$/), purpose: "reset" });
    });

    it("exchanges a valid code for a short-lived token consumed by the existing reset handler", async () => {
        const token = await accountRecoveryService.verifyPasswordCode(id, code, req);
        const recorded = accountCodeDigest("reset", id, code) + ".1";
        expect(repository.rotateSecurityToken).toHaveBeenNthCalledWith(1, id, challenge.tokenHash, recorded);
        expect(repository.rotateSecurityToken).toHaveBeenNthCalledWith(2, id, recorded, createHash("sha256").update(token).digest("hex"), expect.any(Date));
    });

    it("counts wrong guesses, then blocks capped or exchanged challenges", async () => {
        await expect(accountRecoveryService.verifyPasswordCode(id, "333333", req)).rejects.toMatchObject({ code: "BAD_USER_INPUT" });
        expect(repository.rotateSecurityToken).toHaveBeenCalledTimes(1);
        repository.rotateSecurityToken.mockClear();
        repository.findAuthOtpChallenge.mockResolvedValueOnce({ ...challenge, tokenHash: accountCodeDigest("reset", id, code) + ".5" })
            .mockResolvedValueOnce({ ...challenge, tokenHash: "a".repeat(64) });
        await expect(accountRecoveryService.verifyPasswordCode(id, code, req)).rejects.toMatchObject({ code: "BAD_USER_INPUT" });
        await expect(accountRecoveryService.verifyPasswordCode(id, code, req)).rejects.toMatchObject({ code: "BAD_USER_INPUT" });
        expect(repository.rotateSecurityToken).not.toHaveBeenCalled();
    });

    it("rejects expired or consumed codes before recording another attempt", async () => {
        repository.findAuthOtpChallenge.mockResolvedValueOnce({ ...challenge, expiresAt: new Date(0) })
            .mockResolvedValueOnce({ ...challenge, consumedAt: new Date() });
        await expect(accountRecoveryService.verifyPasswordCode(id, code, req)).rejects.toMatchObject({ code: "BAD_USER_INPUT" });
        await expect(accountRecoveryService.verifyPasswordCode(id, code, req)).rejects.toMatchObject({ code: "BAD_USER_INPUT" });
        expect(repository.rotateSecurityToken).not.toHaveBeenCalled();
    });

    it("scopes verification to the current user and prevents a reset code from verifying email", async () => {
        await expect(accountRecoveryService.verifyEmailCode(user.id, id, code, req)).rejects.toMatchObject({ code: "BAD_USER_INPUT" });
        repository.findAuthOtpChallenge.mockResolvedValueOnce({
            ...challenge, kind: "EMAIL_VERIFICATION", tokenHash: accountCodeDigest("verify", id, code) + ".0",
        });
        await expect(accountRecoveryService.verifyEmailCode("other-user", id, code, req)).rejects.toMatchObject({ code: "BAD_USER_INPUT" });
        expect(repository.completeEmailVerification).not.toHaveBeenCalled();
    });

    it("checks the current password before sending a change-password code", async () => {
        requireCurrentPassword.mockRejectedValueOnce(new Error("incorrect password"));
        await expect(accountRecoveryService.requestPasswordChangeCode(user.id, "bad password", req)).rejects.toThrow("incorrect password");
        expect(repository.createAccountCode).not.toHaveBeenCalled();

        const challengeId = await accountRecoveryService.requestPasswordChangeCode(user.id, "correct password", req);
        const [input, mail] = repository.createAccountCode.mock.calls[0];
        expect(input.tokenHash).toBe(accountCodeDigest("change", challengeId, mail.code) + ".0");
        expect(mail.purpose).toBe("change");
    });

    it("rejects recovery codes and codes issued to another account for password changes", async () => {
        await expect(accountRecoveryService.verifyPasswordChangeCode(user.id, id, code, req)).rejects.toMatchObject({ code: "BAD_USER_INPUT" });
        repository.findAuthOtpChallenge.mockResolvedValue({ ...challenge, tokenHash: accountCodeDigest("change", id, code) + ".0" });
        await expect(accountRecoveryService.verifyPasswordChangeCode("other-user", id, code, req)).rejects.toMatchObject({ code: "BAD_USER_INPUT" });
        expect(repository.rotateSecurityToken).not.toHaveBeenCalled();

        await expect(accountRecoveryService.verifyPasswordChangeCode(user.id, id, code, req)).resolves.toEqual({
            id, hash: accountCodeDigest("change", id, code) + ".1",
        });
    });
});
