import { requireUserWorkspace } from "../../common/guards/auth.guard.js";
import type { GraphQLContext } from "../../graphql/context.js";
import { revisionService } from "./revision.service.js";

interface RevisionResolverArgs {
    envelopeId?: unknown;
    revisionId?: unknown;
    recipientId?: unknown;
    input?: unknown;
    idempotencyKey?: unknown;
    first?: unknown;
    after?: unknown;
}

export const revisionResolvers = {
    Query: {
        envelopeRevisions(
            _parent: unknown,
            args: RevisionResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            return revisionService.listRevisions(user.id, args.envelopeId, args);
        },
        envelopeRevision(
            _parent: unknown,
            args: RevisionResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            return revisionService.getRevision(
                user.id,
                args.envelopeId,
                args.revisionId
            );
        },
        creatorSigningPreview(
            _parent: unknown,
            args: RevisionResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            return revisionService.getCreatorSigningPreview(
                user.id,
                args.envelopeId,
                args.revisionId
            );
        },
    },
    Mutation: {
        validateEnvelope(
            _parent: unknown,
            args: RevisionResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            return revisionService.validateEnvelope(user.id, args.envelopeId);
        },
        sendEnvelope(
            _parent: unknown,
            args: RevisionResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            return revisionService.sendEnvelope(
                user.id,
                { ...(args.input as object), envelopeId: args.envelopeId },
                args.idempotencyKey,
                getAuditContext(context)
            );
        },
        reissueEnvelope(
            _parent: unknown,
            args: RevisionResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            return revisionService.reissueEnvelope(
                user.id,
                { ...(args.input as object), envelopeId: args.envelopeId },
                args.idempotencyKey,
                getAuditContext(context)
            );
        },
        resendInvitation(
            _parent: unknown,
            args: RevisionResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            return revisionService.resendInvitation(
                user.id,
                args.envelopeId,
                args.recipientId,
                args.idempotencyKey,
                getAuditContext(context)
            );
        },
        voidEnvelope(
            _parent: unknown,
            args: RevisionResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            return revisionService.voidEnvelope(
                user.id,
                { ...(args.input as object), envelopeId: args.envelopeId },
                args.idempotencyKey,
                getAuditContext(context)
            );
        },
    },
};

const getAuditContext = (context: GraphQLContext) => ({
    ...(context.req.ip && { ipAddress: context.req.ip }),
    ...(context.req.get("user-agent") && {
        userAgent: context.req.get("user-agent"),
    }),
    ...(typeof context.req.id === "string" && { requestId: context.req.id }),
});
