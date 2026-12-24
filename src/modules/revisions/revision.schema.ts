export const revisionTypeDefs = /* GraphQL */ `
    enum RevisionWorkflowStatus {
        PENDING
        ACCEPTED
        IN_PROGRESS
        COMPLETED
        DECLINED
        VOIDED
        EXPIRED
        SUPERSEDED
    }

    enum RevisionRecipientStatus {
        WAITING
        ELIGIBLE
        INVITED
        VIEWED
        COMPLETED
        DECLINED
        VOIDED
        EXPIRED
        SUPERSEDED
    }

    enum InvitationEmailStatus {
        NOT_SENT
        QUEUED
        SENDING
        SENT
        ACCEPTED
        WAITING
        RETRY_SCHEDULED
        REVOKED
        FAILED
        SUPPRESSED
    }

    type EnvelopeValidationIssue {
        code: String!
        message: String!
        recipientId: ID
        fieldId: ID
    }

    type EnvelopeValidationResult {
        valid: Boolean!
        configurationVersion: Int!
        structuralVersion: Int!
        errors: [EnvelopeValidationIssue!]!
        warnings: [EnvelopeValidationIssue!]!
    }

    type EnvelopeIssuanceResult {
        success: Boolean!
        envelopeId: ID!
        revisionId: ID!
        revisionNumber: Int!
        status: EnvelopeStatus!
        configurationVersion: Int!
        invitationStatus: String!
        eligibleRecipientCount: Int!
        issuedAt: String!
    }

    type RevisionRecipientSummary {
        id: ID!
        recipientId: ID!
        name: String!
        email: String!
        role: RecipientRole!
        signingOrder: Int!
        status: RevisionRecipientStatus!
        invitationEmailStatus: InvitationEmailStatus!
        invitationEmailAcceptedAt: String
        invitationEmailSuppressionReason: String
        invitationEmailRetryAt: String
        invitedAt: String
        viewedAt: String
        completedAt: String
        declinedAt: String
    }

    type EnvelopeRevisionSummary {
        id: ID!
        revisionNumber: Int!
        configurationVersion: Int!
        issuedAt: String!
        contentHash: String!
        snapshotHash: String!
        createdById: ID!
        workflowStatus: RevisionWorkflowStatus!
        isCurrent: Boolean!
    }

    type EnvelopeRevisionPageInfo {
        hasNextPage: Boolean!
        endCursor: String
    }

    type EnvelopeRevisionPage {
        items: [EnvelopeRevisionSummary!]!
        pageInfo: EnvelopeRevisionPageInfo!
    }

    type EnvelopeRevisionDetail {
        id: ID!
        envelopeId: ID!
        revisionNumber: Int!
        configurationVersion: Int!
        issuedAt: String!
        reason: String
        contentHash: String!
        snapshotHash: String!
        snapshot: JSON
        workflowStatus: RevisionWorkflowStatus!
        recipients: [RevisionRecipientSummary!]!
    }

    type CreatorSigningPreviewRecipient {
        recipientId: ID!
        name: String!
        role: RecipientRole!
        signingOrder: Int!
        status: RevisionRecipientStatus!
        completedAt: String
    }

    type CreatorSigningPreviewField {
        savedDraft: Boolean!
        fieldId: ID!
        recipientId: ID!
        type: DocumentFieldType!
        label: String
        pageNumber: Int!
        x: Float!
        y: Float!
        width: Float!
        height: Float!
        required: Boolean!
        configuration: JSON
        radioGroupId: String
        value: JSON
        submittedAt: String
        signatureMethod: SignatureArtifactMethod
        signatureText: String
        signatureStyleId: String
        signaturePreviewUrl: String
    }

    type CreatorSigningPreview {
        previewVersion: String!
        unchanged: Boolean!
        live: Boolean!
        revisionId: ID!
        revisionNumber: Int!
        sourceAssetId: ID
        sourceDownloadUrl: String
        envelopeStatus: EnvelopeStatus!
        signingMode: EnvelopeSigningMode
        recipients: [CreatorSigningPreviewRecipient!]!
        fields: [CreatorSigningPreviewField!]!
    }

    input SendEnvelopeInput {
        expectedConfigurationVersion: Int!
    }

    input ReissueEnvelopeInput {
        expectedConfigurationVersion: Int!
        expectedCurrentRevisionId: ID!
        reason: String!
        confirmReissue: Boolean!
    }

    input VoidEnvelopeInput {
        expectedCurrentRevisionId: ID!
        reason: String!
    }

    extend type Query {
        envelopeRevisions(envelopeId: ID!, first: Int = 20, after: String): EnvelopeRevisionPage!
        envelopeRevision(envelopeId: ID!, revisionId: ID!): EnvelopeRevisionDetail!
        creatorSigningPreview(envelopeId: ID!, revisionId: ID!, knownVersion: String): CreatorSigningPreview!
    }

    extend type Mutation {
        validateEnvelope(envelopeId: ID!): EnvelopeValidationResult!
        sendEnvelope(envelopeId: ID!, input: SendEnvelopeInput!, idempotencyKey: String!): EnvelopeIssuanceResult!
        reissueEnvelope(envelopeId: ID!, input: ReissueEnvelopeInput!, idempotencyKey: String!): EnvelopeIssuanceResult!
        resendInvitation(envelopeId: ID!, recipientId: ID!, idempotencyKey: String!): EnvelopeIssuanceResult!
        voidEnvelope(envelopeId: ID!, input: VoidEnvelopeInput!, idempotencyKey: String!): EnvelopeIssuanceResult!
    }
`;
