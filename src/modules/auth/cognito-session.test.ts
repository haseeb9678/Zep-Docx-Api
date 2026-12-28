import { beforeEach, describe, expect, it, vi } from "vitest";
import { createCognitoSessionService } from "./cognito-session.js";

const identity = {
    sessionFamily: "11111111-1111-4111-8111-111111111111",
    issuer: "https://cognito.example.test/pool",
    subject: "22222222-2222-4222-8222-222222222222",
    username: "fixture",
};
const read = vi.fn();
const verify = vi.fn();
const service = createCognitoSessionService(
    { $queryRaw: read } as unknown as Parameters<typeof createCognitoSessionService>[0],
    {} as Parameters<typeof createCognitoSessionService>[1],
    verify,
);
const future = () => new Date(Date.now() + 60_000);

describe("authenticated session lookup", () => {
    beforeEach(() => {
        read.mockReset();
        verify.mockReset().mockResolvedValue(identity);
    });

    it("loads the scoped session and profile in one read and retains the current role", async () => {
        read.mockResolvedValue([{ id: "user", role: "ADMIN", expiresAt: future(), absoluteExpiresAt: future() }]);
        await expect(service.authenticate("fixture")).resolves.toEqual({ id: "user", role: "ADMIN", sessionId: identity.sessionFamily });
        expect(read).toHaveBeenCalledTimes(1);
        const [sql, session, subject] = read.mock.calls[0];
        expect(sql.join("?")).toContain('JOIN public.users u ON u.id = s."userId"');
        expect(sql.join("?")).toContain("s.revoked_at IS NULL");
        expect(sql.join("?")).toContain("u.status = 'ACTIVE' AND u.email_verified_at IS NOT NULL");
        expect(sql.join("?")).toContain('i."userId" = u.id AND i.provider = \'COGNITO\'');
        expect(session).toBe(identity.sessionFamily);
        expect(subject).toBe(`${identity.issuer}#${identity.subject}`);
    });

    it("rejects missing, expired, and absolutely expired sessions", async () => {
        read.mockResolvedValueOnce([])
            .mockResolvedValueOnce([{ expiresAt: new Date(0), absoluteExpiresAt: future() }])
            .mockResolvedValueOnce([{ expiresAt: future(), absoluteExpiresAt: new Date(0) }]);
        for (let attempt = 0; attempt < 3; attempt++) {
            await expect(service.authenticate("fixture")).rejects.toMatchObject({ statusCode: 401 });
        }
    });

    it("does not query with a rejected token or reuse another request's database authorization", async () => {
        verify.mockRejectedValueOnce(new Error("fixture rejected"));
        await expect(service.authenticate("fixture")).rejects.toThrow("fixture rejected");
        expect(read).not.toHaveBeenCalled();

        read.mockResolvedValueOnce([{ id: "user", role: "USER", expiresAt: future(), absoluteExpiresAt: future() }])
            .mockResolvedValueOnce([]);
        const results = await Promise.allSettled([service.authenticate("fixture"), service.authenticate("fixture")]);
        expect(results.map(result => result.status)).toEqual(["fulfilled", "rejected"]);
        expect(read).toHaveBeenCalledTimes(2);
    });
});

describe("social account linking", () => {
    const user = { id: "owner", email: "Fixture@example.test", status: "ACTIVE", emailVerifiedAt: new Date() };
    const profile = { sub: identity.subject, email: "fixture@example.test", email_verified: "true", given_name: "Fixture" };
    const proof = { subject: profile.sub, sessionFamily: identity.sessionFamily, email: profile.email, provider: "Google" as const,
        link: { userId: user.id, sessionId: "33333333-3333-4333-8333-333333333333" } };
    function fixture() {
        const tx = {
            $queryRaw: vi.fn().mockResolvedValue([{ id: identity.sessionFamily }]),
            user: { findUnique: vi.fn().mockResolvedValue(user), findFirst: vi.fn().mockResolvedValue({ id: user.id }) },
            authIdentity: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn() },
            authSession: { create: vi.fn() },
        };
        const create = vi.fn();
        const data = { $transaction: vi.fn(callback => callback(tx)), authSession: { create } };
        const getVerifiedProfile = vi.fn().mockResolvedValue(profile);
        const token = vi.fn().mockResolvedValue(identity);
        const sessions = createCognitoSessionService(data as unknown as Parameters<typeof createCognitoSessionService>[0],
            { getVerifiedProfile } as unknown as Parameters<typeof createCognitoSessionService>[1], token);
        return { tx, sessions, create, getVerifiedProfile, data };
    }

    it("links to the owner after rechecking the active session, then uses that identity on future logins", async () => {
        const { sessions, tx, create } = fixture();
        await expect(sessions.open("access", "refresh", proof)).resolves.toMatchObject({ user });
        expect(tx.authIdentity.create).toHaveBeenCalledExactlyOnceWith({
            data: { userId: user.id, provider: "COGNITO", provider_subject: `${identity.issuer}#${identity.subject}`,
                signInMethod: "Google" },
            select: { id: true },
        });
        tx.authIdentity.findUnique.mockResolvedValue({ user });
        await expect(sessions.open("next-access", "next-refresh", { ...proof, link: undefined })).resolves.toMatchObject({ user });
        expect(tx.authIdentity.create).toHaveBeenCalledTimes(1);
        expect(tx.authSession.create).toHaveBeenCalledExactlyOnceWith({
            data: { id: identity.sessionFamily, userId: user.id, refresh_token_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
                expires_at: expect.any(Date), absolute_expires_at: expect.any(Date) },
            select: { id: true },
        });
        expect(create).toHaveBeenCalledOnce();
    });

    it("rejects an access token from another session family before loading the provider profile", async () => {
        const { sessions, getVerifiedProfile, data } = fixture();
        await expect(sessions.open("access", "refresh", { ...proof, sessionFamily: proof.link.sessionId }))
            .rejects.toMatchObject({ statusCode: 401 });
        expect(getVerifiedProfile).not.toHaveBeenCalled();
        expect(data.$transaction).not.toHaveBeenCalled();
    });

    it.each(["Google", "Facebook"] as const)("prevents %s email collisions without explicit linking", async provider => {
        const { sessions, tx, create } = fixture();
        await expect(sessions.open("access", "refresh", { ...proof, provider, link: undefined }))
            .rejects.toMatchObject({ statusCode: 409 });
        expect(tx.authIdentity.create).not.toHaveBeenCalled();
        expect(create).not.toHaveBeenCalled();
    });

    it("rejects revoked proof, a mismatched provider email and an identity owned by another account", async () => {
        const { sessions, tx, create, getVerifiedProfile } = fixture();
        getVerifiedProfile.mockResolvedValueOnce({ ...profile, email_verified: "false" });
        await expect(sessions.open("access", "refresh", proof)).rejects.toMatchObject({ statusCode: 401 });
        tx.$queryRaw.mockResolvedValueOnce([]);
        await expect(sessions.open("access", "refresh", proof)).rejects.toMatchObject({ statusCode: 401 });
        tx.authIdentity.findUnique.mockResolvedValueOnce({ userId: "another-user" });
        await expect(sessions.open("access", "refresh", proof)).rejects.toMatchObject({ statusCode: 409 });
        expect(tx.authIdentity.create).not.toHaveBeenCalled();
        expect(create).not.toHaveBeenCalled();
    });

    it("rejects linking from a session without recent authentication", async () => {
        const { sessions, data } = fixture();
        await expect(sessions.authorizeLink("access")).rejects.toMatchObject({ statusCode: 403 });
        expect(data.$transaction).not.toHaveBeenCalled();
    });
});
