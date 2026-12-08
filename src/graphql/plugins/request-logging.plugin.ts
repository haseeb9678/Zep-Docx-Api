import type { ApolloServerPlugin } from "@apollo/server";

import { unwrapResolverError } from "@apollo/server/errors";

import { logger } from "../../config/logger.js";

import { normalizeError } from
    "../../common/errors/error.normalizer.js";

import type { GraphQLContext } from "../context.js";

export const requestLoggingPlugin:
    ApolloServerPlugin<GraphQLContext> = {

    async requestDidStart() {
        return {
            async didEncounterErrors(requestContext) {
                const { contextValue, errors } = requestContext;

                for (const error of errors) {
                    const originalError =
                        unwrapResolverError(error);

                    const normalizedError =
                        normalizeError(originalError);

                    if (
                        error.path &&
                        normalizedError.code === "UNAUTHENTICATED" &&
                        normalizedError.message === "Authentication required"
                    ) {
                        const authenticationFailure =
                            contextValue.authenticationFailure;

                        logger.warn(
                            {
                                requestId: contextValue.req.id,
                                operationName:
                                    requestContext.request.operationName,
                                authenticationFailureReason:
                                    authenticationFailure?.reason
                                    ?? "diagnostic_unavailable",
                                ...(authenticationFailure?.reason === "access_token_rejected" && {
                                    tokenValidationErrorName:
                                        authenticationFailure.tokenValidationErrorName,
                                    tokenValidationErrorCode:
                                        authenticationFailure.tokenValidationErrorCode,
                                    tokenValidationClaim:
                                        authenticationFailure.tokenValidationClaim,
                                }),
                            },
                            "Protected GraphQL operation rejected"
                        );

                        continue;
                    }

                    // Log unexpected execution errors only
                    if (
                        error.path &&
                        normalizedError.statusCode >= 500
                    ) {
                        logger.error(
                            {
                                requestId: contextValue.req.id,

                                operationName: requestContext.operationName,
                                path: error.path,
                                databaseErrorCode:
                                    typeof originalError === "object" && originalError !== null &&
                                    "code" in originalError && typeof originalError.code === "string" &&
                                    /^P\d{4}$/.test(originalError.code)
                                        ? originalError.code
                                        : undefined,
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
                }
            },
        };
    },
};