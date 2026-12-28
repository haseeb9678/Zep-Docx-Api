# GraphQL API reference

Send GraphQL requests to `POST /graphql` with JSON. Safe query GET is also exposed through the deployed route where Apollo requirements are satisfied. Use the [REST authentication routes](authentication.md) for login and session lifecycle.

Protected workspace operations use the same Bearer token as REST. Recipient and completion operations declare their own signing credentials or completion tokens. Apollo reports operation errors in the GraphQL `errors` array, so inspect the response body even when the transport returns HTTP 200. Use bounded selections and cursor pagination, and give mutations their documented idempotency keys.

## Examples

```graphql
query Health {
  health { success message uptime timestamp }
}

query CurrentAccount {
  me { id email firstName }
}
```

The account query needs a bearer token. The health query can be sent without one. The [Postman collections](postman.md) contain additional request bodies and variable examples from the existing exports. The [merged schema source](../../src/graphql/schema.ts) is authoritative for input types, results, and nullability.

## Queries

| Operation | Arguments | Returns |
| --- | --- | --- |
| `accountVerification` | None | `AccountVerification!` |
| `adminAccess` | None | `AdminAccess!` |
| `adminActivity` | `userId: ID`, `input: AdminPageInput` | `AdminActivityPage!` |
| `adminAuditLogs` | `userId: ID`, `input: AdminAuditFilters` | `AdminRecordedActivityPage!` |
| `adminProfile` | None | `User!` |
| `adminSessions` | `input: AdminSessionsInput` | `AdminSessionsPage!` |
| `adminUser` | `userId: ID!` | `AdminUser!` |
| `adminUserActivity` | `userId: ID!`, `input: AdminAuditFilters` | `AdminRecordedActivityPage!` |
| `adminUserActivitySummary` | `userId: ID!`, `input: AdminAuditWindow` | `AdminRecordedActivitySummary!` |
| `adminUserAuthIdentities` | `userId: ID!`, `input: AdminPageInput` | `AdminIdentitiesPage!` |
| `adminUsers` | `input: AdminUsersInput` | `AdminUsersPage!` |
| `adminUserSessions` | `userId: ID!`, `input: AdminSessionsInput` | `AdminSessionsPage!` |
| `auditCertificateDownloadUrl` | `envelopeId: ID!`, `revisionId: ID!`, `attachment: Boolean` | `ArtifactDownloadView!` |
| `completionArtifactDownloadUrl` | `accessToken: String!`, `artifactType: FinalizationArtifactType!`, `attachment: Boolean` | `ArtifactDownloadView!` |
| `completionLinkInfo` | `accessToken: String!` | `CompletionLinkInfoView!` |
| `contact` | `id: ID!` | `Contact!` |
| `creatorSigningPreview` | `envelopeId: ID!`, `revisionId: ID!`, `knownVersion: String` | `CreatorSigningPreview!` |
| `document` | `envelopeId: ID!` | `EnvelopeDocument` |
| `envelope` | `id: ID!` | `Envelope!` |
| `envelopeActivity` | `envelopeId: ID!`, `first: Int`, `after: String`, `filter: EnvelopeActivityFilter` | `EnvelopeActivityPage!` |
| `envelopeArtifacts` | `envelopeId: ID!`, `revisionId: ID!` | `[FinalizationArtifactView!]!` |
| `envelopeRevision` | `envelopeId: ID!`, `revisionId: ID!` | `EnvelopeRevisionDetail!` |
| `envelopeRevisions` | `envelopeId: ID!`, `first: Int`, `after: String` | `EnvelopeRevisionPage!` |
| `field` | `envelopeId: ID!`, `fieldId: ID!` | `DocumentField!` |
| `fields` | `envelopeId: ID!` | `[DocumentField!]!` |
| `fileAsset` | `id: ID!` | `FileAsset!` |
| `finalizationStatus` | `envelopeId: ID!`, `revisionId: ID!` | `FinalizationStatusView!` |
| `health` | None | `Health!` |
| `me` | None | `User!` |
| `myContacts` | `first: Int`, `after: String`, `search: String`, `sort: ContactSort`, `page: Int` | `ContactPage!` |
| `myEnvelopeDashboard` | `range: EnvelopeDashboardRange!` | `EnvelopeDashboard!` |
| `myEnvelopes` | `first: Int`, `after: String`, `page: Int`, `status: EnvelopeStatus`, `statuses: [EnvelopeStatus!]`, `search: String`, `sort: EnvelopeSort`, `createdFrom: String`, `createdBefore: String`, `includeTotal: Boolean` | `EnvelopePage!` |
| `myTemplates` | `first: Int`, `after: String`, `status: TemplateStatus`, `search: String`, `sort: TemplateSort`, `page: Int` | `TemplatePage!` |
| `recipient` | `envelopeId: ID!`, `recipientId: ID!` | `EnvelopeRecipient!` |
| `recipients` | `envelopeId: ID!` | `[EnvelopeRecipient!]!` |
| `signedDocumentDownloadUrl` | `envelopeId: ID!`, `revisionId: ID!`, `attachment: Boolean` | `ArtifactDownloadView!` |
| `signingContext` | `signingCredential: String!` | `SigningContextView!` |
| `signingDocumentDownloadUrl` | `signingCredential: String!` | `SigningDocumentDownloadView!` |
| `signingFields` | `signingCredential: String!` | `[SigningFieldView!]!` |
| `template` | `id: ID!` | `Template!` |
| `templatePreparation` | `id: ID!` | `TemplatePreparation!` |
| `validateSigningSubmission` | `signingCredential: String!` | `SigningValidationView!` |
| `verifyDocumentIntegrity` | `envelopeId: ID!`, `revisionId: ID!`, `artifactType: FinalizationArtifactType!`, `sha256: String!` | `IntegrityView!` |
| `workspaceRole` | None | `UserRole!` |

