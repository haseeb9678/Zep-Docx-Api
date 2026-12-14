import { prisma } from "../../infrastructure/database/prisma.js";
import type { AuthProvider, AuthTokenKind, UserRole } from "../../generated/prisma/enums.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { stageAccountEmail, type AccountEmail } from "./account-email.js";
import type { AccountCodePurpose } from "./auth-otp.js";
import { recordAudit } from "../activity/audit-events.js";

type SecurityTokenInput = { id?: string; userId: string; kind: AuthTokenKind; tokenHash: string; expiresAt: Date };
type TokenEmail =
    | { token: string; expiresInMinutes: number; template?: "VERIFY" | "RESET" }
    | { code: string; expiresInMinutes: number; template: "OTP"; purpose?: AccountCodePurpose };
type SessionInput = {
    userId: string;
    refreshTokenHash: string;
    expiresAt: Date;
    absoluteExpiresAt: Date;
    ipAddress?: string;
    userAgent?: string;
    email?: AccountEmail;
    loginProvider?: AuthProvider;
    actorRole?: UserRole;
    requestId?: string;
};

const createSecurityToken = async (tx: Prisma.TransactionClient, input: SecurityTokenInput, mail?: TokenEmail) => {
    await tx.authSecurityToken.updateMany({
        where: { userId: input.userId, kind: input.kind, consumedAt: null },
        data: { consumedAt: new Date() },
    });
    const token = await tx.authSecurityToken.create({ data: input });
    const emailJobId = mail
        ? await stageAccountEmail(tx, input.userId, "code" in mail
            ? { kind: "OTP", code: mail.code, tokenId: token.id, expiresInMinutes: mail.expiresInMinutes, ...(mail.purpose && { purpose: mail.purpose }) }
            : {
                kind: mail.template ?? (input.kind === "EMAIL_VERIFICATION" ? "VERIFY" : "RESET"),
                token: mail.token,
                tokenId: token.id,
                expiresInMinutes: mail.expiresInMinutes,
            })
        : null;
    if (input.kind === "PASSWORD_RESET" && mail && (!("code" in mail) || mail.purpose === "reset")) {
        await recordAudit(tx, "AUTH_PASSWORD_RESET_REQUESTED", { userId: input.userId, provider: "LOCAL" });
    }
    return { ...token, emailJobId };
};

const createSessionInTransaction = async (tx: Prisma.TransactionClient, input: SessionInput) => {
    const session = await tx.authSession.create({
        data: {
            userId: input.userId,
            refresh_token_hash: input.refreshTokenHash,
            expires_at: input.expiresAt,
            absolute_expires_at: input.absoluteExpiresAt,
            ip_address: input.ipAddress,
            user_agent: input.userAgent,
        },
    });
    await tx.authRefreshToken.create({
        data: {
            sessionId: session.id,
            tokenHash: input.refreshTokenHash,
            expiresAt: input.absoluteExpiresAt,
        },
    });
    const audit = { userId: input.userId, role: input.actorRole, entityType: "AuthSession" as const,
        entityId: session.id, provider: input.loginProvider, userAgent: input.userAgent, requestId: input.requestId };
    await recordAudit(tx, "AUTH_SESSION_CREATED", audit);
    if (input.loginProvider) {
        await recordAudit(tx, input.loginProvider === "LOCAL" ? "AUTH_LOGIN_SUCCEEDED" : "AUTH_OAUTH_SUCCEEDED", audit);
    }
    const emailJobId = input.email ? await stageAccountEmail(tx, input.userId, input.email) : null;
    return { ...session, emailJobId };
};

const revokeAllSessions = async (tx: Prisma.TransactionClient, userId: string) => {
    const now = new Date();
    const sessions = await tx.authSession.findMany({ where: { userId, revoked_at: null }, select: { id: true } });
    await tx.authSession.updateMany({ where: { userId, revoked_at: null }, data: { revoked_at: now } });
    await tx.authRefreshToken.updateMany({
        where: { sessionId: { in: sessions.map(({ id }) => id) }, revokedAt: null }, data: { revokedAt: now },
    });
    if (sessions.length > 0) await recordAudit(tx, "AUTH_SESSIONS_REVOKED", { userId });
    return sessions.length;
};

