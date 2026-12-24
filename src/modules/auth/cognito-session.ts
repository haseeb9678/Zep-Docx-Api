import { createHash } from "node:crypto";
import { AppError } from "../../common/errors/app.error.js";
import type { prisma } from "../../infrastructure/database/prisma.js";
import { provisionCognitoAccount } from "./cognito-account.js";
import type { createCognitoAccessTokenVerifier } from "./cognito-access-token.js";
import type { createCognitoClient } from "./cognito-client.js";
import type { UserProfile } from "../users/user.types.js";
import { measureRequestPhase } from "../../common/observability/request-performance.js";

type Database = typeof prisma;
type Verifier = ReturnType<typeof createCognitoAccessTokenVerifier>;
type CognitoClient = ReturnType<typeof createCognitoClient>;
const sevenDays = 7 * 24 * 60 * 60 * 1_000;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const unauthorized = () => new AppError("Invalid or expired session.", 401, "UNAUTHENTICATED");

export function createCognitoSessionService(database: Database, cognito: CognitoClient, verify: Verifier) {
    return {
        async listSessions(userId: string, currentSessionId: string) {
            const now = new Date();
            const sessions = await database.authSession.findMany({
                where: { userId, id: { not: currentSessionId }, revoked_at: null,
                    expires_at: { gt: now }, absolute_expires_at: { gt: now } },
                orderBy: [{ created_at: "desc" }, { id: "desc" }],
                select: { id: true, ip_address: true, user_agent: true, created_at: true, expires_at: true, absolute_expires_at: true },
            });
            return sessions.map(session => ({
                id: session.id, ipAddress: session.ip_address, userAgent: session.user_agent,
                createdAt: session.created_at, expiresAt: new Date(Math.min(+session.expires_at, +session.absolute_expires_at)),
            }));
        },

        listIdentities(userId: string) {
            return database.authIdentity.findMany({
                where: { userId, provider: "COGNITO" }, orderBy: { created_at: "asc" },
                select: { id: true, provider: true, created_at: true },
            });
        },

        async revokeSession(userId: string, sessionId: string) {
            await database.authSession.updateMany({
                where: { id: sessionId, userId, revoked_at: null }, data: { revoked_at: new Date() },
            });
        },

        async open(accessToken: string, refreshToken: string) {
            const identity = await verify(accessToken);
            const user = await provisionCognitoAccount(database, identity, await cognito.getVerifiedProfile(accessToken));
            const expires = new Date(Date.now() + sevenDays);
            await database.authSession.create({
                data: {
                    id: identity.sessionFamily,
                    userId: user.id,
                    refresh_token_hash: digest(refreshToken),
                    expires_at: expires,
                    absolute_expires_at: expires,
                },
                select: { id: true },
            });
            return { accessToken, user, expires };
        },

        authenticate(accessToken: string) {
            return measureRequestPhase("authentication", async () => {
                const identity = await measureRequestPhase("jwt", () => verify(accessToken));
                const [account] = await measureRequestPhase("session", () => database.$queryRaw<
                    (UserProfile & { expiresAt: Date; absoluteExpiresAt: Date })[]
                >`
                    SELECT u.id, u.email, u.first_name AS "firstName", u.last_name AS "lastName",
                           u.avatar_url AS "avatarUrl", u.role::text AS role, u.status::text AS status,
                           u.email_verified_at AS "emailVerifiedAt", u.last_login_at AS "lastLoginAt",
                           u.created_at AS "createdAt", u.updated_at AS "updatedAt",
                           s.expires_at AS "expiresAt", s.absolute_expires_at AS "absoluteExpiresAt"
                    FROM public.auth_sessions s
                    JOIN public.users u ON u.id = s."userId"
                    WHERE s.id = ${identity.sessionFamily}::uuid AND s.revoked_at IS NULL
                      AND u.status = 'ACTIVE' AND u.email_verified_at IS NOT NULL
                      AND EXISTS (
                          SELECT 1 FROM public.auth_identities i
                          WHERE i."userId" = u.id AND i.provider = 'COGNITO'
                            AND i.provider_subject = ${`${identity.issuer}#${identity.subject}`}
                      )
                `);
                const now = new Date();
                if (!account || account.expiresAt <= now || account.absoluteExpiresAt <= now) throw unauthorized();
                const { expiresAt: _expires, absoluteExpiresAt: _absoluteExpires, ...profile } = account;
                return { ...profile, sessionId: identity.sessionFamily };
            });
        },

        async refresh(refreshToken: string) {
            const hash = digest(refreshToken);
            return database.$transaction(async tx => {
                // The row lock serializes rotation against other invocations and logout.
                const sessions = await tx.$queryRaw<{ id: string; userId: string; absolute_expires_at: Date }[]>`
                    SELECT id, "userId", absolute_expires_at
                    FROM public.auth_sessions
                    WHERE refresh_token_hash = ${hash}
                      AND revoked_at IS NULL
                      AND expires_at > statement_timestamp()
                      AND absolute_expires_at > statement_timestamp()
                    FOR UPDATE
                `;
                const session = sessions[0];
                if (!session) throw unauthorized();
                const user = await tx.user.findUnique({ where: { id: session.userId } });
                if (!user || user.status !== "ACTIVE" || !user.emailVerifiedAt) throw unauthorized();
                const result = await cognito.refresh(refreshToken);
                const accessToken = result.AuthenticationResult?.AccessToken;
                const rotated = result.AuthenticationResult?.RefreshToken;
                if (!accessToken || !rotated) throw unauthorized();
                const identity = await verify(accessToken);
                const linked = await tx.authIdentity.findUnique({
                    where: { provider_provider_subject: {
                        provider: "COGNITO", provider_subject: `${identity.issuer}#${identity.subject}`,
                    } },
                    select: { userId: true },
                });
                if (identity.sessionFamily !== session.id || linked?.userId !== user.id) throw unauthorized();
                await tx.authSession.update({
                    where: { id: session.id },
                    data: { refresh_token_hash: digest(rotated) },
                    select: { id: true },
                });
                return { accessToken, user, refreshToken: rotated, expires: session.absolute_expires_at };
            }, { timeout: 9_000 });
        },

        async logout(refreshToken: string, accessToken?: string) {
            const account = accessToken ? await this.authenticate(accessToken).catch(error => {
                if (!(error instanceof AppError) || error.statusCode !== 401) throw error;
                return null;
            }) : null;
            await database.authSession.updateMany({
                where: {
                    revoked_at: null,
                    OR: [
                        { refresh_token_hash: digest(refreshToken) },
                        ...(account ? [{ id: account.sessionId, userId: account.id }] : []),
                    ],
                },
                data: { revoked_at: new Date() },
            });
            // Application access is already revoked if Cognito is temporarily unavailable.
            await cognito.revoke(refreshToken);
        },
    };
}
