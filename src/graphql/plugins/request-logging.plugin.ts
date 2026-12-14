import type { ApolloServerPlugin } from "@apollo/server";

import { unwrapResolverError } from "@apollo/server/errors";
import { Kind } from "graphql";

import { logger } from "../../config/logger.js";

import { normalizeError } from
    "../../common/errors/error.normalizer.js";

import type { GraphQLContext } from "../context.js";

const emailWorkflows = new Set([
    "register", "signIn", "resendAuthOtp", "resendVerificationEmail", "forgotPassword", "resetPassword",
    "requestPasswordResetCode", "requestEmailVerificationCode", "requestPasswordChangeCode",
    "sendEnvelope", "reissueEnvelope", "resendInvitation",
]);

export const requestLoggingPlugin:
    ApolloServerPlugin<GraphQLContext> = {

    async requestDidStart() {
        return {
            async didResolveOperation({ operation, contextValue }) {
                if (operation?.operation !== "mutation") return;
                const workflows = operation.selectionSet.selections.flatMap((selection) =>
                    selection.kind === Kind.FIELD && emailWorkflows.has(selection.name.value)
                        ? [selection.name.value] : []);
                if (workflows.length) {
                    logger.info({
                        eventName: "email.request.received", requestId: contextValue.req.id,
                        workflows: [...new Set(workflows)],
                    }, "GraphQL email workflow requested");
                }
            },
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
                                errorMessage:
                                    originalError instanceof Error
                                        ? originalError.message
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
