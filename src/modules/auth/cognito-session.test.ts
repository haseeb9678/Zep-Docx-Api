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
