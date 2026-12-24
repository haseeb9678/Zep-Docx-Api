import { expressMiddleware } from "@as-integrations/express5";
import type { ApolloServer } from "@apollo/server";
import type { Request, RequestHandler } from "express";
import type { Server } from "node:http";
import { Kind, parse } from "graphql";

import { env } from "../config/env.js";
import type { GraphQLContext } from "./context.js";

let serverPromise: Promise<ApolloServer<GraphQLContext>> | undefined;
let middlewarePromise: Promise<RequestHandler> | undefined;

export const initializeGraphQL = (
    httpServer?: Server
): Promise<ApolloServer<GraphQLContext>> => {
    if (!serverPromise) {
        serverPromise = import("./apollo.js")
            .then(async ({ createApolloServer }) => {
                const server = createApolloServer(httpServer);
                await server.start();
                return server;
            })
            .catch((error: unknown) => {
                serverPromise = undefined;
                middlewarePromise = undefined;
                throw error;
            });
    }

    return serverPromise;
};

function isStandaloneHealthRequest(req: Request) {
    if (req.method !== "POST" || !req.get("authorization")) return false;
    const body = req.body as { query?: unknown; operationName?: unknown; extensions?: unknown } | undefined;
    if (typeof body?.query !== "string" || body.extensions !== undefined) return false;
    try {
        const { definitions } = parse(body.query, { maxTokens: env.GRAPHQL_MAX_TOKENS });
        const operation = definitions.length === 1 ? definitions[0] : undefined;
        if (operation?.kind !== Kind.OPERATION_DEFINITION || operation.operation !== "query" ||
            (body.operationName != null && body.operationName !== operation.name?.value) ||
            operation.selectionSet.selections.length !== 1) return false;
        const field = operation.selectionSet.selections[0];
        return field.kind === Kind.FIELD && field.name.value === "health";
    } catch {
        return false;
    }
}

const getGraphQLMiddleware = (): Promise<RequestHandler> => {
    if (!middlewarePromise) {
        middlewarePromise = Promise.all([initializeGraphQL(), import("./context.js")])
            .then(([server, { createContext }]) => expressMiddleware(server, {
                context: input => createContext(input, isStandaloneHealthRequest(input.req)),
            }))
            .catch((error: unknown) => {
                middlewarePromise = undefined;
                throw error;
            });
    }

    return middlewarePromise;
};

export const graphQLRequestHandler: RequestHandler = async (
    req,
    res,
    next
) => {
    try {
        const middleware = await getGraphQLMiddleware();
        middleware(req, res, next);
    } catch (error) {
        next(error);
    }
};
