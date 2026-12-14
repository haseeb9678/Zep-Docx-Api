import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import type { Request, Response } from "express";

import { env } from "../../config/env.js";
import { AppError } from "../../common/errors/app.error.js";
import { hashPassword, verifyPassword, needsPasswordRehash } from "../../common/security/password.js";
import { generateAccessToken, generateRefreshToken, hashRefreshToken, getRefreshTokenExpiry } from "../../common/security/token.js";
import { clearRefreshCookie, setRefreshCookie, getCookie } from "../../common/security/cookie.js";
import {
    enforceAccountCodeRequestLimit,
    enforceAuthOtpResendRateLimit,
    enforceAuthOtpVerificationRateLimit,
    enforceLoginRateLimit,
} from "../../common/rate-limit/auth.rate-limit.js";
import { emailService } from "../../infrastructure/email/email.service.js";
import { authRepository } from "./auth.repository.js";
import type { AuthChallengePayload, AuthPayload, AuthRegistrationResult, AuthUser, AuthSessionInfo, AuthIdentityInfo, LoginInput, PasswordSignInResult } from "./auth.types.js";
import { dispatchAccountEmail, queueAccountEmails } from "./account-email.js";
import { hashAuthOtp, isValidAuthOtp } from "./auth-otp.js";
import { recordAuthenticationFailure } from "../activity/audit-events.js";
import type { AuthProvider, UserRole } from "../../generated/prisma/enums.js";

const toAuthUser = (user: {
    id: string; firstName: string; lastName: string | null;
    email: string; avatarUrl: string | null; role: "USER" | "ADMIN" | "SUPER_ADMIN";
    status: "ACTIVE" | "SUSPENDED" | "DEACTIVATED";
    emailVerifiedAt: Date | null;
}): AuthUser => ({
    id: user.id,
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    avatarUrl: user.avatarUrl,
    role: user.role,
    status: user.status,
    emailVerified: user.emailVerifiedAt !== null,
});

const absoluteSessionExpiry = (): Date =>
    new Date(Date.now() + env.SESSION_ABSOLUTE_LIFETIME_DAYS * 24 * 60 * 60 * 1000);

const securityToken = (): string => randomBytes(32).toString("base64url");
const hashSecurityToken = (token: string): string =>
    createHash("sha256").update(token).digest("hex");

const generateAuthOtp = (): string => randomInt(0, 1_000_000).toString().padStart(6, "0");

export const requestIp = (req: Request): string => {
    const ip = req.ip || req.socket.remoteAddress;
    if (!ip) {
        throw new AppError("Unable to determine client IP for authentication", 503, "SERVICE_UNAVAILABLE");
    }
    return ip;
};

const deliverAuthOtp = async (
    challengeId: string,
    user: { email: string; firstName: string },
    code: string,
    expiresInMinutes: number,
    emailJobId: string | null
): Promise<AuthPayload["emailDeliveryStatus"]> => {
    if (emailJobId) {
        await dispatchAccountEmail(emailJobId);
        return "QUEUED";
    }
    return (await emailService.sendAuthOtpEmail(
        user.email,
        user.firstName,
        code,
        expiresInMinutes,
        challengeId
    )).status;
};

const clientInfo = (req: Request) => ({
    ipAddress: req.ip,
    userAgent: req.get("user-agent")?.slice(0, 500),
});

const isNewDevice = async (userId: string, req: Request): Promise<boolean> => {
    const info = clientInfo(req);
    if (!info.ipAddress || !info.userAgent) return false;
    return !await authRepository.hasKnownDevice(
        userId,
        info.ipAddress,
        info.userAgent
    );
};

const notifyNewLogin = async (
    user: { id: string; email: string; firstName: string },
    req: Request
): Promise<"ACCEPTED" | "FAILED" | "NOT_SENT"> => {
    const info = clientInfo(req);
    if (!info.ipAddress || !info.userAgent) return "NOT_SENT";
    const result = await emailService.sendNewLoginEmail(user.email, {
        firstName: user.firstName,
        loggedInAt: new Date(),
        ipAddress: info.ipAddress,
        userAgent: info.userAgent,
    });
    return result.status;
};

