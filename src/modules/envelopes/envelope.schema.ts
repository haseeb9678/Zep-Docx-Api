export const envelopeTypeDefs = /* GraphQL */ `
    enum EnvelopeStatus {
        DRAFT
        SENT
        IN_PROGRESS
        FINALIZING
        COMPLETED
        DECLINED
        VOIDED
        EXPIRED
    }

    enum EnvelopeSigningMode {
        SEQUENTIAL
        PARALLEL
    }

    enum EnvelopeSort {
        NEWEST
        OLDEST
    }

    type Envelope {
        id: ID!
        creatorId: ID!
        title: String!
        subject: String!
        message: String
        status: EnvelopeStatus!
        signingMode: EnvelopeSigningMode!
        shareSubmittedFields: Boolean!
        configurationVersion: Int!
        structuralVersion: Int!
        issuedConfigurationVersion: Int
        currentRevisionId: ID
        workingConfigurationDiffersFromIssuedRevision: Boolean!
        expiresAt: String
        sentAt: String
        completedAt: String
        voidedAt: String
        createdAt: String!
        updatedAt: String!
        document: EnvelopeDocument
        workingPdfDownloadUrl: String
        recipients: [EnvelopeRecipient!]!
    }

    type EnvelopePageInfo {
        hasNextPage: Boolean!
        endCursor: String
        page: Int
    }

    type EnvelopePage {
        items: [Envelope!]!
        pageInfo: EnvelopePageInfo!
        totalCount: Int
    }

    input CreateEnvelopeInput {
        title: String!
        subject: String!
        message: String
        signingMode: EnvelopeSigningMode
    }

    input UpdateEnvelopeInput {
        shareSubmittedFields: Boolean
        title: String
        subject: String
        message: String
        signingMode: EnvelopeSigningMode
        expiresAt: String
        expectedConfigurationVersion: Int
    }

    input EnvelopeDashboardRange {
        from: String!
        through: String!
    }

    type EnvelopeDashboardStatus {
        status: EnvelopeStatus!
        count: Int!
    }

    type EnvelopeDashboardDay {
        day: String!
        created: Int!
        sent: Int!
        completed: Int!
        drafts: Int!
        awaiting: Int!
        declined: Int!
    }

    type EnvelopeDashboardComparison {
        created: Int!
        drafts: Int!
        awaiting: Int!
        completed: Int!
        declined: Int!
    }

    type EnvelopeDashboard {
        total: Int!
        issued: Int!
        completed: Int!
        templateCount: Int!
        durationSamples: Int!
        averageCompletionHours: Float
        statuses: [EnvelopeDashboardStatus!]!
        days: [EnvelopeDashboardDay!]!
        previous: EnvelopeDashboardComparison!
    }

    extend type Query {
        myEnvelopeDashboard(range: EnvelopeDashboardRange!): EnvelopeDashboard!
        myEnvelopes(
            first: Int = 20
            after: String
            page: Int
            status: EnvelopeStatus
            statuses: [EnvelopeStatus!]
            search: String
            sort: EnvelopeSort
            createdFrom: String
            createdBefore: String
            includeTotal: Boolean
        ): EnvelopePage!
        envelope(id: ID!): Envelope!
    }

    extend type Mutation {
        createEnvelope(
            input: CreateEnvelopeInput!
            idempotencyKey: String!
        ): Envelope!
        updateEnvelope(id: ID!, input: UpdateEnvelopeInput!): Envelope!
        deleteEnvelope(id: ID!): Boolean!
    }
`;
