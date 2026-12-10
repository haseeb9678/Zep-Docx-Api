import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createServer, type Server } from "node:http";
import { enforceAccountCodeRequestLimit, enforceAuthOtpResendRateLimit } from "../common/rate-limit/auth.rate-limit.js";

import app from "../app.js";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { initializeGraphQL } from "./express.js";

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

    it("allows the configured frontend and rejects untrusted preflights with 403", async () => {
        const preflight = (origin: string) => fetch(`${baseUrl}/graphql`, {
            method: "OPTIONS",
            headers: { origin, "access-control-request-method": "POST", "access-control-request-headers": "content-type" },
        });
        const [allowed, denied] = await Promise.all([
            preflight(env.CLIENT_URL), preflight("https://untrusted-origin.example.test"),
        ]);
        expect(allowed.status).toBe(204);
        expect(allowed.headers.get("access-control-allow-origin")).toBe(env.CLIENT_URL);
        expect(denied.status).toBe(403);
        expect(denied.headers.get("access-control-allow-origin")).toBeNull();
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
            fetch(`${baseUrl}/api/v1/contacts`),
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
