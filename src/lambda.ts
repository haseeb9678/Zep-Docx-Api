import { EventEmitter, once } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { configure as serverlessExpress } from "@codegenie/serverless-express";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import type { Express } from "express";

import app from "./lambda-app.js";

export const createLambdaHandler = (application: Express) => serverlessExpress<APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2>({
    app: application,
    eventSourceName: "AWS_API_GATEWAY_V2",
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

export const handler = createLambdaHandler(app);