const combineEmailStatuses = (
    statuses: AuthPayload["emailDeliveryStatus"][]
): AuthPayload["emailDeliveryStatus"] => {
    if (statuses.includes("ACCEPTED")) return "ACCEPTED";
    if (statuses.includes("QUEUED")) return "QUEUED";
    if (statuses.includes("FAILED")) return "FAILED";
    return "NOT_SENT";
};

const validatePasswordLogin = async (input: LoginInput, req: Request) => {
    const clientIp = requestIp(req);
    await enforceLoginRateLimit(clientIp, input.email);
    const user = await authRepository.findUserByEmail(input.email);
    const recordFailure = () => recordAuthenticationFailure("AUTH_LOGIN_FAILED", {
        userId: user?.id, role: user?.role, provider: "LOCAL", userAgent: req.get("user-agent"),
        requestId: typeof req.id === "string" ? req.id : undefined,
    });
    if (!user) {
        await recordFailure();
        throw new AppError("Invalid email or password", 401, "UNAUTHENTICATED");
    }
    const identity = await authRepository.findLocalIdentity(user.id);
    if (!identity?.password_hash) {
        await recordFailure();
        throw new AppError("Invalid email or password", 401, "UNAUTHENTICATED");
    }
    const valid = await verifyPassword(input.password, identity.password_hash);
    if (!valid) {
        await recordFailure();
        throw new AppError("Invalid email or password", 401, "UNAUTHENTICATED");
    }
    if (user.status !== "ACTIVE") {
        await recordFailure();
        throw new AppError("This account is not active", 403, "FORBIDDEN");
    }
    if (needsPasswordRehash(identity.password_hash)) {
        await authRepository.updatePasswordHash(user.id, await hashPassword(input.password));
    }
    return user;
};

const createLoginChallenge = async (user: { id: string; email: string; firstName: string }): Promise<AuthChallengePayload> => {
    emailService.ensureAvailable();
    const challengeId = randomUUID();
    const code = generateAuthOtp();
    const expiresInMinutes = env.AUTH_OTP_TTL_MINUTES;
    const challenge = await authRepository.createSecurityToken({
        id: challengeId,
        userId: user.id,
        kind: "EMAIL_VERIFICATION",
        tokenHash: hashAuthOtp(challengeId, code),
        expiresAt: new Date(Date.now() + expiresInMinutes * 60_000),
    }, { code, template: "OTP", expiresInMinutes });
    return {
        challengeId: challenge.id,
        emailDeliveryStatus: await deliverAuthOtp(
            challenge.id,
            user,
            code,
            expiresInMinutes,
            challenge.emailJobId
        ),
    };
};

