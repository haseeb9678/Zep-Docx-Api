import type { APIGatewayProxyEvent, Context } from "aws-lambda";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { env } from "./config/env.js";
import { initializeGraphQL } from "./graphql/express.js";
import { prisma } from "./infrastructure/database/prisma.js";
import { createLambdaHandler } from "./lambda.js";
import fullApplication from "./app.js";

vi.mock("./config/env.js", async (importOriginal) => {
    const original = await importOriginal<typeof import("./config/env.js")>();
    return {
        ...original,
        env: original.envSchema.parse({
            NODE_ENV: "test",
            DATABASE_URL: "postgresql://fixture:fixture@127.0.0.1:1/zep_lambda_test",
            COGNITO_USER_POOL_ID: "us-east-1_TestPool",
            COGNITO_CLIENT_ID: "TestClient",
            COGNITO_CLIENT_SECRET: "fixture-cognito-client-secret",
            COGNITO_RATE_LIMIT_KEY: "fixture-cognito-rate-limit-key-for-tests",
            CLIENT_URL: "https://frontend.example.test",
            CORS_ALLOWED_ORIGINS: "https://frontend.example.test",
            TRUST_PROXY_HOPS: 0,
            EMAIL_PROVIDER: "none",
        }),
    };
});

vi.mock("./infrastructure/database/prisma.js", () => ({
    prisma: { user: { findUnique: vi.fn() }, authSession: { findUnique: vi.fn() } },
}));

const binary = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x0a, 0x00, 0xff]);
const handler = createLambdaHandler(fullApplication);

