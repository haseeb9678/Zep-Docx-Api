import { createHash, randomBytes } from "node:crypto";
import type { Request, Response } from "express";

import { env } from "../../config/env.js";
import { AppError } from "../../common/errors/app.error.js";
import { hashPassword, verifyPassword, needsPasswordRehash } from "../../common/security/password.js";
import { generateAccessToken, generateRefreshToken, hashRefreshToken, getRefreshTokenExpiry } from "../../common/security/token.js";
import { clearRefreshCookie, setRefreshCookie, getCookie } from "../../common/security/cookie.js";
import { authRepository } from "./auth.repository.js";
import { emailService } from "./email.service.js";
import type { AuthPayload, AuthUser, AuthSessionInfo, AuthIdentityInfo } from "./auth.types.js";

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

const clientInfo = (req: Request) => ({
    ipAddress: req.ip,
    userAgent: req.get("user-agent")?.slice(0, 500),
});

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
        let identity = await authRepository.findProviderIdentity(input.provider, input.providerSubject);
        let user = identity?.user;

        if (!user) {
            const existing = await authRepository.findUserByEmail(input.email);
            if (existing) {
                throw new AppError(
                    "This email belongs to an existing account. Sign in and link this provider securely.",
                    409,
                    "CONFLICT"
                );
            }
            user = await authRepository.createOAuthUser({
                email: input.email,
                firstName: input.firstName,
                lastName: input.lastName,
                avatarUrl: input.avatarUrl,
                provider: input.provider,
                providerSubject: input.providerSubject,
                emailVerified: input.emailVerified,
            });
        }
        if (user.status !== "ACTIVE") {
            throw new AppError("This account is not active", 403, "FORBIDDEN");
        }
        await authRepository.updateLastLogin(user.id);
        const issued = await this.issueSession(user, req, res);
        return { accessToken: issued.accessToken, user: toAuthUser(user) };
    },

    async register(input: {
        email: string;
        password: string;
        firstName: string;
        lastName?: string;
    }, req: Request, res: Response): Promise<AuthPayload> {
        emailService.ensureAvailable();
        const existing = await authRepository.findUserByEmail(input.email);
        if (existing) {
            throw new AppError("A user with this email already exists", 409, "CONFLICT");
        }
        const passwordHash = await hashPassword(input.password);
        const user = await authRepository.createLocalUser({
            email: input.email,
            firstName: input.firstName,
            lastName: input.lastName,
            passwordHash,
        });
        const issued = await this.issueSession(user, req, res);

        const token = securityToken();
        await authRepository.createSecurityToken({
            userId: user.id,
            kind: "EMAIL_VERIFICATION",
            tokenHash: hashSecurityToken(token),
            expiresAt: new Date(Date.now() + env.EMAIL_VERIFICATION_TOKEN_TTL_MINUTES * 60_000),
        });
        await emailService.sendVerificationEmail(user.email, token);

        return {
            accessToken: issued.accessToken,
            user: toAuthUser(user),
        };
    },

    async issueSession(user: { id: string }, req: Request, res: Response) {
        const refreshToken = generateRefreshToken();
        const refreshTokenHash = hashRefreshToken(refreshToken);
        const expiresAt = getRefreshTokenExpiry();
        const session = await authRepository.createSession({
            userId: user.id,
            refreshTokenHash,
            expiresAt,
            absoluteExpiresAt: absoluteSessionExpiry(),
            ...clientInfo(req),
        });
        const accessToken = await generateAccessToken({
            userId: user.id,
            sessionId: session.id,
        });
        setRefreshCookie(res, refreshToken, expiresAt);
        return { accessToken, sessionId: session.id };
    },

    async login(input: { email: string; password: string }, req: Request, res: Response): Promise<AuthPayload> {
        const user = await authRepository.findUserByEmail(input.email);
        if (!user) {
            throw new AppError("Invalid email or password", 401, "UNAUTHENTICATED");
        }
        const identity = await authRepository.findLocalIdentity(user.id);
        if (!identity?.password_hash) {
            throw new AppError("Invalid email or password", 401, "UNAUTHENTICATED");
        }
        const valid = await verifyPassword(input.password, identity.password_hash);
        if (!valid) {
            throw new AppError("Invalid email or password", 401, "UNAUTHENTICATED");
        }
        if (user.status !== "ACTIVE") {
            throw new AppError("This account is not active", 403, "FORBIDDEN");
        }
        if (needsPasswordRehash(identity.password_hash)) {
            await authRepository.updatePasswordHash(user.id, await hashPassword(input.password));
        }
        await authRepository.updateLastLogin(user.id);
        const issued = await this.issueSession(user, req, res);
        return { accessToken: issued.accessToken, user: toAuthUser(user) };
    },

    async refresh(req: Request, res: Response): Promise<{ accessToken: string; user: AuthUser }> {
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
        return { accessToken, user: toAuthUser(result.user) };
    },

    async logout(userId: string, sessionId: string, res: Response) {
        await authRepository.revokeSession(sessionId, userId);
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
        await authRepository.verifyEmail(record.userId);
        await authRepository.consumeSecurityToken(record.id);
    },

    async resendVerificationEmail(userId: string) {
        emailService.ensureAvailable();
        const user = await authRepository.findUserById(userId);
        if (user && !user.emailVerifiedAt) {
            const token = securityToken();
            await authRepository.createSecurityToken({
                userId,
                kind: "EMAIL_VERIFICATION",
                tokenHash: hashSecurityToken(token),
                expiresAt: new Date(Date.now() + env.EMAIL_VERIFICATION_TOKEN_TTL_MINUTES * 60_000),
            });
            await emailService.sendVerificationEmail(user.email, token);
        }
        return "If verification is required, a verification email has been sent.";
    },

    async forgotPassword(email: string) {
        emailService.ensureAvailable();
        const user = await authRepository.findUserByEmail(email);
        if (user) {
            const token = securityToken();
            await authRepository.createSecurityToken({
                userId: user.id,
                kind: "PASSWORD_RESET",
                tokenHash: hashSecurityToken(token),
                expiresAt: new Date(Date.now() + env.PASSWORD_RESET_TOKEN_TTL_MINUTES * 60_000),
            });
            await emailService.sendPasswordResetEmail(email, token);
        }
        return "If an account exists for that email, password reset instructions have been sent.";
    },

    async resetPassword(token: string, newPassword: string) {
        const record = await authRepository.findSecurityToken(
            hashSecurityToken(token),
            "PASSWORD_RESET"
        );
        if (!record) throw new AppError("Invalid or expired password reset token", 400, "BAD_USER_INPUT");
        const passwordHash = await hashPassword(newPassword);
        await authRepository.updatePasswordHash(record.userId, passwordHash);
        await authRepository.consumeSecurityToken(record.id);
        await authRepository.invalidateSecurityTokens(record.userId, "PASSWORD_RESET");
        await authRepository.revokeAllSessions(record.userId);
    },

    async changePassword(userId: string, currentPassword: string, newPassword: string, res: Response) {
        const identity = await authRepository.findLocalIdentity(userId);
        if (!identity?.password_hash || !await verifyPassword(currentPassword, identity.password_hash)) {
            throw new AppError("Current password is incorrect", 400, "BAD_USER_INPUT");
        }
        await authRepository.updatePasswordHash(userId, await hashPassword(newPassword));
        await authRepository.revokeAllSessions(userId);
        clearRefreshCookie(res);
    },

    async unlinkIdentity(userId: string, provider: "GOOGLE" | "GITHUB" | "MICROSOFT" | "COGNITO") {
        const count = await authRepository.unlinkIdentity(userId, provider);
        if (count === 0) {
            throw new AppError("Identity cannot be unlinked", 400, "BAD_USER_INPUT");
        }
    },
};
