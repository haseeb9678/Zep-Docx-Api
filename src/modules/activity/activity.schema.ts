export const activityTypeDefs = /* GraphQL */ `
    enum ActivityOrder {
        NEWEST_FIRST
        OLDEST_FIRST
    }

    input EnvelopeActivityFilter {
        eventTypes: [String!]
        recipientId: ID
        revisionId: ID
        from: String
        to: String
        order: ActivityOrder = NEWEST_FIRST
    }

    type EnvelopeActivityItem {
        id: ID!
        envelopeId: ID!
        eventType: String!
        actorType: String!
        actorName: String!
        createdAt: String!
        revisionId: ID
        revisionNumber: Int
        recipientId: ID
        recipientName: String
        entityType: String
        entityId: ID
        metadata: JSON!
        ipAddress: String
        userAgent: String
    }

    type EnvelopeActivityPageInfo {
        hasNextPage: Boolean!
        endCursor: String
    }

    type EnvelopeActivityPage {
        items: [EnvelopeActivityItem!]!
        pageInfo: EnvelopeActivityPageInfo!
    }

    extend type Query {
        envelopeActivity(
            envelopeId: ID!
            first: Int = 20
            after: String
            filter: EnvelopeActivityFilter
        ): EnvelopeActivityPage!
    }
`;
