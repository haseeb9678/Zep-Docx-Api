
import type { ApolloServerPlugin } from "@apollo/server";

import {
    GraphQLError,
    Kind,
    type FragmentDefinitionNode,
    type SelectionSetNode,
} from "graphql";

import { env } from "../../config/env.js";

import type { GraphQLContext } from "../context.js";

interface OperationMetrics {
    depth: number;
    aliases: number;
    fields: number;
}

// Reject operations that exceed configured limits
const rejectOperation = (message: string): never => {
    throw new GraphQLError(message, {
        extensions: {
            code: "GRAPHQL_OPERATION_LIMIT_EXCEEDED",

            http: {
                status: 400,
            },
        },
    });
};

export const operationLimitsPlugin:
    ApolloServerPlugin<GraphQLContext> = {

    async requestDidStart() {
        return {

            async didResolveOperation(requestContext) {
                const { document, operation } =
                    requestContext;

                if (!document || !operation) {
                    return;
                }

                // Store named GraphQL fragments
                const fragments = new Map<
                    string,
                    FragmentDefinitionNode
                >();

                for (const definition of document.definitions) {
                    if (
                        definition.kind ===
                        Kind.FRAGMENT_DEFINITION
                    ) {
                        fragments.set(
                            definition.name.value,
                            definition
                        );
                    }
                }

                // Track operation metrics
                const metrics: OperationMetrics = {
                    depth: 0,
                    aliases: 0,
                    fields: 0,
                };

                const activeFragments = new Set<string>();

                // Recursively inspect selected fields
                const inspectSelectionSet = (
                    selectionSet: SelectionSetNode,
                    depth: number
                ): void => {

                    for (const selection of selectionSet.selections) {

                        // Regular GraphQL field
                        if (selection.kind === Kind.FIELD) {
                            metrics.fields++;

                            metrics.depth = Math.max(
                                metrics.depth,
                                depth
                            );

                            if (selection.alias) {
                                metrics.aliases++;
                            }

                            // Reject immediately when limits are exceeded
                            if (
                                metrics.depth >
                                env.GRAPHQL_MAX_DEPTH
                            ) {
                                rejectOperation(
                                    "GraphQL query depth limit exceeded"
                                );
                            }

                            if (
                                metrics.aliases >
                                env.GRAPHQL_MAX_ALIASES
                            ) {
                                rejectOperation(
                                    "GraphQL alias limit exceeded"
                                );
                            }

                            if (
                                metrics.fields >
                                env.GRAPHQL_MAX_FIELDS
                            ) {
                                rejectOperation(
                                    "GraphQL field limit exceeded"
                                );
                            }

                            if (selection.selectionSet) {
                                inspectSelectionSet(
                                    selection.selectionSet,
                                    depth + 1
                                );
                            }
                        }

                        // Inline fragment
                        else if (
                            selection.kind === Kind.INLINE_FRAGMENT
                        ) {
                            inspectSelectionSet(
                                selection.selectionSet,
                                depth
                            );
                        }

                        // Named fragment
                        else if (
                            selection.kind === Kind.FRAGMENT_SPREAD
                        ) {
                            const fragmentName =
                                selection.name.value;

                            const fragment =
                                fragments.get(fragmentName);

                            if (!fragment) {
                                continue;
                            }

                            // Defensive circular-fragment protection
                            if (
                                activeFragments.has(fragmentName)
                            ) {
                                rejectOperation(
                                    "Circular GraphQL fragment detected"
                                );
                            }

                            activeFragments.add(fragmentName);

                            inspectSelectionSet(
                                fragment.selectionSet,
                                depth
                            );

                            activeFragments.delete(fragmentName);
                        }
                    }
                };

                // Inspect the selected GraphQL operation
                inspectSelectionSet(
                    operation.selectionSet,
                    1
                );
            },
        };
    },
};
