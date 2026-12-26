# API endpoint verification inventory

Candidate Lambda handler with API Gateway REST v1 fixtures. Protected calls used no credentials or customer data. Empty account requests and deliberately invalid signing inputs were used to exercise validation. An HTTP 200 GraphQL error is recorded with its extension code.

All results below are local. No production DB result or customer side effect was exercised. Authenticated workspace results and delivery remain blocked by the production release gates and lack of approved test credentials. Service categories identify the normal dependencies for successful calls.

| Layer | Method | Endpoint or operation | Required access | HTTP | Local check | Access or external dependency |
| --- | --- | --- | --- | --- | --- | --- |
| REST | GET | /health/db | Health probe bearer | 401 | Rejected | RDS |
| REST | POST | /api/auth/signup | Cognito account flow | 400 | Pass BAD_USER_INPUT | Cognito and RDS |
| REST | POST | /api/auth/confirm-signup | Cognito verification code | 400 | Pass BAD_USER_INPUT | Cognito and RDS |
| REST | POST | /api/auth/resend-confirmation | Cognito account flow | 400 | Pass BAD_USER_INPUT | Cognito and RDS |
| REST | POST | /api/auth/login | Cognito account flow | 400 | Pass BAD_USER_INPUT | Cognito and RDS |
| REST | POST | /api/auth/respond-to-challenge | Cognito challenge cookie and code | 400 | Pass BAD_USER_INPUT | Cognito and RDS |
| REST | POST | /api/auth/refresh | Refresh cookie | 401 | Pass UNAUTHENTICATED | Cognito and RDS |
| REST | POST | /api/auth/logout | Refresh cookie | 204 | Pass | Cognito and RDS |
| REST | POST | /api/auth/forgot-password | Cognito account flow | 400 | Pass BAD_USER_INPUT | Cognito and RDS |
| REST | POST | /api/auth/reset-password | Cognito verification code | 400 | Pass BAD_USER_INPUT | Cognito and RDS |
| REST | POST | /api/auth/change-password | Account bearer | 400 | Pass BAD_USER_INPUT | Cognito and RDS |
| REST | GET | /api/auth/me | Account bearer | 401 | Pass UNAUTHENTICATED | Cognito and RDS |
| REST | GET | /api/auth/sessions | Account bearer | 401 | Pass UNAUTHENTICATED | Cognito and RDS |
| REST | GET | /api/auth/identities | Account bearer | 401 | Pass UNAUTHENTICATED | Cognito and RDS |
| REST | POST | /api/auth/revoke-session | Account bearer | 401 | Pass UNAUTHENTICATED | Cognito and RDS |
| REST | GET | /health | Public | 200 | Pass | None |
| REST | GET | /health/dashboard | Development only | 404 | Pass, disabled for Lambda | None |
| REST | GET | /api/v1/envelopes/:id/revisions/:revisionId/finalization | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/envelopes/:id/revisions/:revisionId/artifacts | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/envelopes/:id/revisions/:revisionId/signed-document | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/envelopes/:id/revisions/:revisionId/audit-certificate | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | POST | /api/v1/envelopes/:id/revisions/:revisionId/finalization/retry | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | POST | /api/v1/envelopes/:id/save-as-template | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | POST | /api/v1/envelopes/:id/validate | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | POST | /api/v1/envelopes/:id/send | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | POST | /api/v1/envelopes/:id/reissue | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/envelopes/:id/revisions | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/envelopes/:id/revisions/:revisionId | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | POST | /api/v1/envelopes/:id/recipients/:recipientId/resend | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | POST | /api/v1/envelopes/:id/void | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/envelopes/:id/fields | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | POST | /api/v1/envelopes/:id/fields | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | PUT | /api/v1/envelopes/:id/fields/batch | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/envelopes/:id/fields/:fieldId | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | PATCH | /api/v1/envelopes/:id/fields/:fieldId | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | DELETE | /api/v1/envelopes/:id/fields/:fieldId | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | POST | /api/v1/envelopes/:id/document | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/envelopes/:id/document | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | PATCH | /api/v1/envelopes/:id/document | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | POST | /api/v1/envelopes/:id/document/replace | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | DELETE | /api/v1/envelopes/:id/document | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | POST | /api/v1/envelopes/:id/recipients | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/envelopes/:id/recipients | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | PATCH | /api/v1/envelopes/:id/recipients/order | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/envelopes/:id/recipients/:recipientId | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | PATCH | /api/v1/envelopes/:id/recipients/:recipientId | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | DELETE | /api/v1/envelopes/:id/recipients/:recipientId | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | POST | /api/v1/envelopes | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/envelopes | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/envelopes/:id | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | PATCH | /api/v1/envelopes/:id | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | DELETE | /api/v1/envelopes/:id | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/contacts | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/contacts/:id | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | POST | /api/v1/contacts | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | PATCH | /api/v1/contacts/:id | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | DELETE | /api/v1/contacts/:id | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/templates | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | POST | /api/v1/templates | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/templates/:id/preparation | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | PUT | /api/v1/templates/:id/document | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | POST | /api/v1/templates/:id/recipients | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | PUT | /api/v1/templates/:id/recipients/order | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | PATCH | /api/v1/templates/:id/recipients/:recipientId | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | DELETE | /api/v1/templates/:id/recipients/:recipientId | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | POST | /api/v1/templates/:id/fields/batch | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/templates/:id | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | PATCH | /api/v1/templates/:id | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | DELETE | /api/v1/templates/:id | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | POST | /api/v1/templates/:id/duplicate | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | POST | /api/v1/templates/:id/validate | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | POST | /api/v1/templates/:id/envelopes | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | POST | /api/v1/files/uploads | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | POST | /api/v1/files/:id/confirm | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/files/:id | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | POST | /api/v1/files/:id/download | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | DELETE | /api/v1/files/:id/upload | Workspace bearer | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/admin/access | Admin bearer and route role | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/admin/users | Admin bearer and route role | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/admin/users/:userId | Admin bearer and route role | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/admin/users/:userId/sessions | Admin bearer and route role | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/admin/users/:userId/auth-identities | Admin bearer and route role | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/admin/sessions | Admin bearer and route role | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/admin/activity | Admin bearer and route role | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/admin/users/:userId/activity | Admin bearer and route role | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/admin/users/:userId/activity/summary | Admin bearer and route role | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | GET | /api/v1/admin/audit-logs | Admin bearer and route role | 401 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| REST | POST | /api/v1/signing/exchange | Invitation token | 400 | Pass BAD_USER_INPUT | RDS and operation-specific services |
| REST | GET | /api/v1/signing/context | Signing credential | 400 | Pass BAD_USER_INPUT | RDS and operation-specific services |
| REST | GET | /api/v1/signing/fields | Signing credential | 400 | Pass BAD_USER_INPUT | RDS and operation-specific services |
| REST | POST | /api/v1/signing/consent | Signing credential | 400 | Pass BAD_USER_INPUT | RDS and operation-specific services |
| REST | POST | /api/v1/signing/signatures | Signing credential | 400 | Pass BAD_USER_INPUT | RDS and operation-specific services |
| REST | PATCH | /api/v1/signing/fields/batch | Signing credential | 400 | Pass BAD_USER_INPUT | RDS and operation-specific services |
| REST | POST | /api/v1/signing/validate | Signing credential | 400 | Pass BAD_USER_INPUT | RDS and operation-specific services |
| REST | POST | /api/v1/signing/submit | Signing credential | 400 | Pass BAD_USER_INPUT | RDS and operation-specific services |
| REST | POST | /api/v1/signing/approve | Signing credential | 400 | Pass BAD_USER_INPUT | RDS and operation-specific services |
| REST | POST | /api/v1/signing/decline | Signing credential | 400 | Pass BAD_USER_INPUT | RDS and operation-specific services |
| REST | POST | /api/v1/signing/session/end | Signing credential | 400 | Pass BAD_USER_INPUT | RDS and operation-specific services |
| GraphQL | POST query | _empty | Public | 200 | Pass | None |
| GraphQL | POST query | health | Public | 200 | Pass | None |
| GraphQL | POST query | me | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | workspaceRole | Account bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | accountVerification | Account bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | myEnvelopeDashboard | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | myEnvelopes | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | envelope | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | document | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | recipients | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | recipient | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | fields | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | field | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | envelopeRevisions | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | envelopeRevision | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | creatorSigningPreview | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | templatePreparation | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | myTemplates | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | template | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | myContacts | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | contact | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | signingContext | Signing credential | 200 | Pass BAD_USER_INPUT | RDS and operation-specific services |
| GraphQL | POST query | signingFields | Signing credential | 200 | Pass BAD_USER_INPUT | RDS and operation-specific services |
| GraphQL | POST query | signingDocumentDownloadUrl | Signing credential | 200 | Pass BAD_USER_INPUT | RDS and operation-specific services |
| GraphQL | POST query | validateSigningSubmission | Signing credential | 200 | Pass BAD_USER_INPUT | RDS and operation-specific services |
| GraphQL | POST query | finalizationStatus | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | envelopeArtifacts | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | signedDocumentDownloadUrl | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | auditCertificateDownloadUrl | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | verifyDocumentIntegrity | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | completionLinkInfo | Completion link token | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | completionArtifactDownloadUrl | Completion link token | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | fileAsset | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | envelopeActivity | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | adminAccess | Admin bearer and operation role | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | adminProfile | Admin bearer and operation role | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | adminUsers | Admin bearer and operation role | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | adminUser | Admin bearer and operation role | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | adminUserSessions | Admin bearer and operation role | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | adminUserAuthIdentities | Admin bearer and operation role | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | adminSessions | Admin bearer and operation role | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | adminActivity | Admin bearer and operation role | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | adminUserActivity | Admin bearer and operation role | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | adminAuditLogs | Admin bearer and operation role | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST query | adminUserActivitySummary | Admin bearer and operation role | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | _empty | Public | 200 | Pass | None |
| GraphQL | POST mutation | updateMyProfile | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | createEnvelope | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | updateEnvelope | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | deleteEnvelope | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | addDocument | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | updateDocument | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | replaceDocument | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | removeDocument | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | addRecipient | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | updateRecipient | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | removeRecipient | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | updateSigningOrder | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | addField | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | updateField | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | removeField | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | saveFields | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | validateEnvelope | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | sendEnvelope | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | reissueEnvelope | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | resendInvitation | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | voidEnvelope | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | attachTemplateDocument | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | addTemplateRecipient | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | updateTemplateRecipient | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | removeTemplateRecipient | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | reorderTemplateRecipients | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | saveTemplateFields | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | createTemplate | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | updateTemplate | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | deleteTemplate | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | duplicateTemplate | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | validateTemplate | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | createEnvelopeFromTemplate | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | saveEnvelopeAsTemplate | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | createContact | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | updateContact | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | deleteContact | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | setSigningDraftSharing | Signing credential | 200 | Pass BAD_USER_INPUT | RDS and operation-specific services |
| GraphQL | POST mutation | exchangeSigningInvitation | Invitation token | 200 | Pass BAD_USER_INPUT | RDS and operation-specific services |
| GraphQL | POST mutation | acceptElectronicConsent | Signing credential | 200 | Pass BAD_USER_INPUT | RDS and operation-specific services |
| GraphQL | POST mutation | requestSigningAssetUpload | Signing credential | 200 | Pass BAD_USER_INPUT | RDS and operation-specific services |
| GraphQL | POST mutation | confirmSigningAssetUpload | Signing credential | 200 | Pass BAD_USER_INPUT | RDS and operation-specific services |
| GraphQL | POST mutation | createSignature | Signing credential | 200 | Pass BAD_USER_INPUT | RDS and operation-specific services |
| GraphQL | POST mutation | saveSigningFields | Signing credential | 200 | Pass BAD_USER_INPUT | RDS and operation-specific services |
| GraphQL | POST mutation | submitSignature | Signing credential | 200 | Pass BAD_USER_INPUT | RDS and operation-specific services |
| GraphQL | POST mutation | approveEnvelope | Signing credential | 200 | Pass BAD_USER_INPUT | RDS and operation-specific services |
| GraphQL | POST mutation | declineEnvelope | Signing credential | 200 | Pass BAD_USER_INPUT | RDS and operation-specific services |
| GraphQL | POST mutation | endSigningSession | Signing credential | 200 | Pass BAD_USER_INPUT | RDS and operation-specific services |
| GraphQL | POST mutation | retryFinalization | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | requestFileUpload | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | confirmFileUpload | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | requestFileDownload | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | cancelFileUpload | Workspace bearer | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |
| GraphQL | POST mutation | updateAdminProfile | Admin bearer and operation role | 200 | Pass UNAUTHENTICATED | RDS and operation-specific services |

The standalone home page is intentionally omitted from AWS. Its root path is not a production API endpoint.