## Mutations

| Operation | Arguments | Returns |
| --- | --- | --- |
| `acceptElectronicConsent` | `input: AcceptElectronicConsentInput!`, `idempotencyKey: String` | `ConsentAcceptanceView!` |
| `addDocument` | `envelopeId: ID!`, `input: AddDocumentInput!`, `idempotencyKey: String!` | `DocumentMutationResult!` |
| `addField` | `envelopeId: ID!`, `input: DocumentFieldInput!`, `idempotencyKey: String!` | `FieldMutationResult!` |
| `addRecipient` | `envelopeId: ID!`, `input: AddRecipientInput!`, `idempotencyKey: String!` | `RecipientMutationResult!` |
| `addTemplateRecipient` | `id: ID!`, `input: AddTemplateRecipientInput!` | `TemplateRecipient!` |
| `approveEnvelope` | `input: ApproveEnvelopeInput!`, `idempotencyKey: String!` | `ApprovalView!` |
| `attachTemplateDocument` | `id: ID!`, `sourceAssetId: ID!`, `clearFields: Boolean`, `expectedConfigurationVersion: Int` | `TemplateDocument!` |
| `cancelFileUpload` | `assetId: ID!` | `Boolean!` |
| `confirmFileUpload` | `assetId: ID!` | `FileAsset!` |
| `confirmSigningAssetUpload` | `input: ConfirmSigningAssetUploadInput!` | `VerifiedSigningAssetView!` |
| `createContact` | `input: CreateContactInput!` | `Contact!` |
| `createEnvelope` | `input: CreateEnvelopeInput!`, `idempotencyKey: String!` | `Envelope!` |
| `createEnvelopeFromTemplate` | `templateId: ID!`, `input: CreateEnvelopeFromTemplateInput!`, `idempotencyKey: String!` | `EnvelopeFromTemplateResult!` |
| `createSignature` | `input: CreateSignatureArtifactInput!`, `idempotencyKey: String!` | `SignatureArtifactView!` |
| `createTemplate` | `input: CreateTemplateInput!`, `idempotencyKey: String!` | `Template!` |
| `declineEnvelope` | `input: DeclineEnvelopeInput!`, `idempotencyKey: String!` | `JSON!` |
| `deleteContact` | `id: ID!` | `Boolean!` |
| `deleteEnvelope` | `id: ID!` | `Boolean!` |
| `deleteTemplate` | `id: ID!` | `Boolean!` |
| `duplicateTemplate` | `id: ID!`, `input: DuplicateTemplateInput`, `idempotencyKey: String!` | `Template!` |
| `endSigningSession` | `signingCredential: String!` | `JSON!` |
| `exchangeSigningInvitation` | `input: ExchangeSigningInvitationInput!` | `SigningExchangeResult!` |
| `reissueEnvelope` | `envelopeId: ID!`, `input: ReissueEnvelopeInput!`, `idempotencyKey: String!` | `EnvelopeIssuanceResult!` |
| `removeDocument` | `envelopeId: ID!`, `input: RemoveDocumentInput` | `DocumentMutationResult!` |
| `removeField` | `envelopeId: ID!`, `fieldId: ID!` | `FieldMutationResult!` |
| `removeRecipient` | `envelopeId: ID!`, `recipientId: ID!`, `input: RemoveRecipientInput` | `RecipientMutationResult!` |
| `removeTemplateRecipient` | `id: ID!`, `recipientId: ID!`, `input: RemoveTemplateRecipientInput` | `Boolean!` |
| `reorderTemplateRecipients` | `id: ID!`, `recipientIds: [ID!]!` | `[TemplateRecipient!]!` |
| `replaceDocument` | `envelopeId: ID!`, `input: ReplaceDocumentInput!` | `DocumentMutationResult!` |
| `requestFileDownload` | `assetId: ID!` | `FileDownloadRequest!` |
| `requestFileUpload` | `input: RequestFileUploadInput!` | `FileUploadRequest!` |
| `requestSigningAssetUpload` | `input: RequestSigningAssetUploadInput!` | `SigningAssetUploadResult!` |
| `resendInvitation` | `envelopeId: ID!`, `recipientId: ID!`, `idempotencyKey: String!` | `EnvelopeIssuanceResult!` |
| `retryFinalization` | `envelopeId: ID!`, `revisionId: ID!`, `idempotencyKey: String!` | `RetryFinalizationView!` |
| `saveEnvelopeAsTemplate` | `input: SaveEnvelopeAsTemplateInput!`, `idempotencyKey: String!` | `Template!` |
| `saveFields` | `envelopeId: ID!`, `input: SaveDocumentFieldsInput!`, `idempotencyKey: String!` | `FieldMutationResult!` |
| `saveSigningFields` | `input: SaveSigningFieldsInput!`, `idempotencyKey: String!` | `[SigningFieldSaveView!]!` |
| `saveTemplateFields` | `id: ID!`, `input: SaveDocumentFieldsInput!`, `idempotencyKey: String!` | `TemplateFieldBatchResult!` |
| `sendEnvelope` | `envelopeId: ID!`, `input: SendEnvelopeInput!`, `idempotencyKey: String!` | `EnvelopeIssuanceResult!` |
| `setSigningDraftSharing` | `signingCredential: String!`, `enabled: Boolean!` | `Boolean!` |
| `submitSignature` | `input: SubmitSignatureInput!`, `idempotencyKey: String!` | `SigningSubmissionView!` |
| `updateAdminProfile` | `input: UpdateUserProfileInput!` | `User!` |
| `updateContact` | `id: ID!`, `input: UpdateContactInput!` | `Contact!` |
| `updateDocument` | `envelopeId: ID!`, `input: UpdateDocumentInput!` | `DocumentMutationResult!` |
| `updateEnvelope` | `id: ID!`, `input: UpdateEnvelopeInput!` | `Envelope!` |
| `updateField` | `envelopeId: ID!`, `fieldId: ID!`, `input: UpdateDocumentFieldInput!` | `FieldMutationResult!` |
| `updateMyProfile` | `input: UpdateUserProfileInput!` | `User!` |
| `updateRecipient` | `envelopeId: ID!`, `recipientId: ID!`, `input: UpdateRecipientInput!` | `RecipientMutationResult!` |
| `updateSigningOrder` | `envelopeId: ID!`, `input: UpdateSigningOrderInput!` | `SigningOrderResult!` |
| `updateTemplate` | `id: ID!`, `input: UpdateTemplateInput!` | `Template!` |
| `updateTemplateRecipient` | `id: ID!`, `recipientId: ID!`, `input: UpdateTemplateRecipientInput!` | `TemplateRecipient!` |
| `validateEnvelope` | `envelopeId: ID!` | `EnvelopeValidationResult!` |
| `validateTemplate` | `id: ID!` | `TemplateValidationResult!` |
| `voidEnvelope` | `envelopeId: ID!`, `input: VoidEnvelopeInput!`, `idempotencyKey: String!` | `EnvelopeIssuanceResult!` |
