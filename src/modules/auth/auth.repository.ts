import { prisma } from "../../infrastructure/database/prisma.js";
import type { AuthProvider, AuthTokenKind } from "../../generated/prisma/enums.js";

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
            await tx.authIdentity.create({
                data: {
                    userId: user.id,
                    provider: input.provider,
                    provider_subject: input.providerSubject,
                },
            });
            return user;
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
    }) {
        return prisma.$transaction(async (tx) => {
            const user = await tx.user.create({
                data: {
                    email: input.email,
                    firstName: input.firstName,
                    lastName: input.lastName ?? null,
                },
                select: {
                    id: true, email: true, firstName: true, lastName: true,
                    avatarUrl: true, role: true, status: true, emailVerifiedAt: true,
                },
            });
            await tx.authIdentity.create({
                data: {
                    userId: user.id,
                    provider: "LOCAL",
                    provider_subject: input.email,
                    password_hash: input.passwordHash,
                },
            });
            return user;
        });
    },

    async createSession(input: {
        userId: string;
        refreshTokenHash: string;
        expiresAt: Date;
        absoluteExpiresAt: Date;
        ipAddress?: string;
        userAgent?: string;
    }) {
        return prisma.$transaction(async (tx) => {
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
            return session;
        });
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
                    await tx.authSession.update({
                        where: { id: old.sessionId },
                        data: { revoked_at: new Date() },
                    });
                    await tx.authRefreshToken.updateMany({
                        where: { sessionId: old.sessionId, revokedAt: null },
                        data: { revokedAt: new Date() },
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

    async revokeSession(sessionId: string, userId: string) {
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
            }
            return result.count;
        });
    },

    async revokeAllSessions(userId: string) {
        const now = new Date();
        return prisma.$transaction(async (tx) => {
            const sessions = await tx.authSession.findMany({
                where: { userId, revoked_at: null },
                select: { id: true },
            });
            await tx.authSession.updateMany({
                where: { userId, revoked_at: null },
                data: { revoked_at: now },
            });
            await tx.authRefreshToken.updateMany({
                where: { sessionId: { in: sessions.map((item) => item.id) }, revokedAt: null },
                data: { revokedAt: now },
            });
            return sessions.length;
        });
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
            return (await tx.authIdentity.deleteMany({ where: { userId, provider } })).count;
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

    async createSecurityToken(input: {
        userId: string;
        kind: AuthTokenKind;
        tokenHash: string;
        expiresAt: Date;
    }) {
        await prisma.authSecurityToken.updateMany({
            where: { userId: input.userId, kind: input.kind, consumedAt: null },
            data: { consumedAt: new Date() },
        });
        return prisma.authSecurityToken.create({ data: input });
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

    completeEmailVerification(tokenId: string, userId: string) {
        return prisma.$transaction(async (tx) => {
            const now = new Date();
            const consumed = await tx.authSecurityToken.updateMany({
                where: {
                    id: tokenId,
                    userId,
                    kind: "EMAIL_VERIFICATION",
                    consumedAt: null,
                    expiresAt: { gt: now },
                },
                data: { consumedAt: now },
            });
            if (consumed.count === 0) return false;

            const verified = await tx.user.updateMany({
                where: { id: userId, emailVerifiedAt: null },
                data: { emailVerifiedAt: now },
            });
            return verified.count > 0;
        });
    },
};
