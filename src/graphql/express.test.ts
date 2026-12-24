import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createServer, type Server } from "node:http";

import app from "../app.js";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { initializeGraphQL } from "./express.js";

vi.mock("../config/env.js", async (importOriginal) => {
    const original = await importOriginal<typeof import("../config/env.js")>();
    return {
        ...original,
        env: original.envSchema.parse({
            NODE_ENV: "test",
            CLIENT_URL: "https://primary.example.test",
            CORS_ALLOWED_ORIGINS: "https://primary.example.test,https://angular.example.test",
            DATABASE_URL: "postgresql://test:test@127.0.0.1:5432/zep_test",
            COGNITO_USER_POOL_ID: "us-east-1_TestPool",
            COGNITO_CLIENT_ID: "TestClient",
            COGNITO_CLIENT_SECRET: "fixture-cognito-client-secret",
            COGNITO_RATE_LIMIT_KEY: "fixture-cognito-rate-limit-key-for-tests",
            EMAIL_PROVIDER: "none",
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
                }),
                "Protected GraphQL operation rejected"
            );
            expect(JSON.stringify(warnSpy.mock.calls)).not.toContain("not-a-jwt");
        } finally {
            warnSpy.mockRestore();
        }
    });

    it("skips session work only for a standalone public health operation with a bearer header", async () => {
        const { cognitoRuntime } = await import("../modules/auth/cognito-runtime.js");
        const authenticate = vi.spyOn(cognitoRuntime.sessions, "authenticate");
        try {
            const request = (query: string) => fetch(`${baseUrl}/graphql`, {
                method: "POST",
                headers: { "content-type": "application/json", authorization: "Bearer not-a-jwt" },
                body: JSON.stringify({ query }),
            }).then(response => response.json());

            await expect(request("query Health { status: health { success } }")).resolves.toMatchObject({
                data: { status: { success: true } },
            });
            expect(authenticate).not.toHaveBeenCalled();

            const protectedRequest = await request("query Mixed { health { success } healthAlias: workspaceRole }");
            expect(protectedRequest.errors[0].extensions.code).toBe("UNAUTHENTICATED");
            expect(authenticate).toHaveBeenCalledTimes(1);
        } finally {
            authenticate.mockRestore();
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
