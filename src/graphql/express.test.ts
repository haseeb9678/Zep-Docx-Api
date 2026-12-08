import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createServer, type Server } from "node:http";

import app from "../app.js";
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
