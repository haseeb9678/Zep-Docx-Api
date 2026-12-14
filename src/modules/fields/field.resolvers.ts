import { GraphQLScalarType, valueFromASTUntyped } from "graphql";

import { requireUserWorkspace } from "../../common/guards/auth.guard.js";
import type { GraphQLContext } from "../../graphql/context.js";
import { fieldService } from "./field.service.js";
import type { FieldAuditContext } from "./field.types.js";

interface FieldResolverArgs {
    envelopeId?: unknown;
    fieldId?: unknown;
    input?: unknown;
    idempotencyKey?: unknown;
}

export const fieldResolvers = {
    JSON: new GraphQLScalarType({
        name: "JSON",
        serialize: (value: unknown) => value,
        parseValue: (value: unknown) => value,
        parseLiteral: (ast, variables) => valueFromASTUntyped(ast, variables),
    }),
    Query: {
        fields(
            _parent: unknown,
            args: FieldResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            return fieldService.listFields(user.id, args.envelopeId);
        },
        field(
            _parent: unknown,
            args: FieldResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            return fieldService.getField(user.id, args.envelopeId, args.fieldId);
        },
    },
    Mutation: {
        addField(
            _parent: unknown,
            args: FieldResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            context.loaders.fieldsByDocument.clearAll();
            return fieldService.addField(
                user.id,
                args.envelopeId,
                args.input,
                args.idempotencyKey,
                getAuditContext(context)
            );
        },
        updateField(
            _parent: unknown,
            args: FieldResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            context.loaders.fieldsByDocument.clearAll();
            return fieldService.updateField(
                user.id,
                args.envelopeId,
                args.fieldId,
                args.input,
                getAuditContext(context)
            );
        },
        removeField(
            _parent: unknown,
            args: FieldResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            context.loaders.fieldsByDocument.clearAll();
            return fieldService.removeField(
                user.id,
                args.envelopeId,
                args.fieldId,
                getAuditContext(context)
            );
        },
        saveFields(
            _parent: unknown,
            args: FieldResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            context.loaders.fieldsByDocument.clearAll();
            return fieldService.saveFields(
                user.id,
                args.envelopeId,
                args.input,
                args.idempotencyKey,
                getAuditContext(context)
            );
        },
    },
    EnvelopeDocument: {
        fields(parent: { id: string }, _args: unknown, context: GraphQLContext) {
            return context.loaders.fieldsByDocument.load(parent.id);
        },
    },
};

const getAuditContext = (context: GraphQLContext): FieldAuditContext => ({
    ...(context.req.ip && { ipAddress: context.req.ip }),
    ...(context.req.get("user-agent") && {
        userAgent: context.req.get("user-agent"),
    }),
    ...(typeof context.req.id === "string" && { requestId: context.req.id }),
});
