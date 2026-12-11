import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createServer, type Server } from "node:http";
import { enforceAccountCodeRequestLimit, enforceAuthOtpResendRateLimit } from "../common/rate-limit/auth.rate-limit.js";
import { hashPassword } from "../common/security/password.js";
import { generateOAuthState, hashRefreshToken } from "../common/security/token.js";
import { authRepository } from "../modules/auth/auth.repository.js";
import { authService } from "../modules/auth/auth.service.js";

import app from "../app.js";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { initializeGraphQL } from "./express.js";

vi.mock("../config/env.js", async (importOriginal) => {
    const { envSchema, parseFrontendOrigin } = await importOriginal<typeof import("../config/env.js")>();
    return {
        parseFrontendOrigin,
        env: envSchema.parse({
            NODE_ENV: "test",
            CLIENT_URL: "https://primary.example.test",
            CORS_ALLOWED_ORIGINS: "https://primary.example.test,https://angular.example.test",
            TRUSTED_FRONTEND_ORIGINS: "https://oauth.example.test",
            DATABASE_URL: "postgresql://test:test@127.0.0.1:5432/zep_test",
            JWT_SECRET: "a".repeat(128),
            COOKIE_SAMESITE: "none",
            COOKIE_SECURE: "true",
            EMAIL_PROVIDER: "none",
            GITHUB_CLIENT_ID: "fixture-id",
            GITHUB_CLIENT_SECRET: "fixture-secret",
            GITHUB_REDIRECT_URI: "https://api.example.test/auth/github/callback",
        }),
    };
});

const angularOrigin = "https://angular.example.test";

