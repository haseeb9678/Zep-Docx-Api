import { createHash } from "node:crypto";
import type { APIGatewayProxyEventV2, Context } from "aws-lambda";
import { SignJWT } from "jose";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { hashRefreshToken } from "./common/security/token.js";
import { env } from "./config/env.js";
import { initializeGraphQL } from "./graphql/express.js";
import { prisma } from "./infrastructure/database/prisma.js";
import { handleJob } from "./infrastructure/jobs/job-handlers.js";
import { createLambdaHandler } from "./lambda.js";
import fullApplication from "./app.js";
import { authRepository } from "./modules/auth/auth.repository.js";
import { authService } from "./modules/auth/auth.service.js";

vi.mock("./config/env.js", async (importOriginal) => {
    const original = await importOriginal<typeof import("./config/env.js")>();
    return {
        ...original,
        env: original.envSchema.parse({
            NODE_ENV: "test",
            DATABASE_URL: "postgresql://fixture:fixture@127.0.0.1:1/zep_lambda_test",
            JWT_SECRET: "a".repeat(128),
            CLIENT_URL: "https://frontend.example.test",
            CORS_ALLOWED_ORIGINS: "https://frontend.example.test",
            COOKIE_SAMESITE: "none",
            COOKIE_SECURE: "true",
            TRUST_PROXY_HOPS: 0,
            EMAIL_PROVIDER: "none",
            JOB_PROVIDER: "qstash",
            PUBLIC_BACKEND_URL: "https://api.example.test",
            QSTASH_TOKEN: "fixture-transport",
            QSTASH_CURRENT_SIGNING_KEY: "fixture-current-key",
            QSTASH_NEXT_SIGNING_KEY: "fixture-next-key",
            GITHUB_CLIENT_ID: "fixture-id",
            GITHUB_CLIENT_SECRET: "fixture-oauth-secret",
            GITHUB_REDIRECT_URI: "https://api.example.test/auth/github/callback",
        }),
    };
});

vi.mock("./infrastructure/database/prisma.js", () => ({
    prisma: { user: { findUnique: vi.fn() }, authSession: { findUnique: vi.fn() } },
}));

vi.mock("./infrastructure/jobs/job-handlers.js", () => ({ handleJob: vi.fn() }));

const binary = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x0a, 0x00, 0xff]);
const handler = createLambdaHandler(fullApplication);

// The production API returns presigned PDF URLs. This fixture exercises the
// adapter's binary and multi-cookie response mapping without adding a live route.
vi.mock("./modules/health/health.routes.js", async (importOriginal) => {
    const { healthRouter } = await importOriginal<typeof import("./modules/health/health.routes.js")>();
    healthRouter.get("/adapter-fixture", (req, res) => {
        res.set("X-Fixture-Client-IP", req.ip ?? "");
        res.appendHeader("Set-Cookie", "one=1; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/");
        res.appendHeader("Set-Cookie", "two=2; HttpOnly; Path=/");
        res.type("application/pdf").send(binary);
    });
    return { healthRouter };
});

const sourceIp = "203.0.113.8";
const lambdaContext: Context = {
    awsRequestId: "lambda-request-fixture",
    callbackWaitsForEmptyEventLoop: true,
    functionName: "zep-docx-fixture",
    functionVersion: "$LATEST",
    invokedFunctionArn: "arn:aws:lambda:us-east-1:123456789012:function:zep-docx-fixture",
    logGroupName: "/aws/lambda/zep-docx-fixture",
    logStreamName: "fixture",
    memoryLimitInMB: "1024",
    getRemainingTimeInMillis: () => 29_000,
    done: () => undefined,
    fail: () => undefined,
    succeed: () => undefined,
};

async function invoke(
    method: string,
    path: string,
    options: Pick<APIGatewayProxyEventV2, "body" | "cookies" | "headers"> & {
        rawQueryString?: string;
        isBase64Encoded?: boolean;
    } = { headers: {} },
) {
    const event: APIGatewayProxyEventV2 = {
        version: "2.0",
        routeKey: "$default",
        rawPath: path,
        rawQueryString: options.rawQueryString ?? "",
        headers: { host: "api.example.test", "x-forwarded-proto": "https", ...options.headers },
        cookies: options.cookies,
        body: options.body,
        isBase64Encoded: options.isBase64Encoded ?? false,
        requestContext: {
            accountId: "123456789012",
            apiId: "api-fixture",
            domainName: "api.example.test",
            domainPrefix: "api",
            http: { method, path, protocol: "HTTP/1.1", sourceIp, userAgent: "lambda-fixture" },
            requestId: "gateway-request-fixture",
            routeKey: "$default",
            stage: "$default",
            time: "17/Dec/2026:12:00:00 +0000",
            timeEpoch: 1797508800000,
        },
    };
    const response = await handler(event, lambdaContext, vi.fn());
    if (!response) throw new Error("Expected an HTTP API v2 response");
    return response;
}

