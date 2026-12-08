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
        recipients: [EnvelopeRecipient!]!
    }

    type EnvelopePageInfo {
        hasNextPage: Boolean!
        endCursor: String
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
        title: String
        subject: String
        message: String
        signingMode: EnvelopeSigningMode
        expiresAt: String
        expectedConfigurationVersion: Int
    }

    extend type Query {
        myEnvelopes(
            first: Int = 20
            after: String
            status: EnvelopeStatus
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
