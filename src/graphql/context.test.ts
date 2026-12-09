import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";

const mocks = vi.hoisted(() => ({
    verifyAccessToken: vi.fn(),
    findUser: vi.fn(),
    findSession: vi.fn(),
}));

vi.mock("../common/security/token.js", () => ({
    AccessTokenVerificationError: class AccessTokenVerificationError extends Error {},
    verifyAccessToken: mocks.verifyAccessToken,
}));
vi.mock("../infrastructure/database/prisma.js", () => ({
    prisma: {
        user: { findUnique: mocks.findUser },
        authSession: { findUnique: mocks.findSession },
    },
}));
vi.mock("./loaders.js", () => ({ createGraphQLLoaders: vi.fn(() => ({})) }));

import { createContext } from "./context.js";

const userId = "e87ea492-6763-4f72-a772-8ec209a68aaa";
const sessionId = "b9c9b5b4-7a69-44ec-8070-c7e58d991fa4";
const ip = "198.51.100.40";
const request = {
    id: "request-id",
    ip,
    socket: { remoteAddress: ip },
    get: (name: string) => name.toLowerCase() === "authorization" ? "Bearer valid-token" : undefined,
} as unknown as Request;
const response = {} as Response;

beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyAccessToken.mockResolvedValue({ userId, sessionId });
    mocks.findUser.mockResolvedValue({
        id: userId,
        role: "USER",
        status: "ACTIVE",
        emailVerifiedAt: null,
    });
    mocks.findSession.mockResolvedValue({
        id: sessionId,
        userId,
        revoked_at: null,
        absolute_expires_at: new Date(Date.now() + 60_000),
        expires_at: new Date(Date.now() + 30_000),
    });
});

describe("GraphQL authentication context", () => {
    it("keeps a valid unverified session available only as an unverified identity", async () => {
        const context = await createContext({ req: request, res: response });

        expect(context.user).toBeNull();
        expect(context.unverifiedUser).toEqual({ id: userId, role: "USER", sessionId });
        expect(context.authenticationFailure).toEqual({ reason: "email_unverified" });
        expect(mocks.findSession).toHaveBeenCalledOnce();
    });

    it("returns verified accounts as normal authenticated users", async () => {
        mocks.findUser.mockResolvedValue({
            id: userId,
            role: "USER",
            status: "ACTIVE",
            emailVerifiedAt: new Date(),
        });

        const context = await createContext({ req: request, res: response });

        expect(context.user).toEqual({ id: userId, role: "USER", sessionId });
        expect(context.unverifiedUser).toBeNull();
        expect(context.authenticationFailure).toBeNull();
    });
});
