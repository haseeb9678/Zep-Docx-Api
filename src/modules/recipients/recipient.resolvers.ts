import { requireUserWorkspace } from "../../common/guards/auth.guard.js";
import type { GraphQLContext } from "../../graphql/context.js";
import { recipientService } from "./recipient.service.js";
import type { RecipientAuditContext } from "./recipient.types.js";

interface RecipientResolverArgs {
    envelopeId?: unknown;
    recipientId?: unknown;
    input?: unknown;
    idempotencyKey?: unknown;
}

export const recipientResolvers = {
    Query: {
        recipients(
            _parent: unknown,
            args: RecipientResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            return recipientService.listRecipients(user.id, args.envelopeId);
        },
        recipient(
            _parent: unknown,
            args: RecipientResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            return recipientService.getRecipient(
                user.id,
                args.envelopeId,
                args.recipientId
            );
        },
    },
    Mutation: {
        addRecipient(
            _parent: unknown,
            args: RecipientResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            const envelopeId = String(args.envelopeId);
            context.loaders.recipientsByEnvelope.clear(envelopeId);
            context.loaders.fieldsByDocument.clearAll();
            return recipientService.addRecipient(
                user.id,
                envelopeId,
                args.input,
                args.idempotencyKey,
                getAuditContext(context)
            );
        },
        updateRecipient(
            _parent: unknown,
            args: RecipientResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            const envelopeId = String(args.envelopeId);
            context.loaders.recipientsByEnvelope.clear(envelopeId);
            context.loaders.fieldsByDocument.clearAll();
            return recipientService.updateRecipient(
                user.id,
                envelopeId,
                args.recipientId,
                args.input,
                getAuditContext(context)
            );
        },
        removeRecipient(
            _parent: unknown,
            args: RecipientResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            const envelopeId = String(args.envelopeId);
            context.loaders.recipientsByEnvelope.clear(envelopeId);
            context.loaders.fieldsByDocument.clearAll();
            return recipientService.removeRecipient(
                user.id,
                envelopeId,
                args.recipientId,
                args.input,
                getAuditContext(context)
            );
        },
        updateSigningOrder(
            _parent: unknown,
            args: RecipientResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            const envelopeId = String(args.envelopeId);
            context.loaders.recipientsByEnvelope.clear(envelopeId);
            context.loaders.fieldsByDocument.clearAll();
            return recipientService.updateSigningOrder(
                user.id,
                envelopeId,
                args.input,
                getAuditContext(context)
            );
        },
    },
    Envelope: {
        recipients(
            parent: { id: string },
            _args: unknown,
            context: GraphQLContext
        ) {
            return context.loaders.recipientsByEnvelope.load(parent.id);
        },
    },
};

const getAuditContext = (context: GraphQLContext): RecipientAuditContext => ({
    ...(context.req.ip && { ipAddress: context.req.ip }),
    ...(context.req.get("user-agent") && {
        userAgent: context.req.get("user-agent"),
    }),
    ...(typeof context.req.id === "string" && {
        requestId: context.req.id,
    }),
});
