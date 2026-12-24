
import { ApolloServer } from "@apollo/server";

import { unwrapResolverError } from "@apollo/server/errors";

import {
    ApolloServerPluginDrainHttpServer,
} from "@apollo/server/plugin/drainHttpServer";

import type { Server } from "node:http";

import { env } from "../config/env.js";

import {
    normalizeError,
} from "../common/errors/error.normalizer.js";

import { typeDefs } from "./schema.js";
import { resolvers } from "./resolvers.js";

import type { GraphQLContext } from "./context.js";

import {
    requestLoggingPlugin,
} from "./plugins/request-logging.plugin.js";

import {
    operationLimitsPlugin,
} from "./plugins/operation-limits.plugin.js";
import type { ApolloServerPlugin } from "@apollo/server";
import { performance } from "node:perf_hooks";
import { getRequestTiming } from "../common/observability/request-performance.js";

// Native GraphQL request error codes
const graphqlRequestErrorCodes = new Set<string>([
    "GRAPHQL_PARSE_FAILED",
    "GRAPHQL_VALIDATION_FAILED",
    "BAD_USER_INPUT",
    "BAD_REQUEST",
    "OPERATION_RESOLUTION_FAILURE",
    "PERSISTED_QUERY_NOT_FOUND",
    "PERSISTED_QUERY_NOT_SUPPORTED",
    "GRAPHQL_OPERATION_LIMIT_EXCEEDED",
]);

const performancePlugin: ApolloServerPlugin<GraphQLContext> = {
    async requestDidStart() {
        const sample = getRequestTiming();
        if (!sample) return;
        const operations = new Set<string>();
        return {
            async executionDidStart() {
                const start = performance.now();
                return {
                    willResolveField({ info }) {
                        if (!info.path.prev) operations.add(info.fieldName);
                    },
                    async executionDidEnd() {
                        sample.executionMs = performance.now() - start;
                        sample.operations = [...operations];
                    },
                };
            },
            async willSendResponse() {
                sample.responseStartedAt = performance.now();
            },
        };
    },
};

// Create and configure Apollo Server
export const createApolloServer = (
    httpServer?: Server
): ApolloServer<GraphQLContext> => {
    const plugins: ApolloServerPlugin<GraphQLContext>[] = [
        requestLoggingPlugin,
        operationLimitsPlugin,
    ];
    if (env.PERFORMANCE_LOG_SAMPLE_RATE > 0) plugins.push(performancePlugin);

    if (httpServer) {
        plugins.unshift(
            ApolloServerPluginDrainHttpServer({ httpServer })
        );
    }

    return new ApolloServer<GraphQLContext>({
        typeDefs,
        resolvers,

        // Disable schema introspection in production
        introspection: env.NODE_ENV !== "production",

        // Hide internal stack traces
        includeStacktraceInErrorResponses: false,

        // Enable CSRF protection
        csrfPrevention: true,

        // Disable HTTP operation batching
        allowBatchedHttpRequests: false,

        // Restrict GraphQL parser token count
        parseOptions: {
            maxTokens: env.GRAPHQL_MAX_TOKENS,
        },

        // Shutdown is managed by server.ts
        stopOnTerminationSignals: false,

        // Apollo lifecycle plugins
        plugins,

        // Centralized GraphQL error formatting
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
