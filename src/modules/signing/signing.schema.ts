export const signingTypeDefs = /* GraphQL */ `
    enum SignatureArtifactMethod {
        TYPED
        DRAWN
        UPLOADED
    }

    type SigningExchangeResult {
        signingCredential: String!
        credentialExpiresAt: String
        revisionId: ID!
        revisionRecipientId: ID!
    }

    type SigningRecipientView {
        name: String!
        email: String!
        role: RecipientRole!
        status: String!
    }

    type SigningDocumentView {
        name: String!
        pageCount: Int!
    }

    type SigningDocumentDownloadView {
        downloadUrl: String!
        expiresAt: String!
    }

    type SigningAssetUploadResult {
        assetId: ID!
        uploadUrl: String!
        method: String!
        requiredHeaders: [FileRequestHeader!]!
        expiresAt: String!
        maxSizeBytes: Int!
    }

    type VerifiedSigningAssetView {
        assetId: ID!
        checksum: String!
        mimeType: String!
        sizeBytes: Int!
    }

    type SigningPermissions {
        canView: Boolean!
        canEditDraftFields: Boolean!
        canSubmit: Boolean!
        canDecline: Boolean!
        canApprove: Boolean!
    }

    type SigningProgressView {
        requiredFields: Int!
        completedRequiredFields: Int!
    }

    type SigningContextView {
        shareSavedDrafts: Boolean!
        revisionId: ID!
        revisionNumber: Int!
        title: String!
        senderName: String
        recipient: SigningRecipientView!
        document: SigningDocumentView!
        consentRequired: Boolean!
        consentAccepted: Boolean!
        consentPolicyVersion: String!
        consentText: String!
        permissions: SigningPermissions!
        progress: SigningProgressView!
    }

    type SigningFieldView {
        fieldId: ID!
        recipientId: ID!
        assignedToViewer: Boolean!
        type: DocumentFieldType!
        label: String
        placeholder: String
        pageNumber: Int!
        x: Float!
        y: Float!
        width: Float!
        height: Float!
        required: Boolean!
        readOnly: Boolean!
        valueSource: DocumentFieldValueSource!
        configuration: JSON
        radioGroupId: String
        value: JSON
        status: String!
        signatureArtifactId: ID
        signatureMethod: SignatureArtifactMethod
        signatureText: String
        signatureStyleId: String
        signaturePreviewUrl: String
    }

    type ConsentAcceptanceView {
        accepted: Boolean!
        policyVersion: String!
        acceptedAt: String!
        idempotentReplay: Boolean!
    }

    type SignatureArtifactView {
        artifactId: ID!
        checksum: String!
        method: SignatureArtifactMethod!
    }

    type SigningFieldSaveView {
        fieldId: ID!
        value: JSON
        status: String!
    }

    type SigningValidationIssue {
        code: String!
        fieldId: ID
        pageNumber: Int
        message: String!
    }

    type SigningValidationView {
        valid: Boolean!
        requiredFieldCount: Int!
        completedRequiredFieldCount: Int!
        errors: [SigningValidationIssue!]!
    }

    type SigningSubmissionView {
        envelopeId: ID!
        revisionId: ID!
        status: String!
        completedAt: String!
        completionAccessToken: String
    }

    type ApprovalView {
        envelopeId: ID!
        revisionId: ID!
        approvedAt: String!
        status: String
        completionAccessToken: String
    }

    input ExchangeSigningInvitationInput {
        invitationToken: String!
    }

    input AcceptElectronicConsentInput {
        signingCredential: String!
        confirmElectronicConsent: Boolean!
    }

    input CreateSignatureArtifactInput {
        signingCredential: String!
        method: SignatureArtifactMethod!
        fieldId: ID
        adoptedText: String
        styleId: String
        assetId: ID
    }

    input RequestSigningAssetUploadInput {
        signingCredential: String!
        fieldId: ID!
        sizeBytes: Int!
    }

    input ConfirmSigningAssetUploadInput {
        signingCredential: String!
        fieldId: ID!
        assetId: ID!
    }

    input SigningFieldUpdateInput {
        fieldId: ID!
        value: JSON
        signatureArtifactId: ID
    }

    input SaveSigningFieldsInput {
        signingCredential: String!
        updates: [SigningFieldUpdateInput!]!
    }

    input SubmitSignatureInput {
        signingCredential: String!
        revisionId: ID!
        confirmSigningIntent: Boolean!
    }

    input ApproveEnvelopeInput {
        signingCredential: String!
        revisionId: ID!
        confirmApproval: Boolean!
    }

    input DeclineEnvelopeInput {
        signingCredential: String!
        revisionId: ID!
        confirmDecline: Boolean!
        reason: String
    }

    extend type Query {
        signingContext(signingCredential: String!): SigningContextView!
        signingFields(signingCredential: String!): [SigningFieldView!]!
        signingDocumentDownloadUrl(signingCredential: String!): SigningDocumentDownloadView!
        validateSigningSubmission(signingCredential: String!): SigningValidationView!
    }

    extend type Mutation {
        setSigningDraftSharing(signingCredential: String!, enabled: Boolean!): Boolean!
        exchangeSigningInvitation(input: ExchangeSigningInvitationInput!): SigningExchangeResult!
        acceptElectronicConsent(input: AcceptElectronicConsentInput!, idempotencyKey: String): ConsentAcceptanceView!
        requestSigningAssetUpload(input: RequestSigningAssetUploadInput!): SigningAssetUploadResult!
        confirmSigningAssetUpload(input: ConfirmSigningAssetUploadInput!): VerifiedSigningAssetView!
        createSignature(input: CreateSignatureArtifactInput!, idempotencyKey: String!): SignatureArtifactView!
        saveSigningFields(input: SaveSigningFieldsInput!, idempotencyKey: String!): [SigningFieldSaveView!]!
        submitSignature(input: SubmitSignatureInput!, idempotencyKey: String!): SigningSubmissionView!
        approveEnvelope(input: ApproveEnvelopeInput!, idempotencyKey: String!): ApprovalView!
        declineEnvelope(input: DeclineEnvelopeInput!, idempotencyKey: String!): JSON!
        endSigningSession(signingCredential: String!): JSON!
    }
`;
