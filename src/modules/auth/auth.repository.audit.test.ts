import { beforeEach, describe, expect, it, vi } from "vitest";

const tx = vi.hoisted(() => ({
    user: { create: vi.fn(), findUnique: vi.fn() },
    authIdentity: { create: vi.fn(), count: vi.fn(), deleteMany: vi.fn() },
    authSession: { create: vi.fn(), updateMany: vi.fn() },
    authRefreshToken: { create: vi.fn(), updateMany: vi.fn(), findUnique: vi.fn() },
    auditEvent: { create: vi.fn() },
}));
const transaction = vi.hoisted(() => vi.fn());
vi.mock("../../infrastructure/database/prisma.js", () => ({ prisma: { $transaction: transaction } }));
vi.mock("./account-email.js", () => ({ stageAccountEmail: vi.fn().mockResolvedValue(null) }));

import { authRepository } from "./auth.repository.js";

const userId = "90000000-0000-4000-a000-000000000001";
const sessionId = "90000000-0000-4000-a000-000000000002";
const identityId = "90000000-0000-4000-a000-000000000003";
const expiresAt = new Date("2030-01-01T00:00:00Z");

describe("authentication audit writes", () => {
    beforeEach(() => {
        vi.resetAllMocks();
        transaction.mockImplementation((operation: (client: typeof tx) => unknown) => operation(tx));
        tx.user.create.mockResolvedValue({ id: userId, role: "USER" });
        tx.user.findUnique.mockResolvedValue({ role: "SUPER_ADMIN" });
        tx.authIdentity.create.mockResolvedValue({ id: identityId });
        tx.authSession.create.mockResolvedValue({ id: sessionId });
    });

    it("records registration and provider linking without copying credentials or email addresses", async () => {
        await authRepository.createLocalUser({ email: "private@example.test", firstName: "Test", passwordHash: "private-hash" });
        expect(transaction).toHaveBeenCalledOnce();
        expect(tx.auditEvent.create.mock.calls.map(([args]) => args.data.eventType)).toEqual([
            "AUTH_REGISTERED", "AUTH_IDENTITY_LINKED",
        ]);
        expect(tx.auditEvent.create.mock.calls[1][0].data).toMatchObject({
            actorUserId: userId, entityId: identityId, metadata: { provider: "LOCAL", actorRole: "USER" },
        });
        expect(JSON.stringify(tx.auditEvent.create.mock.calls)).not.toContain("private");
    });

    it("writes the session and login facts inside the session transaction and awaits audit persistence", async () => {
        tx.auditEvent.create.mockResolvedValueOnce({ id: "session-event" }).mockRejectedValueOnce(new Error("audit persistence failed"));
        await expect(authRepository.createSession({
            userId, expiresAt, absoluteExpiresAt: expiresAt, refreshTokenHash: "private-token-hash",
            loginProvider: "GOOGLE", actorRole: "SUPER_ADMIN", userAgent: "Linux private-user-agent",
        })).rejects.toThrow("audit persistence failed");
        expect(transaction).toHaveBeenCalledOnce();
        expect(tx.auditEvent.create.mock.calls.map(([args]) => args.data.eventType)).toEqual(["AUTH_SESSION_CREATED", "AUTH_OAUTH_SUCCEEDED"]);
        expect(tx.auditEvent.create.mock.calls[1][0].data).toMatchObject({
            actorUserId: userId, entityId: sessionId, metadata: { actorRole: "SUPER_ADMIN", provider: "GOOGLE", platform: "Linux" },
        });
        expect(JSON.stringify(tx.auditEvent.create.mock.calls)).not.toContain("private");
    });

    it("records revocation and replay only when they change session state", async () => {
        tx.authSession.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 })
            .mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
        await expect(authRepository.revokeSession(sessionId, userId)).resolves.toBe(1);
        await expect(authRepository.revokeSession(sessionId, userId)).resolves.toBe(0);
        tx.authRefreshToken.findUnique.mockResolvedValue({ consumedAt: new Date(), sessionId, session: { userId, user: { role: "SUPER_ADMIN" } } });
        for (let attempt = 0; attempt < 2; attempt++) {
            await expect(authRepository.rotateRefreshToken({ oldTokenHash: "old", newTokenHash: "new", expiresAt })).resolves.toMatchObject({ replayed: true });
        }
        expect(tx.auditEvent.create.mock.calls.map(([args]) => args.data.eventType)).toEqual(["AUTH_SESSION_REVOKED", "AUTH_REFRESH_REPLAY"]);
        expect(tx.auditEvent.create.mock.calls[0][0].data.metadata.actorRole).toBe("SUPER_ADMIN");
    });
});
