import { expressMiddleware } from "@as-integrations/express5";
import type { ApolloServer } from "@apollo/server";
import type { RequestHandler } from "express";
import type { Server } from "node:http";

import { createApolloServer } from "./apollo.js";
import { createContext, type GraphQLContext } from "./context.js";

let serverPromise: Promise<ApolloServer<GraphQLContext>> | undefined;
let middlewarePromise: Promise<RequestHandler> | undefined;

export const initializeGraphQL = (
    httpServer?: Server
): Promise<ApolloServer<GraphQLContext>> => {
    if (!serverPromise) {
        const server = createApolloServer(httpServer);
        serverPromise = server.start()
            .then(() => server)
            .catch((error: unknown) => {
                serverPromise = undefined;
                middlewarePromise = undefined;
                throw error;
            });
    }

    return serverPromise;
};

const getGraphQLMiddleware = (): Promise<RequestHandler> => {
    if (!middlewarePromise) {
        middlewarePromise = initializeGraphQL()
            .then((server) => expressMiddleware(server, {
                context: createContext,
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
