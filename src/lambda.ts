import { EventEmitter, once } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { configure as serverlessExpress } from "@codegenie/serverless-express";
import type { APIGatewayProxyEvent, APIGatewayProxyResult, Context } from "aws-lambda";
import type { Express } from "express";

import app from "./lambda-app.js";
import { env } from "./config/env.js";
import { logger } from "./config/logger.js";

export const createLambdaHandler = (application: Express) => {
    const configuredProxy = serverlessExpress<APIGatewayProxyEvent, APIGatewayProxyResult>({
        app: application,
        eventSourceName: "AWS_API_GATEWAY_V1",
        respondWithErrors: false,
        framework: {
            async sendRequest({ request, response }: { request: IncomingMessage; response: ServerResponse }) {
                // Express attaches socket listeners while draining a rejected request body.
                if (typeof request.socket.on !== "function") {
                    Object.setPrototypeOf(request.socket, EventEmitter.prototype);
                }
                // Keep the request readable while asynchronous Express middleware runs.
                // The adapter marks it complete as soon as sendRequest resolves.
                const completed = once(response, "finish");
                application(request, response);
                await completed;
            },
        },
        binarySettings: {
            contentTypes: ["image/*", "application/pdf", "application/octet-stream"],
            contentEncodings: ["gzip", "deflate", "br"],
        },
    });

    // v5 implements an async (event, context) handler. Its published Handler
    // type still requires the removed callback parameter, so narrow that type here.
    const proxy = configuredProxy as unknown as (
        event: APIGatewayProxyEvent,
        context: Context,
    ) => Promise<APIGatewayProxyResult>;

    let firstInvocation = true;
    return async (event: APIGatewayProxyEvent, context: Context): Promise<APIGatewayProxyResult> => {
        if (firstInvocation) {
            firstInvocation = false;
            if (env.PERFORMANCE_LOG_SAMPLE_RATE > 0 && Math.random() < env.PERFORMANCE_LOG_SAMPLE_RATE) {
                logger.info({ eventName: "lambda.first_invocation", awsRequestId: context.awsRequestId,
                    runtimeAgeMs: process.uptime() * 1000 }, "Lambda process age at first invocation");
            }
        }
        const headers: Record<string, string[]> = Object.create(null);
        for (const [name, value] of Object.entries(event.headers ?? {})) {
            if (value !== undefined) headers[name.toLowerCase()] = [value];
        }
        for (const [name, values] of Object.entries(event.multiValueHeaders ?? {})) {
            if (values?.length) headers[name.toLowerCase()] = values;
        }
        if (headers.cookie) headers.cookie = [headers.cookie.join("; ")];

        const query: Record<string, string[]> = Object.create(null);
        for (const [name, value] of Object.entries(event.queryStringParameters ?? {})) {
            if (value !== undefined) query[name] = [value];
        }
        for (const [name, values] of Object.entries(event.multiValueQueryStringParameters ?? {})) {
            if (values?.length) query[name] = values;
        }

        const stage = event.requestContext.stage;
        const stagePath = event.requestContext.path;
        const stagePrefix = stage && stage !== "$default" ? `/${stage}` : undefined;
        const path = event.path;
        const normalizedPath = stagePrefix && stagePath === path &&
            (path === stagePrefix || path.startsWith(`${stagePrefix}/`))
            ? path.slice(stagePrefix.length) || "/"
            : path;

        return await proxy({
            ...event,
            path: normalizedPath,
            multiValueHeaders: headers,
            multiValueQueryStringParameters: query,
        }, context);
    };
};

export const handler = createLambdaHandler(app);