// The production API returns presigned PDF URLs. This fixture exercises the
// adapter's binary and multi-cookie response mapping without adding a live route.
vi.mock("./modules/health/health.routes.js", async (importOriginal) => {
    const { healthRouter } = await importOriginal<typeof import("./modules/health/health.routes.js")>();
    healthRouter.get("/adapter-fixture", (req, res) => {
        res.set("X-Fixture-Client-IP", req.ip ?? "");
        res.set("X-Fixture-Query", JSON.stringify(req.query));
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
    options: {
        body?: string;
        cookies?: string[];
        headers?: APIGatewayProxyEvent["headers"];
        rawQueryString?: string;
        multiValueQueryStringParameters?: APIGatewayProxyEvent["multiValueQueryStringParameters"];
        isBase64Encoded?: boolean;
        stagePrefixed?: boolean;
    } = {},
) {
    const resource = path === "/" ? "/" : "/{proxy+}";
    const event: APIGatewayProxyEvent = {
        resource,
        path: options.stagePrefixed ? `/production${path}` : path,
        httpMethod: method,
        pathParameters: path === "/" ? null : { proxy: path.slice(1) },
        stageVariables: null,
        queryStringParameters: options.rawQueryString ? Object.fromEntries(new URLSearchParams(options.rawQueryString)) : null,
        multiValueQueryStringParameters: options.multiValueQueryStringParameters ?? null,
        headers: { host: "api.example.test", "x-forwarded-proto": "https", ...options.headers },
        multiValueHeaders: options.cookies ? { Cookie: options.cookies } : {},
        body: options.body ?? null,
        isBase64Encoded: options.isBase64Encoded ?? false,
        requestContext: {
            authorizer: undefined,
            accountId: "123456789012",
            apiId: "api-fixture",
            stage: "production",
            protocol: "HTTP/1.1",
            requestId: "gateway-request-fixture",
            requestTimeEpoch: 1797508800000,
            httpMethod: method,
            path: options.stagePrefixed ? `/production${path}` : "/production" + path,
            resourceId: "route-fixture",
            resourcePath: resource,
            identity: {
                sourceIp: sourceIp, userAgent: "lambda-fixture", accountId: null, apiKey: null, apiKeyId: null,
                caller: null, cognitoAuthenticationProvider: null, cognitoAuthenticationType: null,
                cognitoIdentityId: null, cognitoIdentityPoolId: null, principalOrgId: null, user: null,
                userArn: null, accessKey: null, clientCert: null,
            },
        },
    };
    const response = await handler(event, lambdaContext);
    if (!response) throw new Error("Expected an REST API v1 response");
    return response;
}

const graphql = (query: string, headers = {}, cookies?: string[]) => invoke("POST", "/graphql", {
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ query }),
    cookies,
});

afterEach(() => vi.restoreAllMocks());
afterAll(async () => (await initializeGraphQL()).stop());

describe("Lambda REST API v1 handler", () => {
    it("uses the Promise-based two-argument Lambda runtime contract and strips the production stage prefix", async () => {
        expect(handler.length).toBe(2);
        const event = {
            resource: "/{proxy+}",
            path: "/production/health",
            httpMethod: "GET",
            pathParameters: null,
            stageVariables: null,
            queryStringParameters: null,
            multiValueQueryStringParameters: null,
            headers: { host: "api.example.test" },
            multiValueHeaders: {},
            body: null,
            isBase64Encoded: false,
            requestContext: {
                stage: "production",
                path: "/production/health",
                identity: { sourceIp },
            },
        } as unknown as APIGatewayProxyEvent;
        const pending = handler(event, lambdaContext);
        expect(pending).toBeInstanceOf(Promise);
        expect((await pending).statusCode).toBe(200);
        expect((await invoke("GET", "/health", { stagePrefixed: true })).statusCode).toBe(200);
    });

    it("keeps the REST health and error contracts with per-request correlation IDs", async () => {
        const health = await invoke("GET", "/health");
        expect(health.statusCode).toBe(200);
        expect(health.isBase64Encoded).toBe(false);
        expect(JSON.parse(health.body!)).toMatchObject({
            success: true,
            message: "Zep Docx server is running successfully",
            data: { uptime: expect.any(Number), timestamp: expect.any(String) },
        });
        expect(health.multiValueHeaders?.["x-content-type-options"]?.[0]).toBe("nosniff");
        expect(health.multiValueHeaders?.["x-request-id"]?.[0]).toEqual(expect.any(String));

        const missing = await invoke("GET", "/missing");
        expect(missing.statusCode).toBe(404);
        expect(JSON.parse(missing.body!)).toEqual({
            success: false,
            message: "Requested route not found",
            error: { code: "NOT_FOUND" },
        });
        expect(missing.multiValueHeaders?.["x-request-id"]?.[0]).toEqual(expect.any(String));
        expect(missing.multiValueHeaders?.["x-request-id"]?.[0]).not.toBe(health.multiValueHeaders?.["x-request-id"]?.[0]);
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
        expect(allowed.multiValueHeaders?.["access-control-allow-origin"]?.[0]).toBe(env.CLIENT_URL);
        expect(allowed.multiValueHeaders?.["access-control-allow-credentials"]?.[0]).toBe("true");
        expect(allowed.multiValueHeaders?.vary?.[0]).toContain("Origin");

        const denied = await preflight("https://unapproved.example.test");
        expect(denied.statusCode).toBe(403);
        expect(denied.multiValueHeaders?.["access-control-allow-origin"]?.[0]).toBeUndefined();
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

    it("maps the gateway client IP, multiple cookies and binary bytes", async () => {
        const response = await invoke("GET", "/health/adapter-fixture", {
            headers: { "x-forwarded-for": "198.51.100.7" },
            rawQueryString: "tag=single&keep=yes",
            multiValueQueryStringParameters: { tag: ["one", "x&y"] },
        });
        expect(response.statusCode).toBe(200);
        expect(response.multiValueHeaders?.["x-fixture-client-ip"]?.[0]).toBe(sourceIp);
        expect(JSON.parse(String(response.multiValueHeaders?.["x-fixture-query"]?.[0] ?? "{}"))).toEqual({
            tag: ["one", "x&y"], keep: "yes",
        });
        expect(response.multiValueHeaders?.["content-type"]?.[0]).toBe("application/pdf");
        expect(response.multiValueHeaders?.["set-cookie"]).toEqual([
            "one=1; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/",
            "two=2; HttpOnly; Path=/",
        ]);
        expect(response.isBase64Encoded).toBe(true);
        expect(Buffer.from(response.body!, "base64")).toEqual(binary);
    });

    it("keeps worker callbacks off the public API", async () => {
        const target = "/api/internal/jobs/pdf";
        expect((await invoke("POST", target, { body: "{}" })).statusCode).toBe(404);
    });
});