describe("Express deployment application", () => {
    let server: Server;
    let baseUrl: string;

    beforeAll(async () => {
        await initializeGraphQL();
        server = createServer(app);
        await new Promise<void>((resolve, reject) => {
            server.once("error", reject);
            server.listen(0, "127.0.0.1", resolve);
        });
        const address = server.address();
        if (!address || typeof address === "string") {
            throw new Error("Test HTTP server did not bind to a TCP port");
        }
        baseUrl = `http://127.0.0.1:${address.port}`;
    });

    afterAll(async () => {
        const apollo = await initializeGraphQL();
        await apollo.stop();
        await new Promise<void>((resolve, reject) => {
            server.close((error) => error ? reject(error) : resolve());
        });
    });

    it("serves the homepage, health route, and GraphQL from the exported app", async () => {
        const [home, health, graphql] = await Promise.all([
            fetch(`${baseUrl}/`),
            fetch(`${baseUrl}/health`),
            fetch(`${baseUrl}/graphql`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                    query: "query { health { success message uptime timestamp } }",
                }),
            }),
        ]);
        const result = await graphql.json() as {
            data?: { health?: { success?: boolean } };
        };

        expect(home.status).toBe(200);
        expect(home.headers.get("content-security-policy")).toBeTruthy();
        expect(home.headers.get("cross-origin-opener-policy")).toBe("same-origin");
        expect(home.headers.get("x-content-type-options")).toBe("nosniff");
        expect(home.headers.get("x-powered-by")).toBeNull();
        expect(health.status).toBe(200);
        expect(health.headers.has("content-security-policy")).toBe(true);
        expect(health.headers.get("access-control-allow-origin")).toBeNull();
        expect(health.headers.get("vary")).toBe("Origin");
        expect(graphql.status).toBe(200);
        expect(result.data?.health?.success).toBe(true);
    });

    it("logs why a protected GraphQL operation has no authenticated user", async () => {
        const warnSpy = vi.spyOn(logger, "warn");

        try {
            const response = await fetch(`${baseUrl}/graphql`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                    query: "query Me { me { id } }",
                    operationName: "Me",
                }),
            });
            const body = await response.json() as {
                errors?: Array<{ message: string }>;
            };

            expect(body.errors?.[0]?.message).toBe("Authentication required");
            expect(JSON.stringify(body)).not.toContain("authorization_header_missing");
            expect(warnSpy).toHaveBeenCalledWith(
                expect.objectContaining({
                    requestId: expect.any(String),
                    operationName: "Me",
                    authenticationFailureReason: "authorization_header_missing",
                }),
                "Protected GraphQL operation rejected"
            );

            const invalidTokenResponse = await fetch(`${baseUrl}/graphql`, {
                method: "POST",
                headers: {
                    "content-type": "application/json",
                    authorization: "Bearer not-a-jwt",
                },
                body: JSON.stringify({
                    query: "query Me { me { id } }",
                    operationName: "Me",
                }),
            });
            await invalidTokenResponse.json();

            expect(warnSpy).toHaveBeenCalledWith(
                expect.objectContaining({
                    operationName: "Me",
                    authenticationFailureReason: "access_token_rejected",
                    tokenValidationErrorName: expect.any(String),
                }),
                "Protected GraphQL operation rejected"
            );
            expect(JSON.stringify(warnSpy.mock.calls)).not.toContain("not-a-jwt");
        } finally {
            warnSpy.mockRestore();
        }
    });

    it.each(["/graphql", "/api/v1/signing/submit"])("preflights multiple origins for %s", async (path) => {
        const preflight = (origin: string) => fetch(`${baseUrl}${path}`, {
            method: "OPTIONS",
            headers: {
                origin,
                "access-control-request-method": "POST",
                "access-control-request-headers": "content-type, authorization, idempotency-key, x-signing-credential",
            },
        });
        for (const origin of [env.CLIENT_URL, angularOrigin]) {
            const allowed = await preflight(origin);
            expect(allowed.status).toBe(204);
            expect(allowed.headers.get("access-control-allow-origin")).toBe(origin);
            expect(allowed.headers.get("access-control-allow-credentials")).toBe("true");
            expect(allowed.headers.get("access-control-allow-headers")?.split(",")).toEqual(expect.arrayContaining([
                "Authorization", "Content-Type", "Idempotency-Key", "X-Signing-Credential", "Apollo-Require-Preflight", "X-Apollo-Operation-Name",
            ]));
            expect(allowed.headers.get("access-control-allow-methods")).toBe("GET,POST,PUT,PATCH,DELETE,OPTIONS");
            expect(allowed.headers.get("access-control-max-age")).toBe("300");
            expect(allowed.headers.get("vary")).toBe("Origin");
        }
    });

    it.each(["https://untrusted.example.test", `${angularOrigin}.lookalike.test`, "https://oauth.example.test", "null", "*"])(
        "rejects preflights from %s without granting CORS permission", async (origin) => {
            const denied = await fetch(`${baseUrl}/graphql`, {
                method: "OPTIONS", headers: { origin, "access-control-request-method": "POST" },
            });
            expect(denied.status).toBe(403);
            expect(denied.headers.get("access-control-allow-origin")).toBeNull();
            expect(denied.headers.get("access-control-allow-credentials")).toBeNull();
            expect(denied.headers.get("vary")).toBe("Origin");
        }
    );

    it("signs in and rotates a real refresh cookie across allowed origins with isolated persistence", async () => {
        const now = new Date();
        const user = {
            id: "cors-user", email: "cors-login@example.test", firstName: "Test", lastName: null, avatarUrl: null,
            status: "ACTIVE" as const, role: "USER" as const, emailVerifiedAt: now, lastLoginAt: null, createdAt: now, updatedAt: now,
        };
        const password = "fixture-sign-in-password";
        const passwordHash = await hashPassword(password);
        const findUser = vi.spyOn(authRepository, "findUserByEmail").mockResolvedValue(user);
        const identity = vi.spyOn(authRepository, "findLocalIdentity").mockResolvedValue({
            id: "cors-identity", password_hash: passwordHash,
        });
        const knownDevice = vi.spyOn(authRepository, "hasKnownDevice").mockResolvedValue(true);
        const lastLogin = vi.spyOn(authRepository, "updateLastLogin").mockResolvedValue(user);
        const createSession = vi.spyOn(authRepository, "createSession").mockImplementation(async (input) => ({
            id: "cors-session", userId: input.userId, refresh_token_hash: input.refreshTokenHash, emailJobId: null,
            expires_at: input.expiresAt, absolute_expires_at: input.absoluteExpiresAt, revoked_at: null,
            ip_address: input.ipAddress ?? null, user_agent: input.userAgent ?? null, created_at: now, updated_at: now,
        }));
        const rotate = vi.spyOn(authRepository, "rotateRefreshToken").mockResolvedValue({
            replayed: false, invalid: false, sessionId: "cors-session", user,
        });
        const refreshQuery = JSON.stringify({ query: "mutation { refreshToken { accessToken } }" });
        const post = (origin: string, body: string, headers: Record<string, string> = {}) => fetch(`${baseUrl}/graphql`, {
            method: "POST", headers: { origin, "content-type": "application/json", ...headers }, body,
        });
        try {
            const login = await post(env.CLIENT_URL, JSON.stringify({
                query: "mutation SignIn($input: LoginInput!) { signIn(input: $input) { session { accessToken } } }",
                variables: { input: { email: user.email, password } },
            }));
            expect(await login.json()).toMatchObject({ data: { signIn: { session: { accessToken: expect.any(String) } } } });
            const issued = login.headers.getSetCookie()[0];
            expect(issued).toMatch(/HttpOnly; Expires=.+; Path=\/; SameSite=None; Secure/);
            const cookie = issued.split(";")[0];
            const denied = await post("https://untrusted.example.test", refreshQuery, { cookie });
            expect(denied.status).toBe(403);
            expect(denied.headers.get("access-control-allow-origin")).toBeNull();
            expect(denied.headers.get("access-control-allow-credentials")).toBeNull();
            expect(denied.headers.getSetCookie()).toEqual([]);
            expect(rotate).not.toHaveBeenCalled();

            const simple = await post(angularOrigin, refreshQuery, { cookie, "content-type": "text/plain" });
            expect(simple.status).toBe(400);
            expect(await simple.json()).toMatchObject({
                errors: [expect.objectContaining({ message: expect.stringContaining("Cross-Site Request Forgery") })],
            });
            const missingCookie = await post(angularOrigin, refreshQuery);
            expect(await missingCookie.json()).toMatchObject({
                errors: [expect.objectContaining({ extensions: expect.objectContaining({ code: "UNAUTHENTICATED" }) })],
            });
            expect(rotate).not.toHaveBeenCalled();

            const refreshed = await post(angularOrigin, refreshQuery, { cookie });
            expect(await refreshed.json()).toMatchObject({ data: { refreshToken: { accessToken: expect.any(String) } } });
            expect(refreshed.headers.get("access-control-allow-origin")).toBe(angularOrigin);
            expect(refreshed.headers.get("access-control-allow-credentials")).toBe("true");
            expect(refreshed.headers.getSetCookie()[0].split(";")[0]).not.toBe(cookie);
            expect(rotate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
                oldTokenHash: hashRefreshToken(cookie.slice(env.COOKIE_NAME.length + 1)),
                newTokenHash: expect.any(String),
            }));
        } finally {
            for (const spy of [findUser, identity, knownDevice, lastLogin, createSession, rotate]) spy.mockRestore();
        }
    });

    it("uses the separate OAuth return list and still requires signed provider state", async () => {
        const localFetch = fetch;
        const providerFetch = vi.fn(async (url: string) => {
            if (url === "https://github.com/login/oauth/access_token") return Response.json({ access_token: "fixture-token" });
            if (url === "https://api.github.com/user") return Response.json({ id: 1, email: "oauth@example.test", login: "fixture" });
            throw new Error("Unexpected provider request");
        });
        vi.stubGlobal("fetch", providerFetch);
        const authenticate = vi.spyOn(authService, "authenticateOAuth").mockResolvedValue({
            accessToken: "fixture-access", emailDeliveryStatus: "NOT_SENT",
            user: {
                id: "oauth-user", email: "oauth@example.test", firstName: "Test", lastName: null, avatarUrl: null,
                role: "USER", status: "ACTIVE", emailVerified: true,
            },
        });
        try {
            const callback = (returnTo: string, state: string) => localFetch(
                `${baseUrl}/auth/github/callback?${new URLSearchParams({ returnTo, code: "fixture-code", state })}`,
                { redirect: "manual" },
            );
            const invalid = await callback("https://oauth.example.test", "invalid-state");
            expect(invalid.headers.get("location")).toBeNull();
            expect(providerFetch).not.toHaveBeenCalled();
            expect(authenticate).not.toHaveBeenCalled();

            const state = await generateOAuthState("github");
            for (const [returnTo, destination] of [
                [angularOrigin, env.CLIENT_URL],
                ["https://oauth.example.test.lookalike.test", env.CLIENT_URL],
                ["https://oauth.example.test/extra", env.CLIENT_URL],
                ["https://OAUTH.example.test:443/", "https://oauth.example.test"],
            ]) {
                const response = await callback(returnTo, state);
                expect(response.status).toBe(302);
                expect(response.headers.get("location")).toBe(`${destination}/oauth/callback?status=success`);
            }
        } finally {
            authenticate.mockRestore();
            vi.unstubAllGlobals();
        }
    });

    it("logs an email workflow request before auth without logging the request body", async () => {
        const info = vi.spyOn(logger, "info");
        try {
            const response = await fetch(`${baseUrl}/graphql`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ query: "mutation SensitiveAliasFixture { requestEmailVerificationCode }" }),
            });
            const result = await response.json() as { errors?: Array<{ extensions?: { code?: string } }> };
            expect(result.errors?.[0]?.extensions?.code).toBe("UNAUTHENTICATED");
            expect(info).toHaveBeenCalledWith(expect.objectContaining({
                eventName: "email.request.received", workflows: ["requestEmailVerificationCode"],
            }), "GraphQL email workflow requested");
        } finally {
            info.mockRestore();
        }
    });

    it.each([
        {
            query: "mutation ResetCode($email: String!) { requestPasswordResetCode(email: $email) }",
            variables: { email: "cooldown-probe@example.test" },
            seed: () => enforceAccountCodeRequestLimit("198.51.100.90", "cooldown-probe@example.test", "reset"),
        },
        {
            query: "mutation ResendCode($id: ID!) { resendAuthOtp(challengeId: $id) { challengeId } }",
            variables: { id: "86a1c515-9a3d-447a-98bf-f8dcfe3577c0" },
            seed: () => enforceAuthOtpResendRateLimit("198.51.100.91", "86a1c515-9a3d-447a-98bf-f8dcfe3577c0"),
        },
    ])("returns the real cooldown for a rate-limited authentication request", async ({ query, variables, seed }) => {
        await seed();
        const response = await fetch(`${baseUrl}/graphql`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ query, variables }),
        });
        const body = await response.json();
        const extensions = body.errors?.[0]?.extensions;
        expect(extensions).toMatchObject({ code: "TOO_MANY_REQUESTS", statusCode: 429 });
        expect(extensions.details.retryAfterSeconds).toBeGreaterThan(0);
        expect(extensions.details.retryAfterSeconds).toBeLessThanOrEqual(60);
    });

    it("requires authentication for template preparation and personal contacts on both transports", async () => {
        const id = "10000000-0000-4000-8000-000000000002";
        const [contacts, template, graphql] = await Promise.all([
            fetch(`${baseUrl}/api/v1/contacts`, { headers: { origin: angularOrigin } }),
            fetch(`${baseUrl}/api/v1/templates/${id}/preparation`),
            fetch(`${baseUrl}/graphql`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                    query: "query Workflows($id: ID!) { myContacts { items { id } } templatePreparation(id: $id) { template { id } } }",
                    variables: { id },
                }),
            }),
        ]);
        expect(contacts.status).toBe(401);
        expect(contacts.headers.get("access-control-allow-origin")).toBe(angularOrigin);
        expect(contacts.headers.get("access-control-expose-headers")?.split(",")).toEqual(expect.arrayContaining([
            "X-Request-Id", "RateLimit", "RateLimit-Policy", "Retry-After", "Content-Disposition",
        ]));
        expect(template.status).toBe(401);
        const response = await graphql.json();
        expect(response.errors[0].extensions.code).toBe("UNAUTHENTICATED");
    });

    it("requires authentication on both Phase 2 REST resources", async () => {
        const [envelopes, upload] = await Promise.all([
            fetch(`${baseUrl}/api/v1/envelopes`),
            fetch(`${baseUrl}/api/v1/files/uploads`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({}),
            }),
        ]);
        const [envelopeBody, fileBody] = await Promise.all([
            envelopes.json() as Promise<{ error?: { code?: string } }>,
            upload.json() as Promise<{ error?: { code?: string } }>,
        ]);

        expect(envelopes.status).toBe(401);
        expect(upload.status).toBe(401);
        expect(envelopeBody.error?.code).toBe("UNAUTHENTICATED");
        expect(fileBody.error?.code).toBe("UNAUTHENTICATED");
    });
});
