import { describe, expect, it, vi } from "vitest";
import { provisionCognitoAccount } from "./cognito-account.js";

const identity = {
    issuer: "https://cognito-idp.us-east-1.amazonaws.com/us-east-1_Fixture",
    subject: "833f6ac9-a2d0-763d-c49d-e82d895b3d0e",
    username: "cognito-username",
    sessionFamily: "cognito-session",
};
const attributes = {
    sub: identity.subject,
    email: "Fixture@example.test",
    email_verified: "true",
    given_name: "Fixture",
    family_name: "User",
    role: "SUPER_ADMIN",
};
const user = { id: "application-user-id", status: "ACTIVE", emailVerifiedAt: new Date() };

function fixture() {
    const transaction = {
        authIdentity: {
            findUnique: vi.fn().mockResolvedValue(null),
            create: vi.fn().mockResolvedValue({ user }),
        },
        user: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const database = {
        authIdentity: { findUnique: vi.fn().mockResolvedValue(null) },
        $transaction: vi.fn(async callback => callback(transaction)),
    };
    return {
        transact: (profile: unknown = attributes) => provisionCognitoAccount(
            database as unknown as Parameters<typeof provisionCognitoAccount>[0], identity, profile,
        ),
        database,
        transaction,
    };
}

describe("Cognito account provisioning", () => {
    it("creates an ordinary user and a pool-scoped identity atomically without credentials", async () => {
        const { transact, transaction } = fixture();
        await expect(transact()).resolves.toBe(user);
        expect(transaction.authIdentity.create).toHaveBeenCalledExactlyOnceWith({
            data: {
                provider: "COGNITO",
                provider_subject: `${identity.issuer}#${identity.subject}`,
                user: { create: {
                    email: "fixture@example.test", firstName: "Fixture", lastName: "User",
                    emailVerifiedAt: expect.any(Date), role: "USER", status: "ACTIVE",
                } },
            },
            select: { user: true },
        });
    });

    it("requires the verified email and exact Cognito subject before accessing the database", async () => {
        const { transact, database } = fixture();
        await expect(transact({ ...attributes, sub: "another-subject" })).rejects.toMatchObject({ statusCode: 403 });
        await expect(transact({ ...attributes, email_verified: "false" })).rejects.toMatchObject({ statusCode: 403 });
        expect(database.$transaction).not.toHaveBeenCalled();
    });

    it("preserves an existing mapping and rejects an unavailable application profile", async () => {
        const { transact, transaction } = fixture();
        transaction.authIdentity.findUnique.mockResolvedValueOnce({ user })
            .mockResolvedValueOnce({ user: { ...user, emailVerifiedAt: null } })
            .mockResolvedValueOnce({ user: { ...user, status: "SUSPENDED" } });
        await expect(transact()).resolves.toBe(user);
        await expect(transact()).rejects.toMatchObject({ statusCode: 403 });
        await expect(transact()).rejects.toMatchObject({ statusCode: 403 });
        expect(transaction.authIdentity.findUnique).toHaveBeenCalledWith({
            where: { provider_provider_subject: {
                provider: "COGNITO", provider_subject: `${identity.issuer}#${identity.subject}`,
            } },
            select: { user: true },
        });
        expect(transaction.authIdentity.create).not.toHaveBeenCalled();
    });

    it("reports an email conflict without linking the account", async () => {
        const { transact, transaction } = fixture();
        transaction.user.findFirst.mockResolvedValue({ id: "unrelated-user-id" });
        await expect(transact()).rejects.toMatchObject({ statusCode: 409 });
        expect(transaction.user.findFirst).toHaveBeenCalledWith({
            where: { email: { equals: "fixture@example.test", mode: "insensitive" } },
            select: { id: true },
        });
        expect(transaction.authIdentity.create).not.toHaveBeenCalled();
    });

    it("reuses a concurrent winner seen before attempting the insert", async () => {
        const { transact, transaction } = fixture();
        transaction.user.findFirst.mockResolvedValue({ id: user.id });
        transaction.authIdentity.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ user });
        await expect(transact()).resolves.toBe(user);
        expect(transaction.authIdentity.create).not.toHaveBeenCalled();
    });

    it("accepts a unique-constraint race only if the exact identity now exists", async () => {
        const { transact, database, transaction } = fixture();
        transaction.authIdentity.create.mockRejectedValue({ code: "P2002" });
        database.authIdentity.findUnique.mockResolvedValueOnce({ user });
        await expect(transact()).resolves.toBe(user);
        await expect(transact()).rejects.toMatchObject({ statusCode: 409 });
    });
});
