import type { APIGatewayProxyEventV2, Context } from "aws-lambda";
import { afterAll, describe, expect, it } from "vitest";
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

async function invoke(method: string, path: string, body?: unknown) {
    const event: APIGatewayProxyEventV2 = {
        version: "2.0",
        routeKey: `${method} ${path}`,
        rawPath: path,
        rawQueryString: "",
        headers: {
            host: "smoke.example.test",
            "x-forwarded-proto": "https",
            ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
        isBase64Encoded: false,
        requestContext: {
            accountId: "123456789012",
            apiId: "smoke-fixture",
            domainName: "smoke.example.test",
            domainPrefix: "smoke",
            http: { method, path, protocol: "HTTP/1.1", sourceIp: "203.0.113.10", userAgent: "smoke-test" },
            requestId: "gateway-smoke-fixture",
            routeKey: `${method} ${path}`,
            stage: "$default",
            time: "17/Dec/2026:12:00:00 +0000",
            timeEpoch: 1797508800000,
        },
    };
    const result = await handler(event, context, () => undefined);
    if (!result) throw new Error("Expected an HTTP API v2 response");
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
        expect(response.headers?.["x-request-id"]).toEqual(expect.any(String));
    });

    it("rejects auth, application routes, unrelated GraphQL, mutations, and job callbacks", async () => {
        for (const [method, path, body, expected] of [
            ["GET", "/auth/github", undefined, 404],
            ["GET", "/api/v1/envelopes", undefined, 404],
            ["POST", "/graphql", { query: "{ workspaceRole }" }, 403],
            ["POST", "/graphql", { query: "mutation { _empty }" }, 403],
            ["POST", "/api/internal/jobs/pdf", { version: 1 }, 404],
        ] as const) {
            expect((await invoke(method, path, body)).statusCode).toBe(expected);
        }
    });
});
