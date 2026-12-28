import express from "express";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCognitoAuthRouter } from "./cognito-auth-router.js";
import { errorMiddleware } from "../../common/middleware/error.middleware.js";
import { AppError } from "../../common/errors/app.error.js";
import { createCognitoSocialAuth } from "./cognito-social.js";

const origin = "http://localhost:4200";
const user = {
    id: "fixture-user", email: "fixture@example.test", firstName: "Fixture", lastName: null,
    avatarUrl: null, role: "USER", status: "ACTIVE",
};

const close: (() => Promise<void>)[] = [];
afterEach(async () => { await Promise.all(close.splice(0).map(stop => stop())); });

async function fixture(social?: ReturnType<typeof createCognitoSocialAuth>) {
    const cognito = {
        signup: vi.fn(), confirmSignup: vi.fn(), login: vi.fn().mockResolvedValue({
            AuthenticationResult: { AccessToken: "fixture-access", RefreshToken: "fixture-refresh" },
        }),
    };
    const sessions = {
        open: vi.fn().mockResolvedValue({ user, expires: new Date(Date.now() + 60_000) }),
        refresh: vi.fn().mockResolvedValue({
            accessToken: "fixture-next-access", refreshToken: "fixture-next-refresh", user, expires: new Date(Date.now() + 60_000),
        }),
        authenticate: vi.fn().mockResolvedValue(user),
        logout: vi.fn(),
        authorizeLink: vi.fn().mockRejectedValue(new AppError("Sign in again.", 403, "FORBIDDEN")),
        requireSocialSchema: vi.fn(),
    };
    const limit = vi.fn();
    const provisionConfirmedSignup = vi.fn();
    const app = express();
    const options = { cognito, sessions, limit, provisionConfirmedSignup, social, sourceIp: () => "fixture-ip", trustedOrigins: [origin] };
    app.use("/api/auth", createCognitoAuthRouter(options as unknown as Parameters<typeof createCognitoAuthRouter>[0]));
    app.use(errorMiddleware);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => { server.once("listening", resolve); server.once("error", reject); });
    close.push(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/auth`;
    const post = (path: string, body: unknown, headers = {}) =>
        fetch(base + path, { method: "POST", body: JSON.stringify(body), headers: {
            "Content-Type": "application/json", Origin: origin, ...headers,
        } });
    return { base, post, cognito, sessions, limit, provisionConfirmedSignup };
}

describe("Cognito account HTTP boundary", () => {
    it("returns the linked account session contract without sending provider credentials in JSON", async () => {
        const proof = { accessToken: "fixture-access", refreshToken: "fixture-refresh", provider: "Google" as const,
            email: user.email, subject: "22222222-2222-4222-8222-222222222222",
            sessionFamily: "33333333-3333-4333-8333-333333333333",
            link: { userId: user.id, sessionId: "44444444-4444-4444-8444-444444444444" } };
        const finish = vi.fn(async (_cookie: string, _state: string, _code: string, consume: () => void) => {
            consume();
            return proof;
        });
        const social = { requireOrigin: vi.fn(), finish } as unknown as NonNullable<ReturnType<typeof createCognitoSocialAuth>>;
        const { post, sessions } = await fixture(social);
        const response = await post("/social/finish", { state: "a".repeat(43), code: "provider-code" },
            { Cookie: "__Host-zep-oauth=fixture-pending" });
        expect(response.status).toBe(200);
        expect(finish).toHaveBeenCalledExactlyOnceWith("fixture-pending", "a".repeat(43), "provider-code", expect.any(Function));
        expect(sessions.open).toHaveBeenCalledExactlyOnceWith(proof.accessToken, proof.refreshToken, proof);
        expect(response.headers.getSetCookie()).toEqual(expect.arrayContaining([
            expect.stringContaining("__Host-zep-refresh=fixture-refresh"),
            expect.stringMatching(/^__Host-zep-oauth=;/),
        ]));
        expect(await response.json()).toEqual({ accessToken: proof.accessToken, user, linked: true });
    });

    it("keeps the OAuth browser transaction private and requires existing-session proof for linking", async () => {
        const social = createCognitoSocialAuth({
            domain: "https://login.example.test", redirectUri: origin + "/auth/callback", providerList: "Google",
            clientId: "fixture", clientSecret: "fixture-secret", issuer: "https://issuer.example.test",
            trustedOrigins: [origin], development: true,
        });
        const { base, post, sessions } = await fixture(social);
        expect(await (await fetch(base + "/social/providers", { headers: { Origin: origin } })).json()).toEqual({ providers: ["Google"] });
        expect((await post("/social/start", { provider: "Google", link: true })).status).toBe(401);
        expect((await post("/social/start", { provider: "Google", link: true }, { Authorization: "Bearer fixture" })).status).toBe(403);
        expect(sessions.authorizeLink).toHaveBeenCalledExactlyOnceWith("fixture");
        expect((await post("/social/start", { provider: "Google" }, { Origin: "https://other.example.test" })).status).toBe(403);
        sessions.requireSocialSchema.mockRejectedValueOnce(
            new AppError("Social sign-in requires its database schema update.", 503, "SERVICE_UNAVAILABLE"),
        );
        const unavailable = await post("/social/start", { provider: "Google" });
        expect(unavailable.status).toBe(503);
        expect(unavailable.headers.getSetCookie()).toEqual([]);
        const started = await post("/social/start", { provider: "Google" });
        expect(started.status).toBe(200);
        const transaction = started.headers.getSetCookie()[0];
        expect(transaction).toMatch(/__Host-zep-oauth=.*Max-Age=300;.*Path=\/;.*HttpOnly; Secure; SameSite=None/);
        const state = new URL((await started.json()).authorizationUrl).searchParams.get("state");
        const mismatch = await post("/social/finish", { state: "z".repeat(43), code: "fixture-code" },
            { Cookie: transaction.split(";")[0] });
        expect(mismatch.status).toBe(401);
        expect(mismatch.headers.getSetCookie()).toEqual([]);
        const denied = await post("/social/finish", { state }, { Cookie: transaction.split(";")[0] });
        expect(denied.status).toBe(401);
        expect(denied.headers.getSetCookie()[0]).toMatch(/^__Host-zep-oauth=;/);
        expect(sessions.open).not.toHaveBeenCalled();
    });

    it("provisions after successful email confirmation without opening a session", async () => {
        const { post, cognito, sessions, provisionConfirmedSignup } = await fixture();
        const response = await post("/confirm-signup", { email: user.email, code: "123456" });
        expect(response.status).toBe(204);
        expect(cognito.confirmSignup).toHaveBeenCalledExactlyOnceWith(user.email, "123456");
        expect(provisionConfirmedSignup).toHaveBeenCalledExactlyOnceWith(user.email);
        expect(cognito.confirmSignup.mock.invocationCallOrder[0]).toBeLessThan(
            provisionConfirmedSignup.mock.invocationCallOrder[0],
        );
        expect(sessions.open).not.toHaveBeenCalled();
        expect(response.headers.getSetCookie()).toEqual([]);
    });

    it("keeps invalid and already-used codes from provisioning accounts", async () => {
        const { post, cognito, provisionConfirmedSignup } = await fixture();
        cognito.confirmSignup.mockRejectedValue(new AppError("Invalid code.", 400, "AUTH_CODE_INVALID"));
        expect((await post("/confirm-signup", { email: user.email, code: "123456" })).status).toBe(400);
        expect(provisionConfirmedSignup).not.toHaveBeenCalled();
    });

    it("directs users to login when the post-confirmation database write fails", async () => {
        const { post, provisionConfirmedSignup } = await fixture();
        provisionConfirmedSignup.mockRejectedValue(new Error("database details"));
        const confirmation = await post("/confirm-signup", { email: user.email, code: "123456" });
        expect(confirmation.status).toBe(503);
        expect((await confirmation.json()).message).toMatch(/Sign in to finish/);
        expect(confirmation.headers.getSetCookie()).toEqual([]);
        expect((await post("/login", { email: user.email, password: "fixture" })).status).toBe(200);
    });

    it("issues no application session when login provisioning fails", async () => {
        const { post, sessions } = await fixture();
        sessions.open.mockRejectedValue(new AppError("Account provisioning could not be completed.", 409, "CONFLICT"));
        const login = await post("/login", { email: user.email, password: "fixture" });
        expect(login.status).toBe(409);
        expect(login.headers.getSetCookie()).toEqual([]);
    });
    it("blocks untrusted origins and invalid inputs before the account provider runs", async () => {
        const { post, cognito, limit } = await fixture();
        const input = { email: user.email, firstName: user.firstName, password: "FixturePassword!1" };
        expect((await post("/signup", input, { Origin: "https://untrusted.example.test" })).status).toBe(403);
        expect((await post("/signup", { ...input, role: "SUPER_ADMIN" })).status).toBe(400);
        expect(cognito.signup).not.toHaveBeenCalled();
        expect(limit).not.toHaveBeenCalled();
    });

    it("keeps refresh credentials in Secure HttpOnly cookies on login and rotation", async () => {
        const { post, sessions } = await fixture();
        const login = await post("/login", { email: user.email, password: "FixturePassword!1" });
        expect(login.status).toBe(200);
        expect(login.headers.getSetCookie()[0]).toMatch(/__Host-zep-refresh=fixture-refresh;.*Path=\/;.*HttpOnly; Secure; SameSite=None/);
        expect(await login.json()).toEqual({ accessToken: "fixture-access", user });
        const refresh = await post("/refresh", {}, { Cookie: "__Host-zep-refresh=fixture-refresh" });
        expect(refresh.status).toBe(200);
        expect(refresh.headers.getSetCookie()[0]).toContain("__Host-zep-refresh=fixture-next-refresh");
        expect(await refresh.json()).toEqual({ accessToken: "fixture-next-access", user });
        expect(sessions.refresh).toHaveBeenCalledExactlyOnceWith("fixture-refresh");
    });

    it("returns all relevant validation errors before contacting Cognito", async () => {
        const { post, cognito } = await fixture();
        const response = await post("/signup", { email: "invalid", firstName: "Fixture", password: "abc" });
        expect(response.status).toBe(400);
        expect((await response.json()).error.details).toEqual([
            { field: "email", message: "Enter a valid email address." },
            { field: "password", message: "Use at least 15 characters." },
            { field: "password", message: "Add an uppercase letter." },
            { field: "password", message: "Add a number." },
            { field: "password", message: "Add a supported special character." },
            { field: "lastName", message: "Enter your last name." },
        ]);
        expect(cognito.signup).not.toHaveBeenCalled();
    });

    it.each([undefined, "", "   "])("identifies a missing last name before contacting Cognito (%j)", async lastName => {
        const { post, cognito, limit } = await fixture();
        const response = await post("/signup", {
            email: user.email, firstName: "Fixture", lastName, password: "FixturePassword!123",
        });
        expect(response.status).toBe(400);
        expect((await response.json()).error.details).toEqual([{ field: "lastName", message: "Enter your last name." }]);
        expect(cognito.signup).not.toHaveBeenCalled();
        expect(limit).not.toHaveBeenCalled();
    });

    it("accepts both required names and forwards them to Cognito", async () => {
        const { post, cognito } = await fixture();
        const response = await post("/signup", {
            email: user.email, firstName: "Fixture", lastName: "User", password: "FixturePassword!123",
        });
        expect(response.status).toBe(202);
        expect(cognito.signup).toHaveBeenCalledWith(user.email, "FixturePassword!123", { givenName: "Fixture", familyName: "User" });
    });

    it("returns an email conflict rather than a verification response for duplicate signup", async () => {
        const { post, cognito } = await fixture();
        const message = "An account already exists with this email. Log in or reset your password.";
        cognito.signup.mockRejectedValueOnce(new AppError(message, 409, "CONFLICT", [{ field: "email", message }]));
        const response = await post("/signup", {
            email: user.email, firstName: "Fixture", lastName: "User", password: "FixturePassword!123",
        });
        expect(response.status).toBe(409);
        expect(await response.json()).toEqual({ success: false, message, error: { code: "CONFLICT", details: [{ field: "email", message }] } });
    });

    it("preserves safe Cognito field details in signup HTTP responses", async () => {
        const { post, cognito } = await fixture();
        const details = [{ field: "email", message: "Enter a valid email address." }];
        cognito.signup.mockRejectedValueOnce(new AppError("Check the highlighted signup fields.", 400, "BAD_USER_INPUT", details));
        const response = await post("/signup", {
            email: user.email, firstName: "Fixture", lastName: "User", password: "FixturePassword!123",
        });
        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({
            message: "Check the highlighted signup fields.", error: { code: "BAD_USER_INPUT", details },
        });
    });

    it("keeps short existing passwords eligible for login and returns retry metadata", async () => {
        const { post, cognito, limit } = await fixture();
        const input = { email: user.email, password: "short" };
        expect((await post("/login", input)).status).toBe(200);
        expect(cognito.login).toHaveBeenCalledWith(user.email, input.password);
        limit.mockRejectedValueOnce(new AppError("Too many attempts.", 429, "TOO_MANY_REQUESTS", { retryAfterSeconds: 22 }));
        const response = await post("/login", input);
        expect(response.status).toBe(429);
        expect((await response.json()).error.details).toEqual({ retryAfterSeconds: 22 });
    });

    it("requires a bearer token for the current account and clears cookies at logout", async () => {
        const { base, post, sessions } = await fixture();
        expect((await fetch(base + "/me")).status).toBe(401);
        const profile = await fetch(base + "/me", { headers: { Authorization: "Bearer fixture-access" } });
        expect(await profile.json()).toEqual({ user });
        const logout = await post("/logout", {}, { Cookie: "__Host-zep-refresh=fixture-refresh" });
        expect(logout.status).toBe(204);
        expect(logout.headers.getSetCookie()[0]).toMatch(/^__Host-zep-refresh=;/);
        expect(sessions.logout).toHaveBeenCalledExactlyOnceWith("fixture-refresh", undefined);
    });
});
