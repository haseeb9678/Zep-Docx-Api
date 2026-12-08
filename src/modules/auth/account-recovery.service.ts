import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import { AppError } from "../../common/errors/app.error.js";
import { enforceAccountCodeRequestLimit, enforceAuthOtpVerificationRateLimit } from "../../common/rate-limit/auth.rate-limit.js";
import { env } from "../../config/env.js";
import { emailService } from "../../infrastructure/email/email.service.js";
import { dispatchAccountEmail } from "./account-email.js";
import { accountCodeDigest, accountCodeKind, type AccountCodePurpose } from "./auth-otp.js";
import { authRepository } from "./auth.repository.js";
import { authService, requestIp } from "./auth.service.js";

const invalidCode = () => new AppError("Invalid or expired verification code", 400, "BAD_USER_INPUT");
const limit = 5;

async function issueCode(user: { id: string; email: string; firstName: string }, challengeId: string, purpose: AccountCodePurpose) {
    const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
    const ttl = env.AUTH_OTP_TTL_MINUTES;
    const challenge = await authRepository.createAccountCode({
        id: challengeId,
        userId: user.id,
        kind: accountCodeKind(purpose),
        tokenHash: accountCodeDigest(purpose, challengeId, code) + ".0",
        expiresAt: new Date(Date.now() + ttl * 60_000),
    }, { code, expiresInMinutes: ttl, template: "OTP", purpose });
    if (!challenge) return false;
    if (challenge.emailJobId) await dispatchAccountEmail(challenge.emailJobId);
    else await emailService.sendAuthOtpEmail(user.email, user.firstName, code, ttl, challengeId, purpose);
    return true;
}

async function verifyCode(challengeId: string, code: string, req: Request, purpose: AccountCodePurpose, userId?: string) {
    await enforceAuthOtpVerificationRateLimit(requestIp(req), challengeId);
    const challenge = await authRepository.findAuthOtpChallenge(challengeId);
    if (!challenge || challenge.kind !== accountCodeKind(purpose) || challenge.consumedAt
        || challenge.expiresAt <= new Date() || challenge.user.status !== "ACTIVE"
        || (userId && challenge.userId !== userId)) throw invalidCode();

    const [storedPurpose, digest, attemptCount] = challenge.tokenHash.split(".");
    const attempts = Number(attemptCount);
    if (storedPurpose !== purpose || !digest || !/^[a-f0-9]{64}$/.test(digest)
        || !Number.isInteger(attempts) || attempts < 0 || attempts >= limit) throw invalidCode();

    const recorded = storedPurpose + "." + digest + "." + (attempts + 1);
    if (!await authRepository.rotateSecurityToken(challenge.id, challenge.tokenHash, recorded)) throw invalidCode();
    const expected = accountCodeDigest(purpose, challengeId, code);
    if (!timingSafeEqual(Buffer.from(expected), Buffer.from(storedPurpose + "." + digest))) throw invalidCode();
    return { challenge, recorded };
}

export const accountRecoveryService = {
    async requestPasswordChangeCode(userId: string, currentPassword: string, req: Request) {
        await enforceAccountCodeRequestLimit(requestIp(req), userId, "change");
        await authService.requireCurrentPassword(userId, currentPassword);
        emailService.ensureAvailable();
        const user = await authRepository.findUserById(userId);
        if (!user || user.status !== "ACTIVE") throw new AppError("This account is not active", 403, "FORBIDDEN");
        const challengeId = randomUUID();
        if (!await issueCode(user, challengeId, "change")) {
            throw new AppError("Too many attempts. Please try again later.", 429, "TOO_MANY_REQUESTS");
        }
        return challengeId;
    },

    async verifyPasswordChangeCode(userId: string, challengeId: string, code: string, req: Request) {
        const { challenge, recorded } = await verifyCode(challengeId, code, req, "change", userId);
        return { id: challenge.id, hash: recorded };
    },
    async requestPasswordCode(email: string, req: Request) {
        await enforceAccountCodeRequestLimit(requestIp(req), email, "reset");
        emailService.ensureAvailable();
        const challengeId = randomUUID();
        const user = await authRepository.findUserByEmail(email);
        if (user?.status === "ACTIVE" && (await authRepository.findLocalIdentity(user.id))?.password_hash) {
            await issueCode(user, challengeId, "reset");
        }
        return challengeId;
    },

    async verifyPasswordCode(challengeId: string, code: string, req: Request) {
        const { challenge, recorded } = await verifyCode(challengeId, code, req, "reset");
        const token = randomBytes(32).toString("base64url");
        const hash = createHash("sha256").update(token).digest("hex");
        const expiresAt = new Date(Date.now() + Math.min(10, env.PASSWORD_RESET_TOKEN_TTL_MINUTES) * 60_000);
        if (!await authRepository.rotateSecurityToken(challenge.id, recorded, hash, expiresAt)) throw invalidCode();
        return token;
    },

    async requestEmailCode(userId: string, req: Request) {
        await enforceAccountCodeRequestLimit(requestIp(req), userId, "verify");
        emailService.ensureAvailable();
        const challengeId = randomUUID();
        const user = await authRepository.findUserById(userId);
        if (user?.status === "ACTIVE" && !user.emailVerifiedAt) await issueCode(user, challengeId, "verify");
        return challengeId;
    },

    async verifyEmailCode(userId: string, challengeId: string, code: string, req: Request) {
        const { challenge, recorded } = await verifyCode(challengeId, code, req, "verify", userId);
        const result = await authRepository.completeEmailVerification(challenge.id, userId, recorded);
        if (!result.verified) throw invalidCode();
        if (result.emailJobId) await dispatchAccountEmail(result.emailJobId);
        else await emailService.sendWelcomeEmail(challenge.user.email, challenge.user.firstName);
        return true;
    },
};