const graphql = (query: string, headers = {}, cookies?: string[]) => invoke("POST", "/graphql", {
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ query }),
    cookies,
});

afterEach(() => vi.restoreAllMocks());
afterAll(async () => (await initializeGraphQL()).stop());

describe("Lambda HTTP API v2 handler", () => {
    it("keeps the REST health and error contracts with per-request correlation IDs", async () => {
        const health = await invoke("GET", "/health");
        expect(health.statusCode).toBe(200);
        expect(health.isBase64Encoded).toBe(false);
        expect(JSON.parse(health.body!)).toMatchObject({
            success: true,
            message: "Zep Docx server is running successfully",
            data: { uptime: expect.any(Number), timestamp: expect.any(String) },
        });
        expect(health.headers?.["x-content-type-options"]).toBe("nosniff");
        expect(health.headers?.["x-request-id"]).toEqual(expect.any(String));

        const missing = await invoke("GET", "/missing");
        expect(missing.statusCode).toBe(404);
        expect(JSON.parse(missing.body!)).toEqual({
            success: false,
            message: "Requested route not found",
            error: { code: "NOT_FOUND" },
        });
        expect(missing.headers?.["x-request-id"]).toEqual(expect.any(String));
        expect(missing.headers?.["x-request-id"]).not.toBe(health.headers?.["x-request-id"]);
    });

    it("serves GraphQL and validates bearer tokens and refresh cookies on warm invocations", async () => {
        const health = await graphql("{ health { success } }");
        expect(health.statusCode, health.body).toBe(200);
        expect(JSON.parse(health.body!)).toEqual({ data: { health: { success: true } } });

        const now = new Date();
        const user = {
            id: "384b37c5-0526-4807-8196-2858557247fa",
            email: "user@example.test", firstName: "Test", lastName: null, avatarUrl: null,
            role: "USER" as const, status: "ACTIVE" as const, emailVerifiedAt: now,
            lastLoginAt: null, createdAt: now, updatedAt: now,
        };
        const sessionId = "48035490-7808-4fba-8168-3423be950af1";
        const rotate = vi.spyOn(authRepository, "rotateRefreshToken").mockResolvedValue({
            replayed: false, invalid: false, sessionId, user,
        });
        vi.mocked(prisma.user.findUnique).mockResolvedValue(user);
        vi.mocked(prisma.authSession.findUnique).mockResolvedValue({
            id: sessionId, userId: user.id, refresh_token_hash: "fixture-hash", revoked_at: null,
            expires_at: new Date(now.getTime() + 60_000), absolute_expires_at: new Date(now.getTime() + 120_000),
            ip_address: null, user_agent: null, created_at: now, updated_at: now,
        });

        const refresh = await graphql("mutation { refreshToken { accessToken } }", { origin: env.CLIENT_URL }, [
            "preferences=fixture",
            `${env.COOKIE_NAME}=fixture-refresh`,
        ]);
        const result = JSON.parse(refresh.body!);
        expect(result).toMatchObject({ data: { refreshToken: { accessToken: expect.any(String) } } });
        expect(rotate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            oldTokenHash: hashRefreshToken("fixture-refresh"),
        }));
        expect(refresh.cookies).toEqual([expect.stringMatching(/HttpOnly; Expires=.+; Path=\/; SameSite=None; Secure/)]);
        expect(refresh.headers?.["access-control-allow-credentials"]).toBe("true");

        const authorized = await graphql("{ workspaceRole }", {
            authorization: `Bearer ${result.data.refreshToken.accessToken}`,
        });
        expect(JSON.parse(authorized.body!)).toEqual({ data: { workspaceRole: "USER" } });

        const denied = await graphql("{ workspaceRole }");
        expect(JSON.parse(denied.body!)).toMatchObject({
            errors: [{ extensions: { code: "UNAUTHENTICATED" } }],
        });
    });

    it("keeps credentialed CORS and denies unapproved origins", async () => {
        const preflight = (origin: string) => invoke("OPTIONS", "/graphql", {
            headers: {
                origin, "access-control-request-method": "POST",
                "access-control-request-headers": "content-type,authorization",
            },
        });
        const allowed = await preflight(env.CLIENT_URL);
        expect(allowed.statusCode).toBe(204);
        expect(allowed.headers?.["access-control-allow-origin"]).toBe(env.CLIENT_URL);
        expect(allowed.headers?.["access-control-allow-credentials"]).toBe("true");
        expect(allowed.headers?.vary).toContain("Origin");

        const denied = await preflight("https://unapproved.example.test");
        expect(denied.statusCode).toBe(403);
        expect(denied.headers?.["access-control-allow-origin"]).toBeUndefined();
    });

    it("keeps the existing JSON parser errors and size limit", async () => {
        const headers = { "content-type": "application/json" };
        const malformed = await invoke("POST", "/graphql", { headers, body: "{" });
        expect(malformed.statusCode).toBe(400);
        expect(JSON.parse(malformed.body!)).toMatchObject({ error: { code: "BAD_USER_INPUT" } });

        const oversized = await invoke("POST", "/graphql", { headers, body: " ".repeat(1024 * 1024 + 1) });
        expect(oversized.statusCode).toBe(413);
        expect(JSON.parse(oversized.body!)).toMatchObject({ error: { code: "PAYLOAD_TOO_LARGE" } });
    });

    it("passes through an OAuth redirect with the registered callback and signed state", async () => {
        const response = await invoke("GET", "/auth/github");
        expect(response.statusCode).toBe(302);
        const location = new URL(String(response.headers?.location));
        expect(location.origin + location.pathname).toBe("https://github.com/login/oauth/authorize");
        expect(location.searchParams.get("redirect_uri")).toBe(env.GITHUB_REDIRECT_URI);
        const state = location.searchParams.get("state");
        expect(state).toMatch(/^.+\..+\..+$/);

        vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
            switch (String(input)) {
                case "https://github.com/login/oauth/access_token":
                    return Response.json({ access_token: "fixture-access" });
                case "https://api.github.com/user":
                    return Response.json({ id: 1, email: "oauth@example.test", login: "fixture" });
                default:
                    throw new Error("Unexpected OAuth provider request");
            }
        });
        vi.spyOn(authService, "authenticateOAuth").mockResolvedValue({
            accessToken: "fixture-access", emailDeliveryStatus: "NOT_SENT",
            user: {
                id: "fixture-user", email: "oauth@example.test", firstName: "Test", lastName: null,
                avatarUrl: null, role: "USER", status: "ACTIVE", emailVerified: true,
            },
        });
        const callback = await invoke("GET", "/auth/github/callback", {
            headers: {},
            rawQueryString: new URLSearchParams({ code: "fixture-code", state: state! }).toString(),
        });
        expect(callback.statusCode).toBe(302);
        expect(callback.headers?.location).toBe(`${env.CLIENT_URL}/oauth/callback?status=success`);
    });

    it("maps the gateway client IP, multiple cookies and binary bytes", async () => {
        const response = await invoke("GET", "/health/adapter-fixture", {
            headers: { "x-forwarded-for": "198.51.100.7" },
        });
        expect(response.statusCode).toBe(200);
        expect(response.headers?.["x-fixture-client-ip"]).toBe(sourceIp);
        expect(response.headers?.["content-type"]).toBe("application/pdf");
        expect(response.headers?.["set-cookie"]).toBeUndefined();
        expect(response.cookies).toEqual([
            "one=1; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/",
            "two=2; HttpOnly; Path=/",
        ]);
        expect(response.isBase64Encoded).toBe(true);
        expect(Buffer.from(response.body!, "base64")).toEqual(binary);
    });

    it("preserves signed QStash request bytes in both v2 encodings", async () => {
        const path = "/api/internal/jobs/pdf";
        const job = { version: 1, type: "PDF", jobId: "384b37c5-0526-4807-8196-2858557247fa" };
        const body = JSON.stringify(job, null, 2) + "\n";
        const signature = await new SignJWT({
            body: createHash("sha256").update(body).digest("base64url"),
        }).setProtectedHeader({ alg: "HS256" })
            .setIssuer("Upstash").setSubject(env.PUBLIC_BACKEND_URL! + path).setExpirationTime("2m")
            .sign(new TextEncoder().encode(env.QSTASH_CURRENT_SIGNING_KEY!));
        const headers = { "content-type": "application/json", "upstash-signature": signature };

        expect((await invoke("POST", path, { headers, body })).statusCode).toBe(204);
        expect((await invoke("POST", path, {
            headers, body: Buffer.from(body).toString("base64"), isBase64Encoded: true,
        })).statusCode).toBe(204);
        expect((await invoke("POST", path, { headers, body: JSON.stringify(job) })).statusCode).toBe(401);
        expect(handleJob).toHaveBeenCalledTimes(2);
        expect(handleJob).toHaveBeenCalledWith(expect.anything(), job);
    });
});