export const authRepository = {
    findProviderIdentity(provider: AuthProvider, providerSubject: string) {
        return prisma.authIdentity.findUnique({
            where: {
                provider_provider_subject: {
                    provider,
                    provider_subject: providerSubject,
                },
            },
            include: {
                user: {
                    select: {
                        id: true, email: true, firstName: true, lastName: true,
                        avatarUrl: true, role: true, status: true, emailVerifiedAt: true,
                    },
                },
            },
        });
    },

    async createOAuthUser(input: {
        email: string;
        firstName: string;
        lastName?: string;
        avatarUrl?: string;
        provider: AuthProvider;
        providerSubject: string;
        emailVerified: boolean;
    }) {
        return prisma.$transaction(async (tx) => {
            const user = await tx.user.create({
                data: {
                    email: input.email,
                    firstName: input.firstName,
                    lastName: input.lastName ?? null,
                    avatarUrl: input.avatarUrl ?? null,
                    emailVerifiedAt: input.emailVerified ? new Date() : null,
                },
                select: {
                    id: true, email: true, firstName: true, lastName: true,
                    avatarUrl: true, role: true, status: true, emailVerifiedAt: true,
                },
            });
            const identity = await tx.authIdentity.create({
                data: {
                    userId: user.id,
                    provider: input.provider,
                    provider_subject: input.providerSubject,
                },
            });
            const audit = { userId: user.id, role: user.role, provider: input.provider };
            await recordAudit(tx, "AUTH_REGISTERED", audit);
            await recordAudit(tx, "AUTH_IDENTITY_LINKED", { ...audit, entityType: "AuthIdentity", entityId: identity.id });
            if (input.emailVerified) await recordAudit(tx, "AUTH_EMAIL_VERIFIED", audit);
            const emailJobId = input.emailVerified ? await stageAccountEmail(tx, user.id, { kind: "WELCOME" }) : null;
            return { ...user, emailJobId };
        });
    },

    async markOAuthEmailVerified(userId: string) {
        return prisma.$transaction(async (tx) => {
            const verifiedAt = new Date();
            const updated = await tx.user.updateMany({
                where: { id: userId, emailVerifiedAt: null },
                data: { emailVerifiedAt: verifiedAt },
            });
            const emailJobId = updated.count > 0
                ? await stageAccountEmail(tx, userId, { kind: "WELCOME" })
                : null;
            if (updated.count > 0) await recordAudit(tx, "AUTH_EMAIL_VERIFIED", { userId });
            return { verifiedAt, emailJobId };
        });
    },

    findUserById(id: string) {
        return prisma.user.findUnique({
            where: { id },
            select: {
                id: true, email: true, firstName: true, lastName: true,
                avatarUrl: true, role: true, status: true, emailVerifiedAt: true,
            },
        });
    },

    findUserByEmail(email: string) {
        return prisma.user.findUnique({
            where: { email },
            select: {
                id: true, email: true, firstName: true, lastName: true,
                avatarUrl: true, role: true, status: true, emailVerifiedAt: true,
            },
        });
    },

    findLocalIdentity(userId: string) {
        return prisma.authIdentity.findFirst({
            where: { userId, provider: "LOCAL" },
            select: { id: true, password_hash: true },
        });
    },

    async createLocalUser(input: {
        email: string;
        firstName: string;
        lastName?: string;
        passwordHash: string;
        emailVerified?: boolean;
        verification?: Omit<SecurityTokenInput, "userId" | "kind" | "tokenHash"> & {
            kind: "EMAIL_VERIFICATION";
            tokenHash: string;
            code: string;
            expiresInMinutes: number;
        };
    }) {
        return prisma.$transaction(async (tx) => {
            const user = await tx.user.create({
                data: {
                    email: input.email,
                    firstName: input.firstName,
                    lastName: input.lastName ?? null,
                    emailVerifiedAt: input.emailVerified ? new Date() : null,
                },
                select: {
                    id: true, email: true, firstName: true, lastName: true,
                    avatarUrl: true, role: true, status: true, emailVerifiedAt: true,
                },
            });
            const identity = await tx.authIdentity.create({
                data: {
                    userId: user.id,
                    provider: "LOCAL",
                    provider_subject: input.email,
                    password_hash: input.passwordHash,
                },
            });
            const audit = { userId: user.id, role: user.role, provider: "LOCAL" as const };
            await recordAudit(tx, "AUTH_REGISTERED", audit);
            await recordAudit(tx, "AUTH_IDENTITY_LINKED", { ...audit, entityType: "AuthIdentity", entityId: identity.id });
            let emailJobId: string | null = null;
            let verificationChallengeId: string | null = null;
            if (input.verification) {
                const { code, expiresInMinutes, ...record } = input.verification;
                const staged = await createSecurityToken(
                    tx,
                    { ...record, userId: user.id },
                    { code, template: "OTP", expiresInMinutes }
                );
                emailJobId = staged.emailJobId;
                verificationChallengeId = staged.id;
            } else if (input.emailVerified) {
                emailJobId = await stageAccountEmail(tx, user.id, { kind: "WELCOME" });
            }
            if (input.emailVerified) await recordAudit(tx, "AUTH_EMAIL_VERIFIED", audit);
            return { ...user, emailJobId, verificationChallengeId };
        });
    },

    async createSession(input: SessionInput) {
        return prisma.$transaction((tx) => createSessionInTransaction(tx, input));
    },

    async rotateRefreshToken(input: {
        oldTokenHash: string;
        newTokenHash: string;
        expiresAt: Date;
    }) {
        return prisma.$transaction(async (tx) => {
            const old = await tx.authRefreshToken.findUnique({
                where: { tokenHash: input.oldTokenHash },
                include: { session: { include: { user: true } } },
            });
            if (!old) {
                return { replayed: false, invalid: true as const, sessionId: null, user: null };
            }
            if (old.consumedAt || old.revokedAt) {
                if (old.sessionId) {
                    const updated = await tx.authSession.updateMany({
                        where: { id: old.sessionId, revoked_at: null },
                        data: { revoked_at: new Date() },
                    });
                    await tx.authRefreshToken.updateMany({
                        where: { sessionId: old.sessionId, revokedAt: null },
                        data: { revokedAt: new Date() },
                    });
                    if (updated.count > 0) await recordAudit(tx, "AUTH_REFRESH_REPLAY", {
                        userId: old.session.userId, role: old.session.user.role, entityType: "AuthSession", entityId: old.sessionId,
                    });
                }
                return { replayed: true, invalid: false as const, sessionId: old.sessionId, user: null };
            }
            if (old.session.revoked_at || old.session.absolute_expires_at <= new Date()) {
                return { replayed: false, invalid: true as const, sessionId: old.sessionId, user: null };
            }

            await tx.authRefreshToken.update({
                where: { id: old.id },
                data: { consumedAt: new Date(), replacedByHash: input.newTokenHash },
            });
            await tx.authRefreshToken.create({
                data: {
                    sessionId: old.sessionId,
                    tokenHash: input.newTokenHash,
                    expiresAt: input.expiresAt,
                },
            });
            await tx.authSession.update({
                where: { id: old.sessionId },
                data: {
                    refresh_token_hash: input.newTokenHash,
                    expires_at: input.expiresAt,
                },
            });
            return {
                replayed: false,
                invalid: false as const,
                sessionId: old.sessionId,
                user: old.session.user,
            };
        });
    },

    async revokeSession(sessionId: string, userId: string, eventType: "AUTH_LOGOUT" | "AUTH_SESSION_REVOKED" = "AUTH_SESSION_REVOKED") {
        return prisma.$transaction(async (tx) => {
            const result = await tx.authSession.updateMany({
                where: { id: sessionId, userId, revoked_at: null },
                data: { revoked_at: new Date() },
            });
            if (result.count > 0) {
                await tx.authRefreshToken.updateMany({
                    where: { sessionId, revokedAt: null },
                    data: { revokedAt: new Date() },
                });
                await recordAudit(tx, eventType, { userId, entityType: "AuthSession", entityId: sessionId });
            }
            return result.count;
        });
    },

    async revokeAllSessions(userId: string) {
        return prisma.$transaction((tx) => revokeAllSessions(tx, userId));
    },

    listSessions(userId: string) {
        return prisma.authSession.findMany({
            where: { userId, revoked_at: null, absolute_expires_at: { gt: new Date() } },
            orderBy: { created_at: "desc" },
            select: { id: true, ip_address: true, user_agent: true, created_at: true, expires_at: true },
        });
    },

    listIdentities(userId: string) {
        return prisma.authIdentity.findMany({
            where: { userId },
            orderBy: { created_at: "desc" },
            select: { id: true, provider: true, created_at: true },
        });
    },

    async unlinkIdentity(userId: string, provider: AuthProvider) {
        return prisma.$transaction(async (tx) => {
            const usable = await tx.authIdentity.count({ where: { userId } });
            if (usable <= 1) return 0;
            const { count } = await tx.authIdentity.deleteMany({ where: { userId, provider } });
            if (count > 0) await recordAudit(tx, "AUTH_IDENTITY_UNLINKED", { userId, provider });
            return count;
        });
    },

    updateLastLogin(userId: string) {
        return prisma.user.update({
            where: { id: userId },
            data: { lastLoginAt: new Date() },
        });
    },

    async hasKnownDevice(userId: string, ipAddress: string, userAgent: string) {
        const session = await prisma.authSession.findFirst({
            where: {
                userId,
                ip_address: ipAddress,
                user_agent: userAgent,
                revoked_at: null,
                expires_at: { gt: new Date() },
                absolute_expires_at: { gt: new Date() },
            },
            select: { id: true },
        });
        return session !== null;
    },

    updatePasswordHash(userId: string, passwordHash: string) {
        return prisma.authIdentity.updateMany({
            where: { userId, provider: "LOCAL" },
            data: { password_hash: passwordHash },
        });
    },

    async invalidateSecurityTokens(userId: string, kind: AuthTokenKind) {
        return prisma.authSecurityToken.updateMany({
            where: { userId, kind, consumedAt: null },
            data: { consumedAt: new Date() },
        });
    },

    async createSecurityToken(input: SecurityTokenInput, mail?: TokenEmail) {
        return prisma.$transaction((tx) => createSecurityToken(tx, input, mail));
    },

    async createAccountCode(input: SecurityTokenInput, mail: Extract<TokenEmail, { template: "OTP" }>) {
        return prisma.$transaction(async (tx) => {
            // Serialize sends for this account across API instances.
            await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${input.userId}, 924073))`;
            const recent = await tx.authSecurityToken.findMany({
                where: { userId: input.userId, kind: input.kind, createdAt: { gt: new Date(Date.now() - 3600_000) } },
                select: { createdAt: true },
                orderBy: { createdAt: "desc" },
                take: 5,
            });
            if (recent.length >= 5 || (recent[0] && recent[0].createdAt.getTime() > Date.now() - 60_000)) return null;
            return createSecurityToken(tx, input, mail);
        });
    },

    async rotateSecurityToken(id: string, currentHash: string, tokenHash: string, expiresAt?: Date) {
        const updated = await prisma.authSecurityToken.updateMany({
            where: { id, tokenHash: currentHash, consumedAt: null, expiresAt: { gt: new Date() } },
            data: { tokenHash, ...(expiresAt && { expiresAt }) },
        });
        return updated.count === 1;
    },

    findAuthOtpChallenge(challengeId: string) {
        return prisma.authSecurityToken.findUnique({
            where: { id: challengeId },
            include: {
                user: {
                    select: {
                        id: true, email: true, firstName: true, lastName: true,
                        avatarUrl: true, role: true, status: true, emailVerifiedAt: true,
                    },
                },
            },
        });
    },

    async replaceAuthOtp(input: {
        challengeId: string;
        tokenHash: string;
        code: string;
        expiresAt: Date;
        expiresInMinutes: number;
    }) {
        return prisma.$transaction(async (tx) => {
            const challenge = await tx.authSecurityToken.findUnique({
                where: { id: input.challengeId },
                select: { id: true, userId: true, kind: true, consumedAt: true },
            });
            if (!challenge || challenge.kind !== "EMAIL_VERIFICATION" || challenge.consumedAt) return null;
            const now = new Date();
            await tx.authSecurityToken.updateMany({
                where: {
                    userId: challenge.userId,
                    kind: "EMAIL_VERIFICATION",
                    id: { not: challenge.id },
                    consumedAt: null,
                },
                data: { consumedAt: now },
            });
            const updated = await tx.authSecurityToken.updateMany({
                where: {
                    id: challenge.id,
                    kind: "EMAIL_VERIFICATION",
                    consumedAt: null,
                },
                data: { tokenHash: input.tokenHash, expiresAt: input.expiresAt },
            });
            if (updated.count !== 1) return null;
            const emailJobId = await stageAccountEmail(tx, challenge.userId, {
                kind: "OTP",
                code: input.code,
                tokenId: challenge.id,
                expiresInMinutes: input.expiresInMinutes,
            });
            return { emailJobId };
        });
    },

    async completeAuthOtpAndCreateSession(input: {
        challengeId: string;
        userId: string;
        tokenHash: string;
        refreshTokenHash: string;
        expiresAt: Date;
        absoluteExpiresAt: Date;
        ipAddress?: string;
        userAgent?: string;
        email?: AccountEmail;
        requestId?: string;
    }) {
        return prisma.$transaction(async (tx) => {
            const now = new Date();
            const challenge = await tx.authSecurityToken.findFirst({
                where: {
                    id: input.challengeId,
                    userId: input.userId,
                    kind: "EMAIL_VERIFICATION",
                    tokenHash: input.tokenHash,
                    consumedAt: null,
                    expiresAt: { gt: now },
                },
                select: { id: true },
            });
            if (!challenge) return null;
            const userBefore = await tx.user.findUnique({
                where: { id: input.userId },
                select: {
                    id: true, email: true, firstName: true, lastName: true,
                    avatarUrl: true, role: true, status: true, emailVerifiedAt: true,
                },
            });
            if (!userBefore || userBefore.status !== "ACTIVE") return null;
            const consumed = await tx.authSecurityToken.updateMany({
                where: {
                    id: challenge.id,
                    userId: input.userId,
                    kind: "EMAIL_VERIFICATION",
                    tokenHash: input.tokenHash,
                    consumedAt: null,
                    expiresAt: { gt: now },
                },
                data: { consumedAt: now },
            });
            if (consumed.count !== 1) return null;
            const user = await tx.user.update({
                where: { id: input.userId },
                data: {
                    emailVerifiedAt: userBefore.emailVerifiedAt ?? now,
                    lastLoginAt: now,
                },
                select: {
                    id: true, email: true, firstName: true, lastName: true,
                    avatarUrl: true, role: true, status: true, emailVerifiedAt: true,
                },
            });
            const welcomeEmailJobId = userBefore.emailVerifiedAt
                ? null
                : await stageAccountEmail(tx, input.userId, { kind: "WELCOME" });
            if (!userBefore.emailVerifiedAt) await recordAudit(tx, "AUTH_EMAIL_VERIFIED", { userId: input.userId, role: user.role, provider: "LOCAL" });
            const session = await createSessionInTransaction(tx, { ...input, loginProvider: "LOCAL", actorRole: user.role });
            return {
                user,
                sessionId: session.id,
                loginEmailJobId: session.emailJobId,
                welcomeEmailJobId,
                newlyVerified: !userBefore.emailVerifiedAt,
            };
        });
    },

    findSecurityToken(tokenHash: string, kind: AuthTokenKind) {
        return prisma.authSecurityToken.findFirst({
            where: { tokenHash, kind, consumedAt: null, expiresAt: { gt: new Date() } },
            include: {
                user: {
                    select: { id: true, email: true, firstName: true, lastName: true },
                },
            },
        });
    },

    consumeSecurityToken(id: string) {
        return prisma.authSecurityToken.update({
            where: { id },
            data: { consumedAt: new Date() },
        });
    },

    completeEmailVerification(tokenId: string, userId: string, tokenHash?: string) {
        return prisma.$transaction(async (tx) => {
            const now = new Date();
            const consumed = await tx.authSecurityToken.updateMany({
                where: {
                    id: tokenId,
                    userId,
                    kind: "EMAIL_VERIFICATION",
                    ...(tokenHash && { tokenHash }),
                    consumedAt: null,
                    expiresAt: { gt: now },
                },
                data: { consumedAt: now },
            });
            if (consumed.count === 0) return { verified: false, emailJobId: null };

            const verified = await tx.user.updateMany({
                where: { id: userId, emailVerifiedAt: null },
                data: { emailVerifiedAt: now },
            });
            const emailJobId = verified.count > 0 ? await stageAccountEmail(tx, userId, { kind: "WELCOME" }) : null;
            if (verified.count > 0) await recordAudit(tx, "AUTH_EMAIL_VERIFIED", { userId, provider: "LOCAL" });
            return { verified: verified.count > 0, emailJobId };
        });
    },

    changePasswordAndRevoke(userId: string, passwordHash: string, resetTokenId?: string, expectedTokenHash?: string,
        eventType: "AUTH_PASSWORD_RESET" | "AUTH_PASSWORD_CHANGED" = "AUTH_PASSWORD_RESET") {
        return prisma.$transaction(async (tx) => {
            const now = new Date();
            if (resetTokenId) {
                const consumed = await tx.authSecurityToken.updateMany({
                    where: { id: resetTokenId, userId, kind: "PASSWORD_RESET", consumedAt: null, expiresAt: { gt: now }, ...(expectedTokenHash && { tokenHash: expectedTokenHash }) },
                    data: { consumedAt: now },
                });
                if (consumed.count !== 1) return null;
                await tx.authSecurityToken.updateMany({
                    where: { userId, kind: "PASSWORD_RESET", consumedAt: null }, data: { consumedAt: now },
                });
            }
            await tx.authIdentity.updateMany({ where: { userId, provider: "LOCAL" }, data: { password_hash: passwordHash } });
            await revokeAllSessions(tx, userId);
            await recordAudit(tx, eventType, { userId, provider: "LOCAL" });
            const emailJobId = await stageAccountEmail(tx, userId, { kind: "PASSWORD_CHANGED", at: now.toISOString() });
            return { emailJobId };
        });
    },
};
