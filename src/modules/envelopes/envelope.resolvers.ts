import { requireUserWorkspace } from "../../common/guards/auth.guard.js";
import type { GraphQLContext } from "../../graphql/context.js";
import { envelopeService } from "./envelope.service.js";
import { getEnvelopeDashboard } from "./envelope-dashboard.service.js";
import type { EnvelopeAuditContext } from "./envelope.types.js";

interface EnvelopeResolverArgs {
    id?: unknown;
    input?: unknown;
    idempotencyKey?: unknown;
    first?: unknown;
    after?: unknown;
    page?: unknown;
    status?: unknown;
    statuses?: unknown;
    search?: unknown;
    sort?: unknown;
    createdFrom?: unknown;
    createdBefore?: unknown;
    includeTotal?: unknown;
}

export const envelopeResolvers = {
    Query: {
        myEnvelopeDashboard(_parent: unknown, args: { range: unknown }, context: GraphQLContext) {
            return getEnvelopeDashboard(requireUserWorkspace(context.user).id, args.range);
        },
        myEnvelopes(
            _parent: unknown,
            args: EnvelopeResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            return envelopeService.listMyEnvelopes(user.id, args);
        },
        envelope(
            _parent: unknown,
            args: EnvelopeResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            return envelopeService.getEnvelope(user.id, args.id);
        },
    },
    Mutation: {
        createEnvelope(
            _parent: unknown,
            args: EnvelopeResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            return envelopeService.createEnvelope(
                user.id,
                args.input,
                args.idempotencyKey,
                getAuditContext(context)
            );
        },
        updateEnvelope(
            _parent: unknown,
            args: EnvelopeResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            return envelopeService.updateEnvelope(
                user.id,
                args.id,
                args.input,
                getAuditContext(context)
            );
        },
        async deleteEnvelope(
            _parent: unknown,
            args: EnvelopeResolverArgs,
            context: GraphQLContext
        ): Promise<boolean> {
            const user = requireUserWorkspace(context.user);
            await envelopeService.deleteEnvelope(
                user.id,
                args.id,
                getAuditContext(context)
            );
            return true;
        },
    },
};

const getAuditContext = (context: GraphQLContext): EnvelopeAuditContext => ({
    ...(context.req.ip && { ipAddress: context.req.ip }),
    ...(context.req.get("user-agent") && {
        userAgent: context.req.get("user-agent"),
    }),
    ...(typeof context.req.id === "string" && {
        requestId: context.req.id,
    }),
});
