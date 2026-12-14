import type { GraphQLContext } from "../../graphql/context.js";
import { adminAuditService } from "./admin-audit.service.js";

export const adminAuditTypeDefs = /* GraphQL */ `
    enum AdminAuditCategory {
        AUTHENTICATION SECURITY IDENTITY SESSION ENVELOPE DOCUMENT SIGNING TEMPLATE CONTACT FINALIZATION EMAIL ADMINISTRATION
    }
    enum AdminAuditOutcome { SUCCESS FAILURE }
    enum AdminAuditRelationship { ACTOR TARGET }
    input AdminAuditFilters {
        first: Int
        after: String
        category: AdminAuditCategory
        eventType: String
        outcome: AdminAuditOutcome
        relationship: AdminAuditRelationship
        from: String
        to: String
    }
    input AdminAuditWindow { from: String, to: String }
    type AdminRecordedActivity {
        id: ID!
        category: AdminAuditCategory!
        eventType: String!
        title: String!
        outcome: AdminAuditOutcome!
        createdAt: String!
        actorType: String!
        actorUserId: ID
        actorRecipientId: ID
        targetUserId: ID
        entityType: String
        entityId: ID
        envelopeId: ID
        envelopeRevisionId: ID
        templateId: ID
        provider: AdminAuthProvider
        platform: String
    }
    type AdminAuditPageInfo { endCursor: String, hasNextPage: Boolean! }
    type AdminRecordedActivityPage { items: [AdminRecordedActivity!]!, pageInfo: AdminAuditPageInfo! }
    type AdminRecordedActivitySummary {
        total: Int!
        successfulLogins: Int!
        failedLogins: Int!
        security: Int!
        identities: Int!
        sessions: Int!
        envelopes: Int!
    }
    extend type Query {
        adminUserActivity(userId: ID!, input: AdminAuditFilters): AdminRecordedActivityPage!
        adminAuditLogs(userId: ID, input: AdminAuditFilters): AdminRecordedActivityPage!
        adminUserActivitySummary(userId: ID!, input: AdminAuditWindow): AdminRecordedActivitySummary!
    }
`;

function defined(input?: Record<string, unknown> | null) {
    return Object.fromEntries(Object.entries(input ?? {}).filter(([, value]) => value != null));
}

type Args = { userId: string; input?: Record<string, unknown> | null };
export const adminAuditResolvers = {
    Query: {
        adminUserActivity: (_: unknown, args: Args, context: GraphQLContext) =>
            adminAuditService.list(context.user, defined(args.input), args.userId),
        adminAuditLogs: (_: unknown, args: Omit<Args, "userId"> & { userId?: string | null }, context: GraphQLContext) =>
            adminAuditService.list(context.user, defined(args.input), args.userId ?? undefined),
        adminUserActivitySummary: (_: unknown, args: Args, context: GraphQLContext) =>
            adminAuditService.summary(context.user, args.userId, defined(args.input)),
    },
};