export const authService = {
    async authenticateOAuth(input: {
        provider: "GOOGLE" | "GITHUB";
        providerSubject: string;
        email: string;
        firstName: string;
        lastName?: string;
        avatarUrl?: string;
        emailVerified: boolean;
    }, req: Request, res: Response): Promise<AuthPayload> {
        if (!input.emailVerified) {
            throw new AppError("Sign in with an identity provider that has verified your email address.", 403, "FORBIDDEN");
        }
        const identity = await authRepository.findProviderIdentity(input.provider, input.providerSubject);
        let user = identity?.user;
        let isNewAccount = false;
        let newlyVerified = false;
        let welcomeJobId: string | null = null;

        if (!user) {
            const existing = await authRepository.findUserByEmail(input.email);
            if (existing) {
                throw new AppError(
                    "This email belongs to an existing account. Sign in and link this provider securely.",
                    409,
                    "CONFLICT"
                );
            }
            const created = await authRepository.createOAuthUser({
                email: input.email,
                firstName: input.firstName,
                lastName: input.lastName,
                avatarUrl: input.avatarUrl,
                provider: input.provider,
                providerSubject: input.providerSubject,
                emailVerified: input.emailVerified,
            });
            user = created;
            welcomeJobId = created.emailJobId;
            isNewAccount = true;
        }
        if (user.status !== "ACTIVE") {
            throw new AppError("This account is not active", 403, "FORBIDDEN");
        }
        if (!user.emailVerifiedAt) {
            const verified = await authRepository.markOAuthEmailVerified(user.id);
            user = { ...user, emailVerifiedAt: verified.verifiedAt };
            welcomeJobId = verified.emailJobId;
            newlyVerified = true;
        }
        const newDevice = await isNewDevice(user.id, req);
        await authRepository.updateLastLogin(user.id);
        const issued = await this.issueSession(user, req, res, newDevice, input.provider);
        const emailStatuses: AuthPayload["emailDeliveryStatus"][] = [];
        if (isNewAccount || newlyVerified) {
            await dispatchAccountEmail(welcomeJobId);
            emailStatuses.push(welcomeJobId ? "QUEUED" : (await emailService.sendWelcomeEmail(user.email, user.firstName)).status);
        }
        if (newDevice) emailStatuses.push(issued.emailJobId ? "QUEUED" : await notifyNewLogin(user, req));
        return {
            accessToken: issued.accessToken,
            user: toAuthUser(user),
            emailDeliveryStatus: combineEmailStatuses(emailStatuses),
        };
    },

    async register(input: {
        email: string;
        password: string;
        firstName: string;
        lastName?: string;
    }): Promise<AuthRegistrationResult> {
        const existing = await authRepository.findUserByEmail(input.email);
        if (existing) {
            throw new AppError("A user with this email already exists", 409, "CONFLICT");
        }

        if (!env.AUTH_SIGNUP_OTP_ENABLED) {
            const passwordHash = await hashPassword(input.password);
            const user = await authRepository.createLocalUser({
                email: input.email,
                firstName: input.firstName,
                lastName: input.lastName,
                passwordHash,
            });
            return {
                challengeId: null,
                emailDeliveryStatus: "NOT_SENT",
                emailVerified: user.emailVerifiedAt !== null,
                session: null,
            };
        }

        emailService.ensureAvailable();
        const passwordHash = await hashPassword(input.password);
        const challengeId = randomUUID();
        const code = generateAuthOtp();
        const expiresInMinutes = env.AUTH_OTP_TTL_MINUTES;
        const user = await authRepository.createLocalUser({
            email: input.email,
            firstName: input.firstName,
            lastName: input.lastName,
            passwordHash,
            verification: {
                id: challengeId,
                kind: "EMAIL_VERIFICATION",
                code,
                expiresInMinutes,
                tokenHash: hashAuthOtp(challengeId, code),
                expiresAt: new Date(Date.now() + expiresInMinutes * 60_000),
            },
        });
        if (!user.verificationChallengeId) {
            throw new AppError("Could not create an email verification challenge", 500, "INTERNAL_SERVER_ERROR");
        }
        return {
            challengeId: user.verificationChallengeId,
            emailDeliveryStatus: await deliverAuthOtp(
                user.verificationChallengeId,
                user,
                code,
                expiresInMinutes,
                user.emailJobId
            ),
            emailVerified: user.emailVerifiedAt !== null,
            session: null,
        };
    },

    async issueSession(user: { id: string; role?: UserRole }, req: Request, res: Response, newDevice = false, loginProvider?: AuthProvider) {
        const refreshToken = generateRefreshToken();
        const refreshTokenHash = hashRefreshToken(refreshToken);
        const expiresAt = getRefreshTokenExpiry();
        const info = clientInfo(req);
        const session = await authRepository.createSession({
            userId: user.id,
            refreshTokenHash,
            expiresAt,
            absoluteExpiresAt: absoluteSessionExpiry(),
            ...info,
            loginProvider,
            actorRole: user.role,
            requestId: typeof req.id === "string" ? req.id : undefined,
            ...(newDevice && queueAccountEmails() && info.ipAddress && info.userAgent && {
                email: { kind: "LOGIN", at: new Date().toISOString(), ipAddress: info.ipAddress, userAgent: info.userAgent },
            }),
        });
        const accessToken = await generateAccessToken({
            userId: user.id,
            sessionId: session.id,
        });
        setRefreshCookie(res, refreshToken, expiresAt);
        await dispatchAccountEmail(session.emailJobId);
        return { accessToken, sessionId: session.id, emailJobId: session.emailJobId };
    },

    async login(input: LoginInput, req: Request): Promise<AuthChallengePayload> {
        return createLoginChallenge(await validatePasswordLogin(input, req));
    },

    async signIn(input: LoginInput, req: Request, res: Response): Promise<PasswordSignInResult> {
        const user = await validatePasswordLogin(input, req);
        const newDevice = await isNewDevice(user.id, req);
        await authRepository.updateLastLogin(user.id);
        const issued = await this.issueSession(user, req, res, newDevice, "LOCAL");
        const emailDeliveryStatus = !newDevice ? "NOT_SENT"
            : issued.emailJobId ? "QUEUED" : await notifyNewLogin(user, req);
        return {
            session: { accessToken: issued.accessToken, user: toAuthUser(user), emailDeliveryStatus },
            challenge: null,
            emailVerified: user.emailVerifiedAt !== null,
        };
    },


    async verifyAuthOtp(challengeId: string, code: string, req: Request, res: Response): Promise<AuthPayload> {
        await enforceAuthOtpVerificationRateLimit(requestIp(req), challengeId);
        const challenge = await authRepository.findAuthOtpChallenge(challengeId);
        if (
            !challenge ||
            challenge.kind !== "EMAIL_VERIFICATION" ||
            challenge.consumedAt ||
            challenge.expiresAt <= new Date()
        ) {
            throw new AppError("Invalid or expired verification code", 400, "BAD_USER_INPUT");
        }
        if (challenge.user.status !== "ACTIVE") {
            throw new AppError("This account is not active", 403, "FORBIDDEN");
        }
        const [digest, counter = "0"] = challenge.tokenHash.split(".");
        const attempts = Number(counter);
        if (!digest || !/^[a-f0-9]{64}$/.test(digest) || !Number.isInteger(attempts) || attempts < 0 || attempts >= 5) {
            throw new AppError("Invalid or expired verification code", 400, "BAD_USER_INPUT");
        }
        const recordedHash = digest + "." + (attempts + 1);
        if (!await authRepository.rotateSecurityToken(challengeId, challenge.tokenHash, recordedHash)
            || !isValidAuthOtp(challengeId, code, digest)) {
            await recordAuthenticationFailure("AUTH_LOGIN_FAILED", {
                userId: challenge.user.id, role: challenge.user.role, provider: "LOCAL", userAgent: req.get("user-agent"),
                requestId: typeof req.id === "string" ? req.id : undefined,
            });
            throw new AppError("Invalid or expired verification code", 400, "BAD_USER_INPUT");
        }

        const newDevice = await isNewDevice(challenge.user.id, req);
        const refreshToken = generateRefreshToken();
        const expiresAt = getRefreshTokenExpiry();
        const info = clientInfo(req);
        const completed = await authRepository.completeAuthOtpAndCreateSession({
            challengeId,
            userId: challenge.user.id,
            tokenHash: recordedHash,
            refreshTokenHash: hashRefreshToken(refreshToken),
            expiresAt,
            absoluteExpiresAt: absoluteSessionExpiry(),
            ...info,
            requestId: typeof req.id === "string" ? req.id : undefined,
            ...(newDevice && queueAccountEmails() && info.ipAddress && info.userAgent && {
                email: {
                    kind: "LOGIN",
                    at: new Date().toISOString(),
                    ipAddress: info.ipAddress,
                    userAgent: info.userAgent,
                },
            }),
        });
        if (!completed) {
            throw new AppError("Invalid or expired verification code", 400, "BAD_USER_INPUT");
        }

        const accessToken = await generateAccessToken({
            userId: completed.user.id,
            sessionId: completed.sessionId,
        });
        setRefreshCookie(res, refreshToken, expiresAt);
        await Promise.all([
            dispatchAccountEmail(completed.welcomeEmailJobId),
            dispatchAccountEmail(completed.loginEmailJobId),
        ]);
        const statuses: AuthPayload["emailDeliveryStatus"][] = [];
        if (completed.welcomeEmailJobId) statuses.push("QUEUED");
        else if (completed.newlyVerified) {
            statuses.push((await emailService.sendWelcomeEmail(
                completed.user.email,
                completed.user.firstName
            )).status);
        }
        if (completed.loginEmailJobId) statuses.push("QUEUED");
        else if (newDevice) statuses.push(await notifyNewLogin(completed.user, req));

        return {
            accessToken,
            user: toAuthUser(completed.user),
            emailDeliveryStatus: combineEmailStatuses(statuses),
        };
    },

    async resendAuthOtp(challengeId: string, req: Request): Promise<AuthChallengePayload> {
        await enforceAuthOtpResendRateLimit(requestIp(req), challengeId);
        const challenge = await authRepository.findAuthOtpChallenge(challengeId);
        if (
            !challenge ||
            challenge.kind !== "EMAIL_VERIFICATION" ||
            !/^[a-f0-9]{64}(\.[1-5])?$/i.test(challenge.tokenHash) ||
            challenge.consumedAt
        ) {
            throw new AppError("This verification challenge is no longer available", 400, "BAD_USER_INPUT");
        }
        if (challenge.user.status !== "ACTIVE") {
            throw new AppError("This account is not active", 403, "FORBIDDEN");
        }
        emailService.ensureAvailable();
        await enforceAccountCodeRequestLimit(requestIp(req), challenge.user.email, "verify");
        const code = generateAuthOtp();
        const expiresInMinutes = env.AUTH_OTP_TTL_MINUTES;
        const replacement = await authRepository.replaceAuthOtp({
            challengeId,
            tokenHash: hashAuthOtp(challengeId, code),
            code,
            expiresAt: new Date(Date.now() + expiresInMinutes * 60_000),
            expiresInMinutes,
        });
        if (!replacement) {
            throw new AppError("This verification challenge is no longer available", 400, "BAD_USER_INPUT");
        }
        return {
            challengeId,
            emailDeliveryStatus: await deliverAuthOtp(
                challengeId,
                challenge.user,
                code,
                expiresInMinutes,
                replacement.emailJobId
            ),
        };
    },

    async refresh(req: Request, res: Response): Promise<AuthPayload> {
        const refreshToken = getCookie(req, env.COOKIE_NAME);
        if (!refreshToken) {
            throw new AppError("Refresh session not found", 401, "UNAUTHENTICATED");
        }
        const oldHash = hashRefreshToken(refreshToken);
        const newRefreshToken = generateRefreshToken();
        const newHash = hashRefreshToken(newRefreshToken);
        const expiresAt = getRefreshTokenExpiry();
        const result = await authRepository.rotateRefreshToken({
            oldTokenHash: oldHash,
            newTokenHash: newHash,
            expiresAt,
        });
        if (result.replayed) {
            clearRefreshCookie(res);
            throw new AppError("Refresh token reuse detected", 401, "UNAUTHENTICATED");
        }
        if (result.invalid || !result.user) {
            clearRefreshCookie(res);
            throw new AppError("Invalid or expired refresh session", 401, "UNAUTHENTICATED");
        }
        if (result.user.status !== "ACTIVE") {
            throw new AppError("This account is not active", 403, "FORBIDDEN");
        }
        setRefreshCookie(res, newRefreshToken, expiresAt);
        const accessToken = await generateAccessToken({
            userId: result.user.id,
            sessionId: result.sessionId!,
        });
        return {
            accessToken,
            user: toAuthUser(result.user),
            emailDeliveryStatus: "NOT_SENT",
        };
    },

    async logout(userId: string, sessionId: string, res: Response) {
        await authRepository.revokeSession(sessionId, userId, "AUTH_LOGOUT");
        clearRefreshCookie(res);
    },

    async logoutAll(userId: string, res: Response) {
        await authRepository.revokeAllSessions(userId);
        clearRefreshCookie(res);
    },

    async mySessions(userId: string, currentSessionId: string): Promise<AuthSessionInfo[]> {
        const sessions = await authRepository.listSessions(userId);
        return sessions.map((session) => ({
            id: session.id,
            ipAddress: session.ip_address,
            userAgent: session.user_agent,
            createdAt: session.created_at,
            expiresAt: session.expires_at,
        }));
    },

    async myAuthIdentities(userId: string): Promise<AuthIdentityInfo[]> {
        const identities = await authRepository.listIdentities(userId);
        return identities.map((identity) => ({
            id: identity.id,
            provider: identity.provider,
            createdAt: identity.created_at,
        }));
    },

    async revokeSession(userId: string, sessionId: string) {
        const count = await authRepository.revokeSession(sessionId, userId);
        if (count === 0) throw new AppError("Session not found", 404, "NOT_FOUND");
    },

    async verifyEmail(token: string) {
        const record = await authRepository.findSecurityToken(
            hashSecurityToken(token),
            "EMAIL_VERIFICATION"
        );
        if (!record) throw new AppError("Invalid or expired verification token", 400, "BAD_USER_INPUT");
        const { verified, emailJobId } = await authRepository.completeEmailVerification(
            record.id,
            record.userId
        );
        if (emailJobId) await dispatchAccountEmail(emailJobId);
        else if (verified) {
            await emailService.sendWelcomeEmail(record.user.email, record.user.firstName);
        }
    },

    async resendVerificationEmail(userId: string) {
        emailService.ensureAvailable();
        const user = await authRepository.findUserById(userId);
        if (user && !user.emailVerifiedAt) {
            const token = securityToken();
            const expiresInMinutes = env.EMAIL_VERIFICATION_TOKEN_TTL_MINUTES;
            const { emailJobId } = await authRepository.createSecurityToken({
                userId,
                kind: "EMAIL_VERIFICATION",
                tokenHash: hashSecurityToken(token),
                expiresAt: new Date(Date.now() + expiresInMinutes * 60_000),
            }, { token, expiresInMinutes });
            if (emailJobId) {
                await dispatchAccountEmail(emailJobId);
                return "If verification is required, a verification email has been requested.";
            }
            const result = await emailService.sendVerificationEmail(
                user.email,
                user.firstName,
                token,
                env.EMAIL_VERIFICATION_TOKEN_TTL_MINUTES
            );
            if (result.status !== "ACCEPTED") {
                throw new AppError(
                    "Verification email could not be accepted by the delivery provider",
                    503,
                    "SERVICE_UNAVAILABLE"
                );
            }
        }
        return "If verification is required, a verification email has been requested.";
    },

    async forgotPassword(email: string) {
        emailService.ensureAvailable();
        const user = await authRepository.findUserByEmail(email);
        if (user) {
            const token = securityToken();
            const expiresInMinutes = env.PASSWORD_RESET_TOKEN_TTL_MINUTES;
            const { emailJobId } = await authRepository.createSecurityToken({
                userId: user.id,
                kind: "PASSWORD_RESET",
                tokenHash: hashSecurityToken(token),
                expiresAt: new Date(Date.now() + expiresInMinutes * 60_000),
            }, { token, expiresInMinutes });
            if (emailJobId) await dispatchAccountEmail(emailJobId);
            else await emailService.sendPasswordResetEmail(
                user.email,
                user.firstName,
                token,
                env.PASSWORD_RESET_TOKEN_TTL_MINUTES
            );
        }
        return "If an account exists for that email, password reset instructions have been requested.";
    },

    async resetPassword(token: string, newPassword: string) {
        const record = await authRepository.findSecurityToken(
            hashSecurityToken(token),
            "PASSWORD_RESET"
        );
        if (!record) throw new AppError("Invalid or expired password reset token", 400, "BAD_USER_INPUT");
        const passwordHash = await hashPassword(newPassword);
        const result = await authRepository.changePasswordAndRevoke(record.userId, passwordHash, record.id);
        if (!result) throw new AppError("Invalid or expired password reset token", 400, "BAD_USER_INPUT");
        if (result.emailJobId) await dispatchAccountEmail(result.emailJobId);
        else await emailService.sendPasswordChangedEmail(
            record.user.email,
            record.user.firstName
        );
    },

    async requireCurrentPassword(userId: string, currentPassword: string) {
        const identity = await authRepository.findLocalIdentity(userId);
        if (!identity?.password_hash || !await verifyPassword(currentPassword, identity.password_hash)) {
            throw new AppError("Current password is incorrect", 400, "BAD_USER_INPUT");
        }
    },

    async changePassword(userId: string, currentPassword: string, newPassword: string, res: Response, proof: { id: string; hash: string }) {
        await this.requireCurrentPassword(userId, currentPassword);
        const result = await authRepository.changePasswordAndRevoke(userId, await hashPassword(newPassword), proof.id, proof.hash, "AUTH_PASSWORD_CHANGED");
        if (!result) throw new AppError("Invalid or expired verification code", 400, "BAD_USER_INPUT");
        clearRefreshCookie(res);
        if (result.emailJobId) await dispatchAccountEmail(result.emailJobId);
        else {
            const user = await authRepository.findUserById(userId);
            if (user) await emailService.sendPasswordChangedEmail(user.email, user.firstName);
        }
    },

    async unlinkIdentity(userId: string, provider: "GOOGLE" | "GITHUB" | "MICROSOFT" | "COGNITO") {
        const count = await authRepository.unlinkIdentity(userId, provider);
        if (count === 0) {
            throw new AppError("Identity cannot be unlinked", 400, "BAD_USER_INPUT");
        }
    },
};
