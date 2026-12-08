export const finalizationTypeDefs = /* GraphQL */ `
    enum FinalizationStatus {
        NOT_REQUIRED
        PENDING
        PROCESSING
        COMPLETED
        FAILED
    }

    enum FinalizationArtifactType {
        SIGNED_PDF
        AUDIT_CERTIFICATE
        COMBINED_PACKAGE
    }

    type FinalizationStatusView {
        revisionId: ID!
        signingStatus: String!
        finalizationStatus: FinalizationStatus!
        requiredRecipientCount: Int!
        completedRecipientCount: Int!
        signedDocumentAvailable: Boolean!
        auditCertificateAvailable: Boolean!
        progressPercent: Int!
        processingStage: String!
        processingMessage: String!
        attemptCount: Int!
        startedAt: String
        updatedAt: String
        canRetry: Boolean!
        errorCode: String
    }

    type FinalizationArtifactView {
        artifactType: FinalizationArtifactType!
        filename: String!
        mimeType: String!
        sizeBytes: String!
        pageCount: Int
        checksumSha256: String!
        renderingVersion: Int!
        publishedAt: String!
    }

    type ArtifactDownloadView {
        url: String!
        filename: String!
        mimeType: String!
        expiresAt: String!
    }

    type CompletionLinkInfoView {
        title: String!
        revisionNumber: Int!
        canDownloadAuditCertificate: Boolean!
        signedDocumentAvailable: Boolean!
        auditCertificateAvailable: Boolean!
        finalizationStatus: FinalizationStatus!
        requiredRecipientCount: Int!
        completedRecipientCount: Int!
        progressPercent: Int!
        processingStage: String!
        processingMessage: String!
        attemptCount: Int!
        startedAt: String
        updatedAt: String
    }

    type IntegrityView {
        matches: Boolean!
        algorithm: String!
        artifactType: FinalizationArtifactType!
        revisionNumber: Int!
    }

    type RetryFinalizationView {
        revisionId: ID!
        status: JobStatus!
    }

    enum JobStatus {
        PENDING
        PROCESSING
        COMPLETED
        FAILED
    }

    extend type Query {
        finalizationStatus(envelopeId: ID!, revisionId: ID!): FinalizationStatusView!
        envelopeArtifacts(envelopeId: ID!, revisionId: ID!): [FinalizationArtifactView!]!
        signedDocumentDownloadUrl(envelopeId: ID!, revisionId: ID!, attachment: Boolean = false): ArtifactDownloadView!
        auditCertificateDownloadUrl(envelopeId: ID!, revisionId: ID!, attachment: Boolean = false): ArtifactDownloadView!
        verifyDocumentIntegrity(envelopeId: ID!, revisionId: ID!, artifactType: FinalizationArtifactType!, sha256: String!): IntegrityView!
        completionLinkInfo(accessToken: String!): CompletionLinkInfoView!
        completionArtifactDownloadUrl(accessToken: String!, artifactType: FinalizationArtifactType!, attachment: Boolean = true): ArtifactDownloadView!
    }

    extend type Mutation {
        retryFinalization(envelopeId: ID!, revisionId: ID!, idempotencyKey: String!): RetryFinalizationView!
    }
`;
