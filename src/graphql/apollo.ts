import { ApolloServer } from "@apollo/server";

import { unwrapResolverError } from "@apollo/server/errors";

import {
    ApolloServerPluginDrainHttpServer,
} from "@apollo/server/plugin/drainHttpServer";

import type { Server } from "node:http";

import { env } from "../config/env.js";
import { logger } from "../config/logger.js";

import {
    normalizeError,
} from "../common/errors/error.normalizer.js";

import { typeDefs } from "./schema.js";
import { resolvers } from "./resolvers.js";

import type { GraphQLContext } from "./context.js";

const graphqlRequestErrorCodes = new Set([
    "GRAPHQL_PARSE_FAILED",
    "GRAPHQL_VALIDATION_FAILED",
    "BAD_USER_INPUT",
    "BAD_REQUEST",
    "OPERATION_RESOLUTION_FAILURE",
    "PERSISTED_QUERY_NOT_FOUND",
    "PERSISTED_QUERY_NOT_SUPPORTED",
]);

export const createApolloServer = (
    httpServer: Server
) => {
    return new ApolloServer<GraphQLContext>({
        typeDefs,
        resolvers,

        introspection:
            env.NODE_ENV !== "production",

        includeStacktraceInErrorResponses: false,

        csrfPrevention: true,

        stopOnTerminationSignals: false,

        plugins: [
            ApolloServerPluginDrainHttpServer({
                httpServer,
            }),
        ],

        // Centralized GraphQL error handling
        formatError: (formattedError, error) => {
            const originalError =
                unwrapResolverError(error);

            const code = formattedError.extensions?.code;

            // Preserve native GraphQL request errors
            if (
                formattedError.path === undefined &&
                typeof code === "string" &&
                graphqlRequestErrorCodes.has(code)
            ) {
                return {
                    message: formattedError.message,
                    locations: formattedError.locations,
                    extensions: {
                        code,
                    },
                };
            }

            // Normalize application and resolver errors
            const normalizedError =
                normalizeError(originalError);

            if (normalizedError.statusCode >= 500) {
                logger.error(
                    {
                        code: normalizedError.code,
                        statusCode:
                            normalizedError.statusCode,

                        errorName:
                            originalError instanceof Error
                                ? originalError.name
                                : "UnknownError",
                    },
                    "GraphQL operation failed"
                );
            }

            return {
                message: normalizedError.message,

                locations: formattedError.locations,

                path: formattedError.path,

                extensions: {
                    code: normalizedError.code,

                    statusCode:
                        normalizedError.statusCode,

                    ...(normalizedError.details !== undefined && {
                        details: normalizedError.details,
                    }),
                },
            };
        },
    });
};