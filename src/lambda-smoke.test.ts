import type { APIGatewayProxyEvent, Context } from "aws-lambda";
import { afterAll, describe, expect, it } from "vitest";
import { env } from "./config/env.js";
import { initializeGraphQL } from "./graphql/express.js";
import { handler } from "./lambda.js";

const context: Context = {
    awsRequestId: "lambda-smoke-fixture",
    callbackWaitsForEmptyEventLoop: true,
    functionName: "zep-docx-smoke-fixture",
    functionVersion: "$LATEST",
    invokedFunctionArn: "arn:aws:lambda:us-east-1:123456789012:function:zep-docx-smoke-fixture",
    logGroupName: "/aws/lambda/zep-docx-smoke-fixture",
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
    body?: unknown,
    headers: APIGatewayProxyEvent["headers"] = {},
    isBase64Encoded = false,
) {
    const resource = path === "/" ? "/" : "/{proxy+}";
    const event: APIGatewayProxyEvent = {
        resource,
        path,
        httpMethod: method,
        pathParameters: path === "/" ? null : { proxy: path.slice(1) },
        stageVariables: null,
        queryStringParameters: null,
        multiValueQueryStringParameters: null,
        headers: {
            host: "smoke.example.test",
            ...(body === undefined ? {} : { "content-type": "application/json" }),
            ...headers,
        },
        multiValueHeaders: {},
        body: body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body),
        isBase64Encoded,
        requestContext: {
            authorizer: undefined,
            accountId: "123456789012",
            apiId: "api-fixture",
            stage: "production",
            protocol: "HTTP/1.1",
            requestId: "gateway-request-fixture",
            requestTimeEpoch: 1797508800000,
            httpMethod: method,
            path: "/production" + path,
            resourceId: "route-fixture",
            resourcePath: resource,
            identity: {
                sourceIp: "203.0.113.10", userAgent: "lambda-fixture", accountId: null, apiKey: null, apiKeyId: null,
                caller: null, cognitoAuthenticationProvider: null, cognitoAuthenticationType: null,
                cognitoIdentityId: null, cognitoIdentityPoolId: null, principalOrgId: null, user: null,
                userArn: null, accessKey: null, clientCert: null,
            },
        },
    };
    const result = await handler(event, context);
    if (!result) throw new Error("Expected an REST API v1 response");
    return result;
}

afterAll(async () => (await initializeGraphQL()).stop());

describe("deployed Lambda smoke-test handler", () => {
    it("returns the normal REST health response with a request ID", async () => {
        const response = await invoke("GET", "/health");
        expect(response.statusCode).toBe(200);
        expect(JSON.parse(response.body!)).toMatchObject({
            success: true,
            message: "Zep Docx server is running successfully",
            data: { uptime: expect.any(Number), timestamp: expect.any(String) },
        });
        expect(response.multiValueHeaders?.["x-request-id"]?.[0]).toEqual(expect.any(String));
    });

    it("enforces Cognito authentication on mounted workspace routes", async () => {
        for (const [method, path, body, expected] of [
            ["GET", "/", undefined, 404],
            ["GET", "/health/db", undefined, 401],
            ["GET", "/auth/github", undefined, 404],
            ["GET", "/api/auth/me", undefined, 401],
            ["GET", "/api/v1/envelopes", undefined, 401],
            ["GET", "/api/v1/templates", undefined, 401],
            ["GET", "/api/v1/contacts", undefined, 401],
            ["POST", "/graphql", { query: "{ workspaceRole }" }, 200],
            ["POST", "/graphql", { query: "mutation { missingMutation }" }, 400],
            ["POST", "/api/internal/jobs/pdf", { version: 1 }, 404],
        ] as const) {
            expect((await invoke(method, path, body)).statusCode).toBe(expected);
        }
        const role = await invoke("POST", "/graphql", { query: "{ workspaceRole }" });
        expect(JSON.parse(role.body).errors[0].extensions.code).toBe("UNAUTHENTICATED");
    });

    it("routes storage and profile operations through authentication when storage is enabled", async () => {
        const enabled = env.STORAGE_ENABLED;
        env.STORAGE_ENABLED = true;
        try {
            for (const query of [
                '{ adminProfile { id } }',
                'mutation { requestFileUpload(input: {filename: "photo.png", mimeType: "image/png", sizeBytes: 100, purpose: PROFILE_PHOTO}) { uploadUrl } }',
                'mutation { updateMyProfile(input: {avatarUrl: null}) { avatarUrl } }',
                'mutation { updateAdminProfile(input: {avatarUrl: null}) { avatarUrl } }',
            ]) {
                const result = await invoke("POST", "/graphql", { query });
                expect(result.statusCode).toBe(200);
                expect(JSON.parse(result.body).errors[0].extensions.code).toMatch(/^(UNAUTHENTICATED|FORBIDDEN)$/);
            }
            const unrelated = await invoke("POST", "/graphql", { query: "mutation { missingMutation }" });
            expect(unrelated.statusCode).toBe(400);
        } finally {
            env.STORAGE_ENABLED = enabled;
        }
    });

    it("answers an allowed GraphQL preflight and accepts a REST v1 base64 JSON request", async () => {
        const origin = env.CORS_ALLOWED_ORIGINS[0];
        const response = await invoke("OPTIONS", "/graphql", undefined, {
            origin,
            "access-control-request-method": "POST",
            "access-control-request-headers": "content-type,authorization",
        });
        expect(response.statusCode).toBe(204);
        expect(response.multiValueHeaders?.["access-control-allow-origin"]).toEqual([origin]);

        const encoded = Buffer.from(JSON.stringify({ query: "{ health { success } }" })).toString("base64");
        const graphql = await invoke("POST", "/graphql", encoded, { origin }, true);
        expect(graphql.statusCode).toBe(200);
        expect(JSON.parse(graphql.body)).toEqual({ data: { health: { success: true } } });
    });
});
