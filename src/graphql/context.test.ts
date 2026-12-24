import type { Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "../common/errors/app.error.js";
import { createContext } from "./context.js";

const { authenticate } = vi.hoisted(() => ({ authenticate: vi.fn() }));
vi.mock("../modules/auth/cognito-runtime.js", () => ({ cognitoRuntime: { sessions: { authenticate } } }));

const context = (authorization?: string) => createContext({
    req: { get: () => authorization } as unknown as Request,
    res: {} as Response,
});

describe("GraphQL Cognito authentication", () => {
    beforeEach(() => authenticate.mockReset());

    it("keeps anonymous and malformed credentials out of session lookup", async () => {
        await expect(context()).resolves.toMatchObject({ user: null, authenticationFailure: { reason: "authorization_header_missing" } });
        await expect(context("Basic value")).resolves.toMatchObject({ user: null, authenticationFailure: { reason: "authorization_header_malformed" } });
        expect(authenticate).not.toHaveBeenCalled();
    });

    it("uses the application session and role resolved by the Cognito service", async () => {
        authenticate.mockResolvedValue({ id: "app-user", role: "ADMIN", sessionId: "app-session" });
        await expect(context("Bearer fixture")).resolves.toMatchObject({
            user: { id: "app-user", role: "ADMIN", sessionId: "app-session" }, authenticationFailure: null,
        });
        expect(authenticate).toHaveBeenCalledWith("fixture");
    });

    it("denies a rejected or revoked session and propagates database errors", async () => {
        authenticate.mockRejectedValueOnce(new AppError("Invalid session.", 401, "UNAUTHENTICATED"));
        await expect(context("Bearer fixture")).resolves.toMatchObject({
            user: null, authenticationFailure: { reason: "access_token_rejected" },
        });
        authenticate.mockRejectedValueOnce(new Error("fixture database failure"));
        await expect(context("Bearer fixture")).rejects.toThrow("fixture database failure");
    });
});