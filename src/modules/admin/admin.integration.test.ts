import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { UserRole, UserStatus } from "../../generated/prisma/enums.js";

const mock = vi.hoisted(() => ({
    $transaction: vi.fn(async (operations: Promise<unknown>[]) => Promise.all(operations)),
    $queryRaw: vi.fn(),
    user: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn(), update: vi.fn() },
    envelope: { findMany: vi.fn(), count: vi.fn() },
    recipient: { findMany: vi.fn() },
    authSession: { findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn() },
    authIdentity: { findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn() },
    auditEvent: { create: vi.fn(), findMany: vi.fn(), count: vi.fn(), groupBy: vi.fn() },
}));

vi.mock("../../infrastructure/database/prisma.js", () => ({ prisma: mock }));

vi.mock('../auth/cognito-access-token.js', async (original) => ({
    ...await original<typeof import('../auth/cognito-access-token.js')>(),
    createCognitoAccessTokenVerifier: () => async () => ({
        issuer: "fixture-pool", subject: "fixture-subject", sessionFamily: sessionId,
    }),
}));

import app from "../../app.js";
import { initializeGraphQL } from "../../graphql/express.js";
import { maskSessionIp } from "./admin.serializer.js";

const actorId = "620bb217-dd40-4ad4-aea7-74cf7d75fb0c";
const userId = "5bf33847-bc78-4c35-9fe8-77c4f76dbc89";
const privilegedId = "65476b46-cec3-40a0-b515-5a29557f18c3";
const sessionId = "1eae62b7-236d-468a-8974-f5173360e64c";
const created = new Date("2026-01-01T12:00:00Z");
const user = {
    id: userId, firstName: "Avery", lastName: "Shah", email: "avery@example.test", avatarUrl: null,
    role: "USER", status: "ACTIVE", createdAt: created, updatedAt: created, lastLoginAt: null,
    emailVerifiedAt: created, _count: { sessions: 2 }, authIdentities: [{ provider: "COGNITO" }],
    password_hash: "must-never-serialize",
};

