export const recipientTypeDefs = /* GraphQL */ `
    enum RecipientRole {
        SIGNER
        APPROVER
        CC
    }

    enum RecipientStatus {
        PENDING
        SENT
        VIEWED
        SIGNED
        APPROVED
        DECLINED
    }

    type EnvelopeRecipient {
        id: ID!
        envelopeId: ID!
        name: String!
        email: String!
        phone: String
        company: String
        jobTitle: String
        role: RecipientRole!
        colorIndex: Int
        signingOrder: Int!
        status: RecipientStatus!
        viewedAt: String
        signedAt: String
        declinedAt: String
        createdAt: String!
        updatedAt: String!
    }

    type RecipientMutationResult {
        recipient: EnvelopeRecipient
        configurationVersion: Int!
    }

    type SigningOrderResult {
        signingMode: EnvelopeSigningMode!
        configurationVersion: Int!
        recipients: [EnvelopeRecipient!]!
    }

    input AddRecipientInput {
        name: String!
        email: String!
        role: RecipientRole!
        phone: String
        company: String
        jobTitle: String
        colorIndex: Int
    }

    input UpdateRecipientInput {
        name: String
        email: String
        phone: String
        company: String
        jobTitle: String
        role: RecipientRole
        expectedConfigurationVersion: Int
        colorIndex: Int
        clearAssignedFields: Boolean = false
    }

    input RemoveRecipientInput {
        clearAssignedFields: Boolean = false
    }

    input UpdateSigningOrderInput {
        signingMode: EnvelopeSigningMode!
        recipientIds: [ID!]
        expectedConfigurationVersion: Int!
    }

    extend type Query {
        recipients(envelopeId: ID!): [EnvelopeRecipient!]!
        recipient(envelopeId: ID!, recipientId: ID!): EnvelopeRecipient!
    }

    extend type Mutation {
        addRecipient(
            envelopeId: ID!
            input: AddRecipientInput!
            idempotencyKey: String!
        ): RecipientMutationResult!
        updateRecipient(
            envelopeId: ID!
            recipientId: ID!
            input: UpdateRecipientInput!
        ): RecipientMutationResult!
        removeRecipient(
            envelopeId: ID!
            recipientId: ID!
            input: RemoveRecipientInput
        ): RecipientMutationResult!
        updateSigningOrder(
            envelopeId: ID!
            input: UpdateSigningOrderInput!
        ): SigningOrderResult!
    }
`;