describe("admin API on Express and Apollo", () => {
    let server: Server;
    let base: string;
    let bearer: string;

    beforeAll(async () => {
        server = createServer(app);
        await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
        const address = server.address();
        if (!address || typeof address === "string") throw new Error("Admin fixture server did not bind");
        base = `http://127.0.0.1:${address.port}`;
        bearer = "fixture-cognito-bearer";
    });

    afterAll(async () => {
        await (await initializeGraphQL()).stop();
        await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    });

    function actor(role: UserRole, status: UserStatus = "ACTIVE", emailVerifiedAt: Date | null = created) {
        const account = { ...user, id: actorId, role, status, emailVerifiedAt };
        mock.user.findUnique.mockResolvedValue(account);
        mock.authIdentity.findUnique.mockResolvedValue({ userId: actorId });
        mock.$queryRaw.mockResolvedValue(status === "ACTIVE" && emailVerifiedAt ? [{
            ...account, expiresAt: new Date(Date.now() + 60_000), absoluteExpiresAt: new Date(Date.now() + 60_000),
        }] : []);
    }

    beforeEach(() => {
        vi.clearAllMocks();
        actor("ADMIN");
        mock.user.findMany.mockResolvedValue([user]);
        mock.user.count.mockResolvedValue(61);
        mock.user.findFirst.mockImplementation(async ({ where }) => {
            if (where.id === userId) return user;
            if (where.id === privilegedId && where.role === undefined) return { ...user, id: privilegedId, role: "SUPER_ADMIN" };
            return null;
        });
        mock.authSession.findMany.mockResolvedValue([]);
        mock.authSession.count.mockResolvedValue(0);
        mock.authIdentity.findMany.mockResolvedValue([]);
        mock.authIdentity.count.mockResolvedValue(0);
        mock.auditEvent.findMany.mockResolvedValue([]);
        mock.auditEvent.count.mockResolvedValue(0);
        mock.auditEvent.groupBy.mockResolvedValue([]);
    });

    const rest = (path: string, authenticated = true) => fetch(base + "/api/v1/admin" + path, {
        headers: authenticated ? { authorization: "Bearer " + bearer } : {},
    });
    const graphql = async (query: string, authenticated = true) => {
        const response = await fetch(base + "/graphql", {
            method: "POST", headers: {
                "content-type": "application/json", ...(authenticated && { authorization: "Bearer " + bearer }),
            }, body: JSON.stringify({ query }),
        });
        return { response, body: await response.json() };
    };

    it("requires authentication and rejects ordinary users on both transports", async () => {
        const anonymous = await rest("/users", false);
        expect(anonymous.status).toBe(401);
        expect(anonymous.headers.get("cache-control")).toBe("private, no-store");
        expect((await graphql("{ adminUsers { total } }", false)).body.errors[0].extensions.code).toBe("UNAUTHENTICATED");
        actor("USER");
        expect((await rest("/users")).status).toBe(403);
        expect((await graphql("{ adminUsers { total } }")).body.errors[0].extensions.code).toBe("FORBIDDEN");
        expect(mock.user.findMany).not.toHaveBeenCalled();
        expect(mock.auditEvent.create).not.toHaveBeenCalled();
    });

    it.each(["SUSPENDED", "DEACTIVATED"] as const)("rejects a %s administrator", async (status) => {
        actor("ADMIN", status);
        expect((await rest("/access")).status).toBe(401);
        expect((await graphql("{ adminAccess { role } }")).body.errors[0].extensions.code).toBe("UNAUTHENTICATED");
    });

    it("honors current database permissions and revocation with the same access token", async () => {
        expect((await rest("/access")).status).toBe(200);
        actor("SUPER_ADMIN");
        expect((await graphql("{ adminAccess { role canReadAudit } }")).body.data.adminAccess)
            .toEqual({ role: "SUPER_ADMIN", canReadAudit: true });
        actor("USER");
        expect((await rest("/access")).status).toBe(403);
        actor("ADMIN", "ACTIVE", null);
        expect((await rest("/access")).status).toBe(401);
        actor("ADMIN");
        mock.$queryRaw.mockResolvedValue([]);
        expect((await graphql("{ adminAccess { role } }")).body.errors[0].extensions.code).toBe("UNAUTHENTICATED");
    });

    it.each(["ADMIN", "SUPER_ADMIN"] as const)("keeps %s inside the admin workspace on both transports", async (role) => {
        actor(role);
        for (const resource of ["envelopes", "templates", "contacts", "files/" + userId]) {
            const response = await fetch(base + "/api/v1/" + resource, { headers: { authorization: "Bearer " + bearer } });
            expect(response.status).toBe(403);
        }
        for (const fields of ["me { id }", "myEnvelopes { items { id } }", "myContacts { items { id } }"]) {
            expect((await graphql("{ " + fields + " }")).body.errors[0].extensions.code).toBe("FORBIDDEN");
        }
        const blocked = await graphql('mutation { updateMyProfile(input: {firstName: "Hidden"}) { id } }');
        expect(blocked.body.errors[0].extensions.code).toBe("FORBIDDEN");
        expect(mock.user.update).not.toHaveBeenCalled();

        const own = await graphql("{ workspaceRole adminProfile { id role email } }");
        expect(own.body.data).toEqual({ workspaceRole: role, adminProfile: { id: actorId, role, email: user.email } });
        mock.user.update.mockResolvedValue({ ...user, id: actorId, role, firstName: "Updated" });
        const updated = await graphql('mutation { updateAdminProfile(input: {firstName: "Updated"}) { id firstName role } }');
        expect(updated.body.data.updateAdminProfile).toEqual({ id: actorId, role, firstName: "Updated" });
        expect(mock.user.update).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: actorId, status: "ACTIVE" }, data: { firstName: "Updated" },
        }));
    });

    it("preserves the standard user's profile and blocks admin profile reads and writes", async () => {
        actor("USER");
        const own = await graphql("{ workspaceRole me { id } }");
        expect(own.body.data).toEqual({ workspaceRole: "USER", me: { id: actorId } });
        expect(mock.$queryRaw).toHaveBeenCalledTimes(1);
        expect(mock.user.findUnique).not.toHaveBeenCalled();
        expect((await graphql("{ adminProfile { id } }")).body.errors[0].extensions.code).toBe("FORBIDDEN");
        expect((await graphql('mutation { updateAdminProfile(input: {firstName: "Denied"}) { id } }')).body.errors[0].extensions.code)
            .toBe("FORBIDDEN");
        expect(mock.user.update).not.toHaveBeenCalled();
    });

    it.each([false, true])("loads recipient rows only when selected (recipients = %s)", async includeRecipients => {
        actor("USER");
        mock.envelope.findMany.mockResolvedValue([userId, privilegedId].map(id => ({
            id, creatorId: actorId, createdAt: created, updatedAt: created,
        })));
        mock.recipient.findMany.mockResolvedValue([{ id: sessionId, envelopeId: userId, createdAt: created, updatedAt: created }]);

        const fields = includeRecipients ? "id recipients { id }" : "id";
        const result = await graphql(`{ myEnvelopes { items { ${fields} } } }`);

        expect(result.body.errors).toBeUndefined();
        expect(result.body.data.myEnvelopes.items).toEqual(includeRecipients ? [
            { id: userId, recipients: [{ id: sessionId }] }, { id: privilegedId, recipients: [] },
        ] : [{ id: userId }, { id: privilegedId }]);
        expect(mock.$queryRaw).toHaveBeenCalledTimes(1);
        expect(mock.envelope.findMany).toHaveBeenCalledTimes(1);
        expect(mock.envelope.findMany.mock.calls[0][0].where.creatorId).toBe(actorId);
        expect(mock.envelope.findMany.mock.calls[0][0].select).not.toHaveProperty("recipients");
        expect(mock.envelope.count).not.toHaveBeenCalled();
        expect(mock.recipient.findMany).toHaveBeenCalledTimes(includeRecipients ? 1 : 0);
        if (includeRecipients) expect(mock.recipient.findMany.mock.calls[0][0].where.envelopeId.in).toEqual([userId, privilegedId]);
    });

    it("bounds pagination, filters and sorting before querying and scopes search and count", async () => {
        const response = await rest("/users?page=2&pageSize=10&search=Avery%20Shah&role=ADMIN&status=ACTIVE&verification=VERIFIED&createdFrom=2026-01-01&createdThrough=2026-02-02&sort=NAME");
        expect(response.status).toBe(200);
        expect((await response.json()).data).toMatchObject({ total: 61, page: 2, pageSize: 10, hasNextPage: true });
        const query = mock.user.findMany.mock.calls[0][0];
        expect(query).toMatchObject({ skip: 10, take: 10, orderBy: [{ firstName: "asc" }, { lastName: "asc" }, { id: "asc" }],
            where: { AND: [{ role: "USER" }, { role: "ADMIN" }, { AND: [expect.any(Object), expect.any(Object)] }],
                status: "ACTIVE", emailVerifiedAt: { not: null },
                createdAt: { gte: new Date("2026-01-01"), lt: new Date("2026-02-03") } } });
        expect(mock.user.count).toHaveBeenCalledWith({ where: query.where });
        expect(query.select.authIdentities.select).toEqual({ provider: true });
        expect(query.select._count.select.sessions.where).toMatchObject({ revoked_at: null, expires_at: { gt: expect.any(Date) },
            absolute_expires_at: { gt: expect.any(Date) } });
        expect((await rest("/users?pageSize=51")).status).toBe(400);
        expect((await graphql('{ adminUsers(input: {createdFrom: "2026-02-01", createdThrough: "2026-01-01"}) { total } }')).body.errors[0].extensions.code)
            .toBe("BAD_USER_INPUT");
        expect(mock.user.findMany).toHaveBeenCalledTimes(1);
    });

    it("keeps privileged accounts outside direct, session, identity and audit access for ADMIN", async () => {
        for (const suffix of ["", "/sessions", "/auth-identities"]) expect((await rest("/users/" + privilegedId + suffix)).status).toBe(404);
        expect((await rest("/users/" + actorId)).status).toBe(404);
        expect((await rest("/activity")).status).toBe(403);
        expect((await graphql(`{ adminUser(userId: "${privilegedId}") { id } }`)).body.errors[0].extensions.code).toBe("NOT_FOUND");
        expect(mock.authSession.findMany).not.toHaveBeenCalled();
        expect(mock.authIdentity.findMany).not.toHaveBeenCalled();
        actor("SUPER_ADMIN");
        const details = await (await rest("/users/" + privilegedId)).json();
        expect(details.data.role).toBe("SUPER_ADMIN");
        expect(details.data).not.toHaveProperty("password_hash");
        expect((await rest("/activity")).status).toBe(200);
        expect(mock.auditEvent.create).toHaveBeenCalledWith({ data: {
            actorType: "USER", actorUserId: actorId, eventType: "ADMIN_USER_VIEWED", entityType: "AdminUserDirectory", entityId: privilegedId,
        }, select: { id: true } });
    });

    it("returns masked, allowlisted session and identity data and never selects credential fields", async () => {
        mock.authSession.findMany.mockResolvedValue([{
            id: sessionId, user, created_at: created, expires_at: new Date(Date.now() + 10_000),
            absolute_expires_at: created, revoked_at: null, ip_address: "192.0.2.19",
            user_agent: "Mozilla/5.0 (Windows) Chrome/123.0", refresh_token_hash: "hidden",
        }]);
        mock.authIdentity.findMany.mockResolvedValue([{
            id: sessionId, provider: "COGNITO", created_at: created, updated_at: created, provider_subject: "hidden",
            password_hash: "hidden",
        }]);
        const sessions = await (await rest("/sessions?status=EXPIRED&search=Avery")).json();
        expect(sessions.data.items[0]).toMatchObject({ status: "EXPIRED", browser: "Chrome", operatingSystem: "Windows",
            maskedIp: "192.0.2.x", expiresAt: created.toISOString() });
        expect(sessions.data.items[0]).not.toHaveProperty("user_agent");
        expect(sessions.data.items[0]).not.toHaveProperty("refresh_token_hash");
        expect(sessions.data.items[0].user).not.toHaveProperty("password_hash");
        expect(mock.authSession.findMany.mock.calls[0][0].select).not.toHaveProperty("refresh_token_hash");
        expect(mock.authSession.findMany.mock.calls[0][0].where.user.role).toBe("USER");
        expect(mock.authSession.findMany.mock.calls[0][0].where.OR).toHaveLength(2);
        const identities = await (await rest("/users/" + userId + "/auth-identities")).json();
        expect(identities.data.items[0]).toEqual({ id: sessionId, provider: "COGNITO", linkedAt: created.toISOString(), updatedAt: created.toISOString() });
        expect(mock.authIdentity.findMany.mock.calls[0][0].select).not.toHaveProperty("provider_subject");
        expect(mock.authIdentity.findMany.mock.calls[0][0].select).not.toHaveProperty("password_hash");
        expect(maskSessionIp("2001:db8:2:3::8")).toBe("2001:db8:…");
        expect(maskSessionIp("invalid")).toBeNull();
    });

    it("enforces safe GraphQL selections and shared operation limits", async () => {
        expect((await graphql("{ adminSessions { items { refreshTokenHash } } }")).body.errors[0].extensions.code)
            .toBe("GRAPHQL_VALIDATION_FAILED");
        expect((await graphql(`{ adminUserAuthIdentities(userId: "${userId}") { items { passwordHash } } }`)).body.errors[0].extensions.code)
            .toBe("GRAPHQL_VALIDATION_FAILED");
        const limited = await graphql("{ adminUsers { " + "total ".repeat(160) + " } }");
        expect(limited.response.status).toBe(400);
        expect(limited.body.errors[0].extensions.code).toBe("GRAPHQL_OPERATION_LIMIT_EXCEEDED");
        expect(mock.user.findMany).not.toHaveBeenCalled();
        const request = await graphql("{ adminUsers { items { firstName } } }");
        expect(request.body.data).toEqual({ adminUsers: { items: [{ firstName: "Avery" }] } });
        expect(request.response.headers.get("cache-control")).toContain("no-store");
    });

    it("enforces activity permissions on both transports while preserving the legacy audit gate", async () => {
        actor("USER");
        expect((await rest("/audit-logs")).status).toBe(403);
        expect((await graphql("{ adminAuditLogs { items { id } } }")).body.errors[0].extensions.code).toBe("FORBIDDEN");
        expect(mock.auditEvent.findMany).not.toHaveBeenCalled();

        actor("ADMIN");
        expect((await rest("/users/" + privilegedId + "/activity/summary")).status).toBe(404);
        expect((await graphql(`{ adminUserActivity(userId: "${privilegedId}") { items { id } } }`)).body.errors[0].extensions.code).toBe("NOT_FOUND");
        expect((await rest("/activity")).status).toBe(403);
        expect((await rest("/audit-logs?userId=" + userId)).status).toBe(200);
        expect(mock.auditEvent.findMany.mock.calls[0][0].where.AND).toEqual(expect.arrayContaining([
            { NOT: { eventType: { startsWith: "ADMIN_" } } },
            { OR: expect.arrayContaining([{ actorUser: { role: "USER" } }]) },
        ]));

        actor("SUPER_ADMIN");
        expect((await rest("/users/" + privilegedId + "/activity/summary")).status).toBe(200);
        expect((await graphql(`{ adminUserActivity(userId: "${privilegedId}") { items { id } } }`)).body.data.adminUserActivity.items).toEqual([]);
        expect((await rest("/activity")).status).toBe(200);
    });

    it("normalizes recorded events safely and shares date filters and stable cursors across transports", async () => {
        const envelope = {
            id: privilegedId, createdAt: created, eventType: "ENVELOPE_SENT", actorType: "USER",
            actorUserId: userId, actorRecipientId: null, entityType: "Envelope", entityId: sessionId,
            envelopeId: sessionId, envelope: { creatorId: userId }, envelopeRevisionId: null, templateId: null,
            metadata: { invitationToken: "secret-value", provider: "unknown-provider" },
        };
        const login = { ...envelope, id: userId, eventType: "AUTH_LOGIN_SUCCEEDED", envelopeId: null, envelope: null,
            entityType: "AuthSession", metadata: { provider: "LOCAL", platform: "Windows", notes: "secret-value" } };
        mock.auditEvent.findMany.mockResolvedValue([envelope, login]);
        const from = "2026-01-01T00:00:00Z";
        const to = "2026-01-02T00:00:00Z";
        const path = "/users/" + userId + "/activity?first=1&from=" + from + "&to=" + to;
        const first = (await (await rest(path)).json()).data;
        expect(first.items).toEqual([expect.objectContaining({
            eventType: "ENVELOPE_SENT", actorUserId: userId, targetUserId: userId, provider: null, platform: null,
        })]);
        expect(JSON.stringify(first)).not.toContain("secret-value");
        expect(mock.auditEvent.findMany.mock.calls[0][0]).toMatchObject({
            take: 2, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            where: { createdAt: { gte: new Date(from), lt: new Date(to) } },
        });
        mock.auditEvent.findMany.mockResolvedValue([login]);
        const result = (await graphql(`{
            adminUserActivity(userId: "${userId}", input: { first: 1, after: "${first.pageInfo.endCursor}", from: "${from}", to: "${to}" }) {
                items { eventType provider platform targetUserId }
            }
        }`)).body.data.adminUserActivity;
        expect(result.items).toEqual([{ eventType: "AUTH_LOGIN_SUCCEEDED", provider: "LOCAL", platform: "Windows", targetUserId: null }]);
        expect(mock.auditEvent.findMany.mock.calls[1][0].where.AND).toContainEqual({
            OR: [{ createdAt: { lt: created } }, { createdAt: created, id: { lt: privilegedId } }],
        });
        expect((await rest(path + "&after=" + first.pageInfo.endCursor + "&outcome=FAILURE")).status).toBe(400);
        expect((await rest("/audit-logs?from=2020-01-01T00:00:00Z")).status).toBe(400);
        expect((await graphql("{ adminAuditLogs { items { metadata } } }")).body.errors[0].extensions.code)
            .toBe("GRAPHQL_VALIDATION_FAILED");
    });

    it("counts recorded events without using mutable last-login or session state", async () => {
        mock.auditEvent.groupBy.mockResolvedValue([
            { eventType: "AUTH_LOGIN_SUCCEEDED", _count: { _all: 2 } },
            { eventType: "AUTH_LOGIN_FAILED", _count: { _all: 1 } },
            { eventType: "AUTH_SESSION_REVOKED", _count: { _all: 1 } },
            { eventType: "RECIPIENT_SIGNED", _count: { _all: 3 } },
        ]);
        const response = await (await rest("/users/" + userId + "/activity/summary")).json();
        expect(response.data).toMatchObject({ total: 7, successfulLogins: 2, failedLogins: 1, sessions: 1, envelopes: 3 });
        expect(mock.authSession.findMany).not.toHaveBeenCalled();
    });
});
