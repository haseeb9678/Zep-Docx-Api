# Zep docx

> Historical record. See the [current documentation](../../README.md) for supported contracts and operational guidance.
## 1. Envelope API and Angular integration guide

| Item | Baseline |
| --- | --- |
| Version | 1.0 |
| Documentation date | 11 December 2026 |
| Audience | Angular developers implementing the creator workspace and recipient portal |
| Backend source | `main` at `37a123d6dfae267ca87293aaf22ae077fce76ea3`. The checkout also contained an independent local environment example edit by the final review. |
| Next.js reference | `main` at `5d48794f7574f872fb9d5e38f67ab2c3b5839461`. The checkout had unrelated working-tree changes. The guide uses the visible workspace source and identifies reference files below. |
| Verification | Source-derived contracts and examples. See `30 for test coverage and verification labels. |

## 2. Contents

- [3. Scope](#3-scope), [4. Connectivity](#4-connectivity), [5. Authentication](#5-authentication)
- [6. Lifecycle](#6-lifecycle), [7. Workflows](#7-workflows), [8. API inventory](#8-api-inventory)
- [9. Envelopes](#9-envelopes), [10. Documents](#10-documents), [11. Recipients](#11-recipients), [12. PDF coordinates](#12-pdf-coordinates)
- [13. Fields](#13-fields), [14. Batch synchronization](#14-batch-synchronization), [15. Settings](#15-settings), [16. Review and send](#16-review-and-send)
- [17. Revisions](#17-revisions), [18. Signing](#18-signing), [19. Finalization](#19-finalization), [20. Downloads](#20-downloads)
- [21. Templates and contacts](#21-templates-and-contacts), [22. Permissions](#22-permissions), [23. Angular architecture](#23-angular-architecture), [24. Next.js mapping](#24-nextjs-mapping)
- [25. Screens](#25-screens), [26. Internship agreement](#26-internship-agreement), [27. Recovery](#27-recovery), [28. Performance and security](#28-performance-and-security)
- [29. Postman](#29-postman), [30. Source verification](#30-source-verification), [31. Limitations and discrepancies](#31-limitations-and-discrepancies), [32. Angular checklist](#32-angular-checklist), [33. Sources](#33-sources)
- [Appendix A. REST contracts](#appendix-a-rest-contracts), [Appendix B. GraphQL contracts](#appendix-b-graphql-contracts), [Appendix C. GraphQL model tables](#appendix-c-graphql-model-tables)

## 3. Scope

The creator flow starts with a draft or a template and ends with an issued revision and, after signing, a published signed PDF and audit certificate. The recipient portal has its own credentials and permissions. The backend uses Node.js 24, TypeScript, Express 5, Apollo GraphQL, Zod, PostgreSQL and Prisma, S3-compatible object storage, pdf-lib, a transactional outbox and background workers. Jobs may run locally or through signed QStash callbacks. Email delivery can use Amazon SES.

The same Express app serves standalone and Vercel traffic. REST and GraphQL overlap, but the actual registrations determine availability. Angular examples are recommendations, and API examples are synthetic. The workflow includes read-only artifact and activity queries and excludes infrastructure endpoints from the client inventory.

## 4. Connectivity

| Setting | Value |
| --- | --- |
| Local backend | `http://localhost:5000` using `server/.env.example` |
| Configured deployed backend | `https://zep-docx-api.vercel.app` appears as `PUBLIC_BACKEND_URL` in local production configuration. Public health verification was unavailable, so deployment reachability and parity are **UNVERIFIED**. |
| REST base | `{BACKEND_ORIGIN}/api/v1` |
| GraphQL | `POST {BACKEND_ORIGIN}/graphql`, `Content-Type: application/json` and `{query, variables, operationName?}` |
| Transport | REST uses registered GET, POST, PUT, PATCH and DELETE methods. Express handles allowed browser OPTIONS preflight. Apollo accepts queries over GET subject to its CSRF requirements. Use POST JSON for consistent client behavior. |
| Limits | Express JSON body limit 1 MiB. Apollo disables HTTP operation batching. Default GraphQL limits are 8 depth, 15 aliases, 150 fields and 2,000 tokens. REST and GraphQL share the default instance-local 200 requests per 60 seconds per client. |
| Correlation and throttling | Read `X-Request-Id`, `RateLimit`, `RateLimit-Policy` and `Retry-After` where supplied. |

An Angular app at `http://localhost:4200` calling the hosted backend needs that exact origin on the backend environment’s `CORS_ALLOWED_ORIGINS`. Use a testing deployment for local origins. The deployed API origin itself uses HTTPS. An unlisted origin receives `403 FORBIDDEN` before routing. Apollo CSRF prevention still applies to GraphQL. Send JSON POSTs and enable credentials for sign-in and refresh. The server supports `Authorization`, `Content-Type`, `Idempotency-Key`, `X-Signing-Credential` and Apollo preflight headers. Object storage has its own CORS policy for direct transfers.

Advantages of same-site frontend and API custom domains include compatibility with `SameSite=Lax`. Direct cross-site cookie calls need `SameSite=None; Secure` and may still be blocked by browser settings. For OAuth, provider callbacks stay on the backend. Extra return origins require `TRUSTED_FRONTEND_ORIGINS` independently of the browser allowlist. [Backend CORS and deployment guidance](../operations/legacy-vercel.md#frontend-origin-configuration)

## 5. Authentication

| Credential | Where to use it | Frontend handling |
| --- | --- | --- |
| Creator access token | `Authorization: Bearer <accessToken>` for owner APIs | Keep in memory and clear on logout. Creator access typically lasts 15 minutes by default. |
| HttpOnly refresh cookie | API host, set by sign-in/OTP/OAuth and rotated by GraphQL `refreshToken` | Enable credentials. Default cookie name `zep_dot_refresh`, path `/`, rolling seven days and absolute session lifetime 30 days. JavaScript never needs its value. |
| Invitation token | Recipient token from `/sign/<invitationToken>`, exchanged for session credential | Treat as sensitive. Strip from telemetry and referrers. |
| Signing credential | GraphQL `signingCredential`, or REST `X-Signing-Credential` (header takes precedence over body fallback) | Keep scoped to the recipient portal. Its validity is tied to the revision and recipient. |
| Completion token | GraphQL completion APIs | Separate credential scoped to a completed revision and recipient or CC link. |

Direct password session creation is `signIn(input: LoginInput!)`. The separate `login` mutation starts the email OTP challenge and returns a challenge, and `verifyAuthOtp` exchanges a valid code for a session. Refresh once for an eligible expired session, share the in-flight refresh, and retry the original request once only when safe. Treat a failed refresh as signed out. Sharing a refresh cookie across tabs/frontends requires coordination. An existing access token alone provides no entitlement to another owner’s envelope. [Authentication guide](../architecture/AUTH_API_TESTING.md)

```ts
interface GraphqlError {
  message: string;
  path?: (string | number)[];
  extensions?: { code?: string; statusCode?: number; details?: unknown };
}
interface GraphqlResponse<T> { data?: T | null; errors?: GraphqlError[] }
interface RestSuccess<T> { success: true; message: string; data: T }
interface RestFailure { success: false; message: string; error: { code: string; details?: unknown } }

const refresh$ = http.post<GraphqlResponse<{ refreshToken: { accessToken: string } }>>(
  graphqlUrl,
  { query: 'mutation Refresh { refreshToken { accessToken } }' },
  { withCredentials: true }
);
```

HTTP success and GraphQL operation success are separate checks. Handle REST `204` with no body. See `27 for resolver errors versus transport failures.

## 6. Lifecycle

| Envelope status | Entry and allowed transition | Creator behavior | Recipient and download visibility |
| --- | --- | --- | --- |
| `DRAFT` | Create or instantiate a template. First send → `SENT`, or the owner deletes the draft. | Edit working metadata/document/recipients/fields. Validate before sending. Void needs an issued revision. | Owner source via authorized asset link. No issued recipient portal or final artifacts. |
| `SENT` | First issuance or reissue. Recipient completion → `IN_PROGRESS` or `FINALIZING`. Decline, void or expire. | View issued revision and live preview. Apply allowed working edits, resend eligible invitations or explicitly reissue. | Only eligible current-revision recipients may act. Final artifacts unavailable. |
| `IN_PROGRESS` | At least one required recipient completed while another remains. Final required completion → `FINALIZING`. Reissue → `SENT`. Decline, void or expire. | View submitted evidence and permitted working edits. Confirm material reissue separately. | Waiting recipients cannot act until activated. Completed recipient evidence is immutable. |
| `FINALIZING` | Every required signer/approver completes and PDF job is queued. Publish → `COMPLETED`. Worker failure leaves envelope in this state. Void, guarded reissue and expiry remain possible in the service. | Show PDF job status and offer creator retry when `canRetry`. Keep working edits distinct from queued publication. | New signing is closed. Download controls depend on actual availability. |
| `COMPLETED` | Verified signed PDF and certificate publication succeeds. | Read published artifacts and history. Working edits remain separate. The sample hides deletion and reissue, and the service blocks void. | Scoped completion links can expose artifacts allowed for that link. |
| `DECLINED` | Eligible recipient explicitly declines. Remaining active sessions cease. | Review history and keep working configuration separate. The sample hides reissue and void. | Signing is closed. Final downloads depend on actual artifacts. |
| `VOIDED` | Creator voids via the lifecycle operation. | Show available void history and keep working configuration separate. | Signing is closed and live credentials are revoked. |
| `EXPIRED` | Time passes. Signing guards reject elapsed envelopes before persistence, and the expiry sweep marks eligible overdue envelopes. | Explain expiry and keep working configuration separate. The sample hides reissue and void. | Expired access fails independently of when list status was refreshed. |

Draft deletion is removal, with no `CANCELLED` envelope status. Upload cancellation and signing session end act on their respective resources. Historical artifact access is revision-specific. See `17, `19 and the lifecycle source reference in `33.

```mermaid
stateDiagram-v2
    [*] --> DRAFT : create or instantiate
    DRAFT --> SENT : first issuance
    SENT --> IN_PROGRESS : required recipient completed
    SENT --> FINALIZING : sole required recipient completed
    IN_PROGRESS --> FINALIZING : last required recipient completed
    IN_PROGRESS --> SENT : explicit reissue
    SENT --> SENT : explicit reissue
    SENT --> DECLINED : decline
    IN_PROGRESS --> DECLINED : decline
    DRAFT --> [*] : owner delete
    SENT --> VOIDED : owner void
    IN_PROGRESS --> VOIDED : owner void
    FINALIZING --> VOIDED : owner void
    DECLINED --> VOIDED : owner void
    EXPIRED --> VOIDED : owner void
    SENT --> EXPIRED : expiry sweep
    IN_PROGRESS --> EXPIRED : expiry sweep
    FINALIZING --> EXPIRED : eligible expiry sweep
    FINALIZING --> FINALIZING : job fails or retries
    FINALIZING --> COMPLETED : verified publication
    FINALIZING --> SENT : guarded reissue
    COMPLETED --> SENT : service reissue hidden in sample
    DECLINED --> SENT : service reissue hidden in sample
    VOIDED --> SENT : service reissue hidden in sample
    EXPIRED --> SENT : service reissue hidden in sample
```

## 7. Workflows

The mandatory chain is verified source, required recipients and valid assignments, first issuance, required recipient completion, then publication. Contact selection, template use, creator preview, recipient drafts, explicit validation calls, resend, reissue, decline and retry are optional or conditional. Preparation operations can interleave after their dependencies exist.

The guide covers 13 integration workflows.

| Workflow | Contract chapters |
| --- | --- |
| 1. Authenticate and refresh a creator session | §4–5 |
| 2. Create, list, edit and resume envelopes | §9 |
| 3. Upload, verify and manage source PDFs | §10 |
| 4. Assign recipients and signing order | §11 |
| 5. Prepare fields and synchronize batches | §12–14 |
| 6. Configure settings and review | §15–16 |
| 7. Issue and resend invitations | §16 |
| 8. Inspect, reissue or void revisions | §17 |
| 9. Consent, sign, approve or decline | §18 |
| 10. Track and retry finalization | §19 |
| 11. Download source and published artifacts | §20 |
| 12. Prepare templates and instantiate envelopes | §21 |
| 13. Search and reuse contacts | §21 |

```mermaid
flowchart TD
    auth["Authenticate creator"] --> draft["Create draft or instantiate template"]
    draft --> upload["Authorize PUT, upload PDF and confirm"]
    draft --> recipients["Add or map recipients"]
    upload --> attach["Attach verified PDF"]
    recipients --> order["Configure sequential or parallel order"]
    attach --> fields["Place and save working fields"]
    order --> fields
    fields --> review["Flush editor and validate working configuration"]
    review --> issue["Send and capture issued revision"]
    issue --> portal["Exchange recipient invitation for signing session"]
    portal --> consent["Read issued document and accept consent"]
    consent --> submit["Save assigned fields and submit or approve"]
    submit --> next{"More required recipients?"}
    next -->|Yes| portal
    next -->|No| worker["Background render, verify and publish"]
    worker --> artifacts["Signed PDF and audit certificate"]
```

```mermaid
sequenceDiagram
    participant C as Angular creator
    participant A as Zep docx API
    participant S as Object storage
    participant R as Recipient portal
    participant W as Job worker
    C->>A: Request upload and receive temporary URL
    C->>S: PUT binary PDF
    C->>A: Confirm asset and attach verified source
    C->>A: Save fields, validate, send with same action key on retry
    A-->>C: Issued revision and invitation queue result
    R->>A: Exchange invitation, load context and issued fields
    R->>A: Consent, save values, submit or approve
    A-->>R: Awaiting other recipients or finalization ready
    W->>S: Verify source and publish both artifacts
    C->>A: Poll revision finalization and request download URL
    C->>S: Download published PDF directly
```

## 8. API inventory

Each numbered API is expanded in Appendix A or B. The same row can describe two transports. The inventory includes browser-facing envelope, file, revision, signing, finalization, activity, template and contact operations, plus the account operations directly needed by the flow. There is no browser endpoint for the worker. The scope counts each registered method and route once and each GraphQL root field once.

<!-- API_INVENTORY -->

| API ID | Module | User action | REST method and route | GraphQL operation | Authentication | Purpose |
| --- | --- | --- | --- | --- | --- | --- |
| API-01 | Connectivity | Health | [`GET /health`](#rest-health) | [`query health`](#gql-health) | Public | [4. Connectivity](#4-connectivity) |
| API-02 | Authentication | Login | — | [`mutation login`](#gql-login) | Password or OTP challenge | [5. Authentication](#5-authentication) |
| API-03 | Authentication | Sign In | — | [`mutation signIn`](#gql-signin) | Password or OTP challenge | [5. Authentication](#5-authentication) |
| API-04 | Authentication | Verify Auth Otp | — | [`mutation verifyAuthOtp`](#gql-verifyauthotp) | Password or OTP challenge | [5. Authentication](#5-authentication) |
| API-05 | Authentication | Refresh Token | — | [`mutation refreshToken`](#gql-refreshtoken) | HttpOnly refresh cookie | [5. Authentication](#5-authentication) |
| API-06 | Authentication | Logout | — | [`mutation logout`](#gql-logout) | Platform bearer | [5. Authentication](#5-authentication) |
| API-07 | Authentication | Me | — | [`query me`](#gql-me) | Platform bearer | [5. Authentication](#5-authentication) |
| API-08 | Envelopes | Create Envelope | [`POST /api/v1/envelopes`](#rest-createenvelope) | [`mutation createEnvelope`](#gql-createenvelope) | Owner bearer | [9. Envelopes](#9-envelopes) |
| API-09 | Envelopes | My Envelopes | [`GET /api/v1/envelopes`](#rest-myenvelopes) | [`query myEnvelopes`](#gql-myenvelopes) | Owner bearer | [9. Envelopes](#9-envelopes) |
| API-10 | Envelopes | Envelope | [`GET /api/v1/envelopes/:id`](#rest-envelope) | [`query envelope`](#gql-envelope) | Owner bearer | [9. Envelopes](#9-envelopes) |
| API-11 | Envelopes | Update Envelope | [`PATCH /api/v1/envelopes/:id`](#rest-updateenvelope) | [`mutation updateEnvelope`](#gql-updateenvelope) | Owner bearer | [9. Envelopes](#9-envelopes) |
| API-12 | Envelopes | Delete Envelope | [`DELETE /api/v1/envelopes/:id`](#rest-deleteenvelope) | [`mutation deleteEnvelope`](#gql-deleteenvelope) | Owner bearer | [9. Envelopes](#9-envelopes) |
| API-13 | Envelopes | My Envelope Dashboard | — | [`query myEnvelopeDashboard`](#gql-myenvelopedashboard) | Owner bearer | [9. Envelopes](#9-envelopes) |
| API-14 | Documents | Request File Upload | [`POST /api/v1/files/uploads`](#rest-requestfileupload) | [`mutation requestFileUpload`](#gql-requestfileupload) | Owner bearer | [10. Documents](#10-documents) |
| API-15 | Documents | Confirm File Upload | [`POST /api/v1/files/:id/confirm`](#rest-confirmfileupload) | [`mutation confirmFileUpload`](#gql-confirmfileupload) | Owner bearer | [10. Documents](#10-documents) |
| API-16 | Documents | File Asset | [`GET /api/v1/files/:id`](#rest-fileasset) | [`query fileAsset`](#gql-fileasset) | Owner bearer | [10. Documents](#10-documents) |
| API-17 | Documents | Request File Download | [`POST /api/v1/files/:id/download`](#rest-requestfiledownload) | [`mutation requestFileDownload`](#gql-requestfiledownload) | Owner bearer | [10. Documents](#10-documents) |
| API-18 | Documents | Cancel File Upload | [`DELETE /api/v1/files/:id/upload`](#rest-cancelfileupload) | [`mutation cancelFileUpload`](#gql-cancelfileupload) | Owner bearer | [10. Documents](#10-documents) |
| API-19 | Documents | Add Document | [`POST /api/v1/envelopes/:id/document`](#rest-adddocument) | [`mutation addDocument`](#gql-adddocument) | Owner bearer | [10. Documents](#10-documents) |
| API-20 | Documents | Document | [`GET /api/v1/envelopes/:id/document`](#rest-document) | [`query document`](#gql-document) | Owner bearer | [10. Documents](#10-documents) |
| API-21 | Documents | Update Document | [`PATCH /api/v1/envelopes/:id/document`](#rest-updatedocument) | [`mutation updateDocument`](#gql-updatedocument) | Owner bearer | [10. Documents](#10-documents) |
| API-22 | Documents | Replace Document | [`POST /api/v1/envelopes/:id/document/replace`](#rest-replacedocument) | [`mutation replaceDocument`](#gql-replacedocument) | Owner bearer | [10. Documents](#10-documents) |
| API-23 | Documents | Remove Document | [`DELETE /api/v1/envelopes/:id/document`](#rest-removedocument) | [`mutation removeDocument`](#gql-removedocument) | Owner bearer | [10. Documents](#10-documents) |
| API-24 | Recipients | Add Recipient | [`POST /api/v1/envelopes/:id/recipients`](#rest-addrecipient) | [`mutation addRecipient`](#gql-addrecipient) | Owner bearer | [11. Recipients](#11-recipients) |
| API-25 | Recipients | Recipients | [`GET /api/v1/envelopes/:id/recipients`](#rest-recipients) | [`query recipients`](#gql-recipients) | Owner bearer | [11. Recipients](#11-recipients) |
| API-26 | Recipients | Update Signing Order | [`PATCH /api/v1/envelopes/:id/recipients/order`](#rest-updatesigningorder) | [`mutation updateSigningOrder`](#gql-updatesigningorder) | Owner bearer | [11. Recipients](#11-recipients) |
| API-27 | Recipients | Recipient | [`GET /api/v1/envelopes/:id/recipients/:recipientId`](#rest-recipient) | [`query recipient`](#gql-recipient) | Owner bearer | [11. Recipients](#11-recipients) |
| API-28 | Recipients | Update Recipient | [`PATCH /api/v1/envelopes/:id/recipients/:recipientId`](#rest-updaterecipient) | [`mutation updateRecipient`](#gql-updaterecipient) | Owner bearer | [11. Recipients](#11-recipients) |
| API-29 | Recipients | Remove Recipient | [`DELETE /api/v1/envelopes/:id/recipients/:recipientId`](#rest-removerecipient) | [`mutation removeRecipient`](#gql-removerecipient) | Owner bearer | [11. Recipients](#11-recipients) |
| API-30 | Fields | Fields | [`GET /api/v1/envelopes/:id/fields`](#rest-fields) | [`query fields`](#gql-fields) | Owner bearer | [13. Fields](#13-fields) |
| API-31 | Fields | Add Field | [`POST /api/v1/envelopes/:id/fields`](#rest-addfield) | [`mutation addField`](#gql-addfield) | Owner bearer | [13. Fields](#13-fields) |
| API-32 | Fields | Save Fields | [`PUT /api/v1/envelopes/:id/fields/batch`](#rest-savefields) | [`mutation saveFields`](#gql-savefields) | Owner bearer | [13. Fields](#13-fields) |
| API-33 | Fields | Field | [`GET /api/v1/envelopes/:id/fields/:fieldId`](#rest-field) | [`query field`](#gql-field) | Owner bearer | [13. Fields](#13-fields) |
| API-34 | Fields | Update Field | [`PATCH /api/v1/envelopes/:id/fields/:fieldId`](#rest-updatefield) | [`mutation updateField`](#gql-updatefield) | Owner bearer | [13. Fields](#13-fields) |
| API-35 | Fields | Remove Field | [`DELETE /api/v1/envelopes/:id/fields/:fieldId`](#rest-removefield) | [`mutation removeField`](#gql-removefield) | Owner bearer | [13. Fields](#13-fields) |
| API-36 | Revisions | Validate Envelope | [`POST /api/v1/envelopes/:id/validate`](#rest-validateenvelope) | [`mutation validateEnvelope`](#gql-validateenvelope) | Owner bearer | [17. Revisions](#17-revisions) |
| API-37 | Revisions | Send Envelope | [`POST /api/v1/envelopes/:id/send`](#rest-sendenvelope) | [`mutation sendEnvelope`](#gql-sendenvelope) | Owner bearer | [17. Revisions](#17-revisions) |
| API-38 | Revisions | Reissue Envelope | [`POST /api/v1/envelopes/:id/reissue`](#rest-reissueenvelope) | [`mutation reissueEnvelope`](#gql-reissueenvelope) | Owner bearer | [17. Revisions](#17-revisions) |
| API-39 | Revisions | Envelope Revisions | [`GET /api/v1/envelopes/:id/revisions`](#rest-enveloperevisions) | [`query envelopeRevisions`](#gql-enveloperevisions) | Owner bearer | [17. Revisions](#17-revisions) |
| API-40 | Revisions | Envelope Revision | [`GET /api/v1/envelopes/:id/revisions/:revisionId`](#rest-enveloperevision) | [`query envelopeRevision`](#gql-enveloperevision) | Owner bearer | [17. Revisions](#17-revisions) |
| API-41 | Revisions | Resend Invitation | [`POST /api/v1/envelopes/:id/recipients/:recipientId/resend`](#rest-resendinvitation) | [`mutation resendInvitation`](#gql-resendinvitation) | Owner bearer | [17. Revisions](#17-revisions) |
| API-42 | Revisions | Void Envelope | [`POST /api/v1/envelopes/:id/void`](#rest-voidenvelope) | [`mutation voidEnvelope`](#gql-voidenvelope) | Owner bearer | [17. Revisions](#17-revisions) |
| API-43 | Revisions | Creator Signing Preview | — | [`query creatorSigningPreview`](#gql-creatorsigningpreview) | Owner bearer | [17. Revisions](#17-revisions) |
| API-44 | Activity | Envelope Activity | — | [`query envelopeActivity`](#gql-envelopeactivity) | Owner bearer | [9. Envelopes](#9-envelopes) |
| API-45 | Signing | Exchange Signing Invitation | [`POST /api/v1/signing/exchange`](#rest-exchangesigninginvitation) | [`mutation exchangeSigningInvitation`](#gql-exchangesigninginvitation) | Invitation token | [18. Signing](#18-signing) |
| API-46 | Signing | Signing Context | [`GET /api/v1/signing/context`](#rest-signingcontext) | [`query signingContext`](#gql-signingcontext) | Signing credential | [18. Signing](#18-signing) |
| API-47 | Signing | Signing Fields | [`GET /api/v1/signing/fields`](#rest-signingfields) | [`query signingFields`](#gql-signingfields) | Signing credential | [18. Signing](#18-signing) |
| API-48 | Signing | Accept Electronic Consent | [`POST /api/v1/signing/consent`](#rest-acceptelectronicconsent) | [`mutation acceptElectronicConsent`](#gql-acceptelectronicconsent) | Signing credential | [18. Signing](#18-signing) |
| API-49 | Signing | Create Signature | [`POST /api/v1/signing/signatures`](#rest-createsignature) | [`mutation createSignature`](#gql-createsignature) | Signing credential | [18. Signing](#18-signing) |
| API-50 | Signing | Save Signing Fields | [`PATCH /api/v1/signing/fields/batch`](#rest-savesigningfields) | [`mutation saveSigningFields`](#gql-savesigningfields) | Signing credential | [18. Signing](#18-signing) |
| API-51 | Signing | Validate Signing Submission | [`POST /api/v1/signing/validate`](#rest-validatesigningsubmission) | [`query validateSigningSubmission`](#gql-validatesigningsubmission) | Signing credential | [18. Signing](#18-signing) |
| API-52 | Signing | Submit Signature | [`POST /api/v1/signing/submit`](#rest-submitsignature) | [`mutation submitSignature`](#gql-submitsignature) | Signing credential | [18. Signing](#18-signing) |
| API-53 | Signing | Approve Envelope | [`POST /api/v1/signing/approve`](#rest-approveenvelope) | [`mutation approveEnvelope`](#gql-approveenvelope) | Signing credential | [18. Signing](#18-signing) |
| API-54 | Signing | Decline Envelope | [`POST /api/v1/signing/decline`](#rest-declineenvelope) | [`mutation declineEnvelope`](#gql-declineenvelope) | Signing credential | [18. Signing](#18-signing) |
| API-55 | Signing | End Signing Session | [`POST /api/v1/signing/session/end`](#rest-endsigningsession) | [`mutation endSigningSession`](#gql-endsigningsession) | Signing credential | [18. Signing](#18-signing) |
| API-56 | Signing | Signing Document Download Url | — | [`query signingDocumentDownloadUrl`](#gql-signingdocumentdownloadurl) | Signing credential | [18. Signing](#18-signing) |
| API-57 | Signing | Request Signing Asset Upload | — | [`mutation requestSigningAssetUpload`](#gql-requestsigningassetupload) | Signing credential | [18. Signing](#18-signing) |
| API-58 | Signing | Confirm Signing Asset Upload | — | [`mutation confirmSigningAssetUpload`](#gql-confirmsigningassetupload) | Signing credential | [18. Signing](#18-signing) |
| API-59 | Finalization | Finalization Status | [`GET /api/v1/envelopes/:id/revisions/:revisionId/finalization`](#rest-finalizationstatus) | [`query finalizationStatus`](#gql-finalizationstatus) | Owner bearer | [19. Finalization](#19-finalization) |
| API-60 | Finalization | Envelope Artifacts | [`GET /api/v1/envelopes/:id/revisions/:revisionId/artifacts`](#rest-envelopeartifacts) | [`query envelopeArtifacts`](#gql-envelopeartifacts) | Owner bearer | [19. Finalization](#19-finalization) |
| API-61 | Finalization | Signed Document Download Url | [`GET /api/v1/envelopes/:id/revisions/:revisionId/signed-document`](#rest-signeddocumentdownloadurl) | [`query signedDocumentDownloadUrl`](#gql-signeddocumentdownloadurl) | Owner bearer | [19. Finalization](#19-finalization) |
| API-62 | Finalization | Audit Certificate Download Url | [`GET /api/v1/envelopes/:id/revisions/:revisionId/audit-certificate`](#rest-auditcertificatedownloadurl) | [`query auditCertificateDownloadUrl`](#gql-auditcertificatedownloadurl) | Owner bearer | [19. Finalization](#19-finalization) |
| API-63 | Finalization | Retry Finalization | [`POST /api/v1/envelopes/:id/revisions/:revisionId/finalization/retry`](#rest-retryfinalization) | [`mutation retryFinalization`](#gql-retryfinalization) | Owner bearer | [19. Finalization](#19-finalization) |
| API-64 | Finalization | Verify Document Integrity | — | [`query verifyDocumentIntegrity`](#gql-verifydocumentintegrity) | Owner bearer | [19. Finalization](#19-finalization) |
| API-65 | Finalization | Completion Link Info | — | [`query completionLinkInfo`](#gql-completionlinkinfo) | Completion token | [19. Finalization](#19-finalization) |
| API-66 | Finalization | Completion Artifact Download Url | — | [`query completionArtifactDownloadUrl`](#gql-completionartifactdownloadurl) | Completion token | [19. Finalization](#19-finalization) |
| API-67 | Templates | Save Envelope As Template | [`POST /api/v1/envelopes/:id/save-as-template`](#rest-saveenvelopeastemplate) | [`mutation saveEnvelopeAsTemplate`](#gql-saveenvelopeastemplate) | Owner bearer | [21. Templates and contacts](#21-templates-and-contacts) |
| API-68 | Templates | My Templates | [`GET /api/v1/templates`](#rest-mytemplates) | [`query myTemplates`](#gql-mytemplates) | Owner bearer | [21. Templates and contacts](#21-templates-and-contacts) |
| API-69 | Templates | Create Template | [`POST /api/v1/templates`](#rest-createtemplate) | [`mutation createTemplate`](#gql-createtemplate) | Owner bearer | [21. Templates and contacts](#21-templates-and-contacts) |
| API-70 | Templates | Template Preparation | [`GET /api/v1/templates/:id/preparation`](#rest-templatepreparation) | [`query templatePreparation`](#gql-templatepreparation) | Owner bearer | [21. Templates and contacts](#21-templates-and-contacts) |
| API-71 | Templates | Attach Template Document | [`PUT /api/v1/templates/:id/document`](#rest-attachtemplatedocument) | [`mutation attachTemplateDocument`](#gql-attachtemplatedocument) | Owner bearer | [21. Templates and contacts](#21-templates-and-contacts) |
| API-72 | Templates | Add Template Recipient | [`POST /api/v1/templates/:id/recipients`](#rest-addtemplaterecipient) | [`mutation addTemplateRecipient`](#gql-addtemplaterecipient) | Owner bearer | [21. Templates and contacts](#21-templates-and-contacts) |
| API-73 | Templates | Reorder Template Recipients | [`PUT /api/v1/templates/:id/recipients/order`](#rest-reordertemplaterecipients) | [`mutation reorderTemplateRecipients`](#gql-reordertemplaterecipients) | Owner bearer | [21. Templates and contacts](#21-templates-and-contacts) |
| API-74 | Templates | Update Template Recipient | [`PATCH /api/v1/templates/:id/recipients/:recipientId`](#rest-updatetemplaterecipient) | [`mutation updateTemplateRecipient`](#gql-updatetemplaterecipient) | Owner bearer | [21. Templates and contacts](#21-templates-and-contacts) |
| API-75 | Templates | Remove Template Recipient | [`DELETE /api/v1/templates/:id/recipients/:recipientId`](#rest-removetemplaterecipient) | [`mutation removeTemplateRecipient`](#gql-removetemplaterecipient) | Owner bearer | [21. Templates and contacts](#21-templates-and-contacts) |
| API-76 | Templates | Save Template Fields | [`POST /api/v1/templates/:id/fields/batch`](#rest-savetemplatefields) | [`mutation saveTemplateFields`](#gql-savetemplatefields) | Owner bearer | [21. Templates and contacts](#21-templates-and-contacts) |
| API-77 | Templates | Template | [`GET /api/v1/templates/:id`](#rest-template) | [`query template`](#gql-template) | Owner bearer | [21. Templates and contacts](#21-templates-and-contacts) |
| API-78 | Templates | Update Template | [`PATCH /api/v1/templates/:id`](#rest-updatetemplate) | [`mutation updateTemplate`](#gql-updatetemplate) | Owner bearer | [21. Templates and contacts](#21-templates-and-contacts) |
| API-79 | Templates | Delete Template | [`DELETE /api/v1/templates/:id`](#rest-deletetemplate) | [`mutation deleteTemplate`](#gql-deletetemplate) | Owner bearer | [21. Templates and contacts](#21-templates-and-contacts) |
| API-80 | Templates | Duplicate Template | [`POST /api/v1/templates/:id/duplicate`](#rest-duplicatetemplate) | [`mutation duplicateTemplate`](#gql-duplicatetemplate) | Owner bearer | [21. Templates and contacts](#21-templates-and-contacts) |
| API-81 | Templates | Validate Template | [`POST /api/v1/templates/:id/validate`](#rest-validatetemplate) | [`mutation validateTemplate`](#gql-validatetemplate) | Owner bearer | [21. Templates and contacts](#21-templates-and-contacts) |
| API-82 | Templates | Create Envelope From Template | [`POST /api/v1/templates/:id/envelopes`](#rest-createenvelopefromtemplate) | [`mutation createEnvelopeFromTemplate`](#gql-createenvelopefromtemplate) | Owner bearer | [21. Templates and contacts](#21-templates-and-contacts) |
| API-83 | Contacts | My Contacts | [`GET /api/v1/contacts`](#rest-mycontacts) | [`query myContacts`](#gql-mycontacts) | Owner bearer | [21. Templates and contacts](#21-templates-and-contacts) |
| API-84 | Contacts | Contact | [`GET /api/v1/contacts/:id`](#rest-contact) | [`query contact`](#gql-contact) | Owner bearer | [21. Templates and contacts](#21-templates-and-contacts) |
| API-85 | Contacts | Create Contact | [`POST /api/v1/contacts`](#rest-createcontact) | [`mutation createContact`](#gql-createcontact) | Owner bearer | [21. Templates and contacts](#21-templates-and-contacts) |
| API-86 | Contacts | Update Contact | [`PATCH /api/v1/contacts/:id`](#rest-updatecontact) | [`mutation updateContact`](#gql-updatecontact) | Owner bearer | [21. Templates and contacts](#21-templates-and-contacts) |
| API-87 | Contacts | Delete Contact | [`DELETE /api/v1/contacts/:id`](#rest-deletecontact) | [`mutation deleteContact`](#gql-deletecontact) | Owner bearer | [21. Templates and contacts](#21-templates-and-contacts) |

The inventory includes **72 REST endpoints** and **87 GraphQL operations**.

## 9. Envelopes

| Action | Contract and frontend behavior |
| --- | --- |
| Create | `createEnvelope` or `POST /api/v1/envelopes` with idempotency key. `title` and `subject` are trimmed 1–255. `message` is nullable, up to 10,000. Omitted `signingMode` defaults to `SEQUENTIAL`. Store `id` in the route and use the returned versions. |
| List | `myEnvelopes` accepts `first` 1–100 (default 20), `after`, `status` or `statuses`, `search` up to 100, `sort` `NEWEST` or `OLDEST`, `createdFrom`, `createdBefore` and `includeTotal`. REST forwards only `first`, `after`, `status` and `search`. Reset the opaque cursor when filters change. `totalCount` can be null. |
| Load and resume | Read `envelope(id)`, including document, fields and recipients as required. REST detail is a summary contract. Fetch document, recipients and fields separately where needed. Load details when opening a row and use batched recipient summaries in the GraphQL list. |
| Edit | `updateEnvelope` or PATCH with a nonempty patch. Omission retains existing value, and `null` clears `message` or `expiresAt`. Mode or expiration changes require `expectedConfigurationVersion`. Read the new version from the result or refetch before dependent mutations. |
| Delete | REST DELETE returns `204`, GraphQL `deleteEnvelope` returns true. Deletion soft-deletes the owned envelope and revokes active signing sessions. Keep the reference UI’s draft-only action and confirmation. The backend delete handler itself has no draft status guard. |
| Duplicate | No direct envelope clone operation. Use `saveEnvelopeAsTemplate` and explicit `createEnvelopeFromTemplate` for a reusable configuration. `duplicateTemplate` duplicates a template. |
| Activity | `envelopeActivity` is GraphQL-only. Use opaque pagination and optional event, recipient, revision and time filters. Keep history separate from editable fields. |
| Dashboard | `myEnvelopeDashboard` is GraphQL-only. Use the server aggregate for counts and time-series. Use the paginated envelope list for rows and actions. |

The visible working configuration can be edited independently of the issued agreement in any status where the individual resource guards succeed. The owner CRUD handlers generally check ownership, resource and version rather than terminal envelope status. See `17, `22 and `31 before offering terminal-state actions.

Appendix A shows REST envelopes and Appendix B shows GraphQL selections. Every mutation that declares an idempotency key needs a stable key for one logical action. Keys are scoped by actor and operation, compared against normalized request content and stored with the result. A completed identical request can replay the same result. A different payload with the same key or an unresolved processing claim can conflict. Use a fresh key after correcting the payload. Prefer a UUID for consistent validity across both creator and signing operations. Follow `14 for uncertain field batch retries.

## 10. Documents

1. Create an envelope first if following the reference create wizard, or upload a source independently. Call `requestFileUpload` or `POST /api/v1/files/uploads`. Send the original filename, literal `application/pdf`, integer `sizeBytes` and purpose `SOURCE_PDF`. Use the returned pending `asset.id`, `uploadUrl`, `method`, `requiredHeaders` and `expiresAt`.
2. PUT the raw file bytes directly to object storage with the returned signed headers. Configure allowed origins, methods and headers on the bucket independently of API CORS. Exclude signed storage requests from bearer and cookie interceptors.
3. Confirm with `confirmFileUpload(assetId)` or `POST /api/v1/files/:id/confirm`. Confirmation checks actual size, bounded reads, PDF header, parseability, encryption, page count, unsupported active or embedded content, then stores a promoted immutable source and SHA-256 checksum. Use `READY` and verified `pdfPageCount` as the attach gate. The hard request schema limit is 50 MiB and the default deployment cap is 25 MiB. Upload validation allows 1–1,000 pages. Finalization has separate source/output limits and a default 100-page cap.
4. Attach the verified asset with `addDocument` or `POST /api/v1/envelopes/:id/document`, a stable key and `{assetId,name}`. Only one working document is supported. Store returned document ID, `sourceAssetId`, page count and version. Loading an existing draft reads the attached document and requests a temporary source download URL.
5. Rename through `updateDocument`. Replace using a different verified asset and current `expectedConfigurationVersion`. Replacement or removal requires `clearExistingFields:true` when active fields would be lost. Invalidate document, field and envelope caches and rebuild the PDF surface. Replacing the working asset keeps previously issued source bytes and geometry available to their revisions.

Signing upload grants are time-limited. The source upload default URL TTL is 300 seconds and pending-asset TTL is 3,600 seconds. Use the returned timestamps. On a failed transfer check status and expiry and retry the same authorized PUT only while valid. On uncertain confirmation, check `fileAsset` or repeat confirmation if the asset is still valid. To cancel, unsubscribe or abort the HTTP transfer and call `cancelFileUpload` or DELETE `/api/v1/files/:id/upload` for the known pending asset. Cancellation of a browser request alone leaves backend cleanup to the lifecycle. Browser uploads use a signed URL, with no server multipart endpoint in this flow.

```ts
import { HttpBackend, HttpClient, HttpEventType, HttpHeaders } from '@angular/common/http';
import { inject } from '@angular/core';

interface UploadGrant {
  uploadUrl: string;
  method: string;
  requiredHeaders: { name: string; value: string }[];
  expiresAt: string;
}

const storageHttp = new HttpClient(inject(HttpBackend));

function putPdf(file: File, grant: UploadGrant, onProgress: (percent: number) => void) {
  return storageHttp.request(grant.method, grant.uploadUrl, {
    body: file,
    headers: new HttpHeaders(Object.fromEntries(
      grant.requiredHeaders.map(({ name, value }) => [name, value])
    )),
    withCredentials: false,
    reportProgress: true,
    observe: 'events',
    responseType: 'text',
  }).subscribe({
    next: event => {
      if (event.type === HttpEventType.UploadProgress && event.total) {
        onProgress(Math.floor(event.loaded * 100 / event.total));
      }
      if (event.type === HttpEventType.Response) {
        // Call the authenticated confirm endpoint and check the returned READY asset.
      }
    },
    error: error => {
      // Retain the file and asset ID for expiry-aware recovery.
      console.error('PDF upload failed', error.status);
    },
  });
}
```

Use the project's XHR HTTP backend for upload progress and abort support, following its Angular version. Report an indeterminate state when the transport has no total. Clean up the subscription when the view closes. [Angular HTTP upload events](https://angular.dev/guide/http/making-requests)

## 11. Recipients

A contact is an owner’s reusable address-book entry. A recipient is envelope-local and has a different ID. Every working field references a recipient belonging to the same envelope; each revision stores its own recipient snapshot. Contact edits do not change existing recipients.

| Item | Contract |
| --- | --- |
| Create | `addRecipient` or POST requires `name` 1–200, valid email up to 254 (trimmed/lowercased) and `role` `SIGNER`, `APPROVER` or `CC`. Optional `colorIndex` is 0–7. Optional `phone` up to 32 and `company`/`jobTitle` up to 255 accept null. Default cap 50 recipients. Capture returned recipient ID and configuration version. |
| Roles | A signer must sign. An approver must complete approval. CC is excluded from required order and may receive a completion link. Send validation rejects fields assigned to CC recipients. |
| Edit | `updateRecipient`/PATCH. Name, email or role changes require the current `expectedConfigurationVersion`. Clear the nullable profile fields explicitly with null. UI colors have no signing meaning. Duplicate live email is a conflict. |
| Remove | `removeRecipient`/DELETE. If fields exist, confirm and send `clearAssignedFields:true`, or reassign the working fields before deletion. Changing a role to CC with assigned fields also requires resolving or clearing those fields. Historical issued recipients and evidence stay scoped to their original revision. |
| Order | `updateSigningOrder` or PATCH `…/recipients/order`. Sequential mode requires unique IDs for every required recipient exactly once, in desired order. Parallel mode allows all required recipients to act together. Send the current `expectedConfigurationVersion`. |
| Progress | Working recipient values use `PENDING, SENT, VIEWED, SIGNED, APPROVED, DECLINED`. Issued revision progress instead uses `WAITING, ELIGIBLE, INVITED, VIEWED, COMPLETED, DECLINED, VOIDED, EXPIRED, SUPERSEDED`. Use revision data for live signing progress. |

For the three-recipient sequence, create Intern, HR Manager, and Company Director individually, store each returned ID, and use the last configuration version to set one ordered list. See `26 for matching REST bodies and GraphQL operations.

## 12. PDF coordinates

The reference viewer uses React-PDF backed by PDF.js and a worker. It renders the current page with one-based numbering. `ResizeObserver` measures the container, the PDF.js viewport supplies the page aspect ratio, and the canvas is fitted to width or page height and scaled by zoom. The page overlay is absolute and rendered only when the matching file and page are ready. Source bytes and object URL remain stable while moving fields. The creator editor memoizes the PDF canvas; page selection changes page number and overlay, not stored coordinates.

```mermaid
flowchart LR
    tl["Browser page origin x=0 y=0"] -->|x grows right| tr["x=1 y=0"]
    tl -->|y grows down| bl["x=0 y=1"]
    tl --> field["Field x=.2 y=.7 w=.4 h=.1"]
    field --> pdf["PDF crop origin is bottom-left. Convert y before stamping."]
```

| Conversion | Formula used by the reference editor and renderer |
| --- | --- |
| Place at pointer | `x = round6(clamp((clientX - rect.left)/W - w/2, 0, 1-w))`, similarly for `y` with top and height. The palette starts at `w=.24, h=.055`. |
| Move | `dx = (clientX-startX)/W` and `dy = (clientY-startY)/H`. Add to original `x/y`, clamp to `[0,1-w]` and `[0,1-h]`, then round to six decimals. |
| Resize | Keep `x/y`. Clamp `oldW+dx` to `[.01,1-x]` and `oldH+dy` to `[.01,1-y]`. Round to six decimals. The .01 minimum is a sample editor interaction limit. |
| Render overlay | CSS left, top, width and height are the normalized values multiplied by 100 percent. A field at `.2,.7,.4,.1` on an 800×1,000 CSS-pixel page is at 160,700 with size 320×100. |
| Stamp PDF | `xPdf = crop.x + x*crop.width`, `yPdf = crop.y + (1-y-height)*crop.height`, `wPdf = width*crop.width`, `hPdf = height*crop.height`. The renderer rejects a nonzero PDF rotation when transforming field bounds. |

Use the page overlay’s bounding rectangle, excluding surrounding padding and scroll containers. The backend requires finite values at up to six decimals, positive width/height, page within the verified document and extents ≤1. The browser can display rotated pages even when final stamping refuses their coordinates. Preflight rotation in Angular and use an approved unrotated source workflow. This is a recommendation and a renderer limitation.

## 13. Fields

```ts
type FieldType = 'SIGNATURE' | 'INITIALS' | 'TEXT' | 'FULL_NAME' | 'EMAIL' |
  'DATE_SIGNED' | 'TEXTAREA' | 'NUMBER' | 'DATE' | 'CHECKBOX' | 'RADIO' | 'DROPDOWN' | 'ATTACHMENT';
type ValueSource = 'MANUAL' | 'PREFILLED' | 'SYSTEM';
interface FieldDraft {
  recipientId: string;
  type: FieldType;
  pageNumber: number;
  x: number; y: number; width: number; height: number;
  label?: string | null;
  placeholder?: string | null;
  required?: boolean;
  readOnly?: boolean;
  valueSource?: ValueSource;
  configuration?: Record<string, unknown> | null;
  radioGroupId?: string | null;
}
```

Create defaults are `required:true`, `readOnly:false` and `valueSource:MANUAL`. Optional label and placeholder default to absent/null, with default limits of 200 and 250 characters. Configuration is type-specific and defaults to no options, up to 16,384 bytes by default. Creator prefill uses `PREFILLED`, `readOnly:true` and a type-compatible `configuration.prefilledValue`. Creator prefill remains attributable to the creator. Editable `MANUAL` values belong to the assigned recipient. `DATE_SIGNED` requires `SYSTEM` with `readOnly:true`. Legacy system name/email can be read or preserved under compatibility paths. New name and email creation requires recipient entry.

| Type | Control and purpose | Configuration and persisted submission |
| --- | --- | --- |
| `SIGNATURE` | Adopt typed, drawn or uploaded signature | No settings keys. Save `signatureArtifactId` tied to assigned field/session/revision. A signer needs a required signature field. |
| `INITIALS` | Adopt initials for the assigned field | Same artifact mechanics as signature, using initials purpose. |
| `TEXT` | Single line | Optional `minLength/maxLength/pattern/prefilledValue`. Save nonblank string meeting bounds. |
| `TEXTAREA` | Multiline | Same configuration and submission as text. |
| `FULL_NAME` | Recipient name input | No configuration. Use ordinary text. A recipient name can be a UI suggestion without storing creator consent. |
| `EMAIL` | Recipient email input | No configuration. Save valid email string. |
| `DATE_SIGNED` | Read-only signing date | No configuration. Server stamps signing date from submission evidence. |
| `NUMBER` | Numeric input | Optional `minimum/maximum/step/prefilledValue`. Save finite JSON number meeting bounds and step; zero remains valid when in range. |
| `DATE` | Date picker | Optional minimum/maximum and prefill as ISO calendar dates. Save `YYYY-MM-DD`. |
| `CHECKBOX` | Checkbox | Optional boolean prefill. Save boolean. Required checklist validation expects checked. |
| `RADIO` | One choice across grouped fields | Each field has `radioGroupId` and distinct `configuration.optionValue`. Save the selected field’s option string and clear ordinary drafts for alternatives. Server validates the group. |
| `DROPDOWN` | Select menu | Required two or more distinct `{value,label}` options, up to configured maximum (default 50). Save the option value. Optional prefill must be a listed value. |
| `ATTACHMENT` | Reserved field in preparation and display | Creator schema accepts `allowedMimeTypes/maxSizeBytes`. No ordinary recipient attachment value/upload flow is implemented. Do not mark this as a required user-completable field. |

Single field CRUD uses `addField/updateField/removeField` or the REST `…/fields` routes. Single-field update is an actual patch; explicit null clears nullable properties and absent fields remain. Batch update requires a **complete replacement**. Use a field’s nullable/configuration properties deliberately. Read field IDs from the API and attach all coordinates to the working document. See `14 for multi-edit and `26 for a concrete batch.

## 14. Batch synchronization

```ts
type FieldOperation =
  | { operation: 'CREATE'; clientId?: string; field: FieldDraft }
  | { operation: 'UPDATE'; field: FieldDraft & { id: string } }
  | { operation: 'DELETE'; id: string };
interface FieldBatch { expectedStructuralVersion: number; operations: FieldOperation[] }
```

Call GraphQL `saveFields` or REST PUT `…/fields/batch`. The request carries the expected structural version and 1–100 operations by default. It takes a single idempotency key. The transaction verifies ownership and the active document, checks the version under the envelope lock, validates and applies all operations, and returns authoritative fields and the structural version. Duplicate update/delete IDs or duplicate client IDs in one batch are invalid. A violation prevents the entire batch from committing. The save also bumps the envelope’s separate `configurationVersion`. The response does not return that counter. Refetch detail or validate the latest working configuration before constructing an issue request.

The Next.js editor renders pointer movement on animation frames and queues the final edit. It coalesces pending operations per field, combines changes to a temporary create, eliminates a create followed by delete, and retains the latest pending update for a server ID. The editor waits 800 ms from the last edit and caps the wait at 3,000 ms. It drains a serialized queue, slices into batches of up to 100, freezes key, payload and version for every in-flight batch, and updates the detail cache from the returned field list. `clientId` is a browser correlation UUID, not the persisted ID. The batch response returns canonical fields without a dedicated client-ID mapping. Keep pending creates and server records distinct. Avoid queueing edits against an unresolved temporary create after it has been dispatched, or reconcile explicitly before constructing the next request.

Retries for transient creator saves are budgeted to two retries while online, with jitter, for network uncertainty or HTTP-style 408, 425, 429 and 5xx. The sample holds the uncertain batch in memory, gives a manual retry and warns before navigation. It blocks new edits on offline or save error. Ordinary field edits can be coalesced locally but the server does not promise cross-client last-write-wins. On a definitive version conflict, fetch canonical state before intentionally rebasing and creating a fresh action key. Preserve exact key, payload and expected version for an uncertain result. A forced browser close can lose unsaved memory. The recipient draft pipeline is separate, also 800/3,000 ms, and uses field IDs and idempotent draft requests rather than the creator structural version.

```mermaid
sequenceDiagram
    participant U as Creator
    participant E as Angular editor
    participant A as Envelope API
    U->>E: Move or edit field
    E->>E: Render local overlay and coalesce queued intent
    E->>E: 800 ms idle or 3000 ms maximum, or explicit flush
    E->>A: Save batch with structural version and stable key
    alt Success
        A-->>E: Canonical fields and next structural version
        E->>E: Reconcile and drain later edits
    else Outcome uncertain
        E->>A: Retry exact batch with same key and version
    else Definitive version conflict
        A-->>E: CONFLICT
        E->>A: Refetch and reconcile before rebuilding
    end
    U->>E: Review and send
    E->>E: Await flush before navigating
```

For Angular, use Signals for canonical fields, optimistic operations, in-flight batch, connectivity and errors, and derive the overlay with `computed`. Use RxJS for timers, a maximum-wait timer anchored to the first queued edit, and `concatMap` or a single drain loop to serialize saves. Do not cancel an in-flight mutation with `switchMap` on the next pointer event. Use `switchMap` for replaceable reads, such as contact searches. Implement `flush()` as a promise or observable that resolves only when both queues are empty. The review button and `CanDeactivate` should await it. Before submitting a signature or approval, flush the recipient draft queue first. [Angular Signals and RxJS interop](https://angular.dev/guide/signals/rxjs-interop)

## 15. Settings

The working envelope exposes `title`, email `subject`/`message`, `signingMode`, nullable `expiresAt` and the configuration/version fields. Set order via the dedicated order operation and send expiration as ISO 8601 with offset. An explicit `null` clears expiration. Metadata edits increment `configurationVersion`. A raw patch may update order mode without assigning a full sequential order, so validate or use the ordering endpoint. Working document add/rename/replace and field settings have their own operations.

No envelope-level reminder schedule, notification preferences, arbitrary recipient permissions, document permissions or signing-policy configuration is exposed. A supported manual reminder is resend. The server provides current consent version and text. Document attachment and the recipient’s role determine what the corresponding screens can offer.

## 16. Review and send

Review is a frontend step. It obtains current detail and calls `validateEnvelope`, returning `valid`, `configurationVersion`, `structuralVersion`, `errors[]` and `warnings[]`. Each issue has `code`, `message` and optional `recipientId` or `fieldId`. Focus the corresponding panel. Validation covers a verified active PDF, no missing recipients or signers, valid unique sequential order, expiration in the future, recipient and field limits, invalid geometry/assignments, CC restrictions, field source/configuration and a required signature field per signer.

Call `sendEnvelope(envelopeId,input,idempotencyKey)` or POST `…/send` with `{expectedConfigurationVersion}` and key. First issuance requires no existing issued revision. Incomplete configuration returns `422 BAD_USER_INPUT` with validation issue details. Stale versions or an already issued envelope return `409 CONFLICT`. Issue creates a snapshot and records invitation jobs transactionally, returning `revisionId`, `revisionNumber`, `status:SENT`, `configurationVersion`, `invitationStatus:QUEUED`, `eligibleRecipientCount` and `issuedAt`.

Sequential issue queues the currently eligible required recipient and activates the next on completion; parallel issue queues eligible required recipients together. No email provider call determines transaction success. Use revision recipient invitation statuses `NOT_SENT, WAITING, QUEUED, SENDING, ACCEPTED, RETRY_SCHEDULED, FAILED, SUPPRESSED, REVOKED`. `ACCEPTED` indicates provider acceptance, with a timestamp where available. Actual inbox delivery is unavailable through this client API. Outbox jobs are handled by the worker locally or QStash-backed. An email failure leaves an issued revision in place.

Resend is a per-recipient POST `…/recipients/:recipientId/resend` or `resendInvitation` with a new logical-action key. The server requires a current eligible non-CC recipient and checks expiration, cooldown (default 60 seconds) and per-hour limit (default 5 session records including prior issuance). It revokes the previous active invitation/session and queues a replacement. Show queued, failed, or unavailable based on revision detail. Never automatically reissue the agreement to recover invitation delivery.

## 17. Revisions

| Object | Authority and changes |
| --- | --- |
| Working configuration | Editable envelope metadata, one document association, active recipients and fields, `configurationVersion` and `structuralVersion`. Edits may diverge from the current issued revision. |
| Issued revision | Immutable snapshot plus source ID/checksum, geometry, person/role/order, content and snapshot hashes. `envelopeRevision` loads snapshot and issued recipient/email history. The snapshot and prior submissions remain bound to their original revision after working edits and reissue. |
| Creator live preview | `creatorSigningPreview` is GraphQL-only. It uses the requested issued revision, the issued source and authorized submitted values and signature previews. Treat creator-supplied prefill as its own provenance. |
| Reissue | `reissueEnvelope` or POST `…/reissue` with expected current revision ID, configuration version, nonempty reason up to 500, `confirmReissue:true` and stable key. Changed material content is required. Old active sessions/invitations are revoked or superseded, completed evidence stays attached to the old revision, and new recipients must act on the new revision. |
| Void | `voidEnvelope` or POST `…/void` with expected current issued revision ID, reason and key. Draft without a revision, already voided and completed fail the guard. The reference UI offers void for a current, nonterminal revision. Confirm and refresh details after success. |

**PKR 15,000 → PKR 10,000.** Once a recipient signs the PKR 15,000 revision, changing a working prefilled amount or replacing the working PDF does not alter the earlier source, geometry or signed evidence. A material PDF change needs a new verified asset, attachment replacement and any required field re-placement. An explicit successful reissue creates a new snapshot with the PKR 10,000 terms and fresh signing requirements. The earlier signature cannot be transferred to the new revision. If a prior finalized revision already has published artifacts, request them by that revision’s ID. An old partially completed revision may have evidence but no signed PDF. This describes technical behavior. Legal sufficiency is outside this verification.

The service checks ownership, version, current revision, validity and content hash on reissue. The reference UI hides reissue for terminal statuses. The service itself has no terminal-status guard before setting `SENT`, so treat terminal reissue as a source-observed discrepancy and do not add a normal Angular action for it.

The issued PDF and evidence remain immutable. Active signing checks also read the envelope’s current expiration and status. Updating expiration can affect access to the current issued revision before reissue. A later working expiration does not extend an already-issued credential beyond its recorded expiry.

## 18. Signing

Begin with `/sign/:invitationToken`. Exchange the invitation and keep `signingCredential`, `revisionId`, `revisionRecipientId` and `credentialExpiresAt`. Invitation lifetime defaults to seven days, bounded by envelope policy, and session lifetime defaults to eight hours, capped by envelope expiration. A repeat valid exchange can replace the active credential. Signing rejects stale, expired, revoked or ineligible sessions and can return `409` for waiting order. Keep credential handling in the signing feature rather than the creator auth interceptor.

| Phase | Recipient-facing API | Next action |
| --- | --- | --- |
| Exchange | REST POST `/api/v1/signing/exchange`, GraphQL `exchangeSigningInvitation` | Use returned signing credential. |
| Read | REST GET `/context` and `/fields`, GraphQL `signingContext` and `signingFields` | Render context permissions, policy and assigned fields. |
| Open issued PDF | GraphQL `signingDocumentDownloadUrl` | Open temporary issued source from the revision. |
| Consent | REST POST `/consent`, GraphQL `acceptElectronicConsent` | Send `confirmElectronicConsent:true` only after explicit agreement. |
| Image evidence | GraphQL `requestSigningAssetUpload` and `confirmSigningAssetUpload` | PUT the returned PNG grant, confirm READY and keep asset ID. |
| Adopt | REST POST `/signatures`, GraphQL `createSignature` | Save evidence artifact ID into its assigned field. |
| Draft | REST PATCH `/fields/batch`, GraphQL `saveSigningFields` | Send unique `fieldId` items, ordinary `value` or `signatureArtifactId`. A supported ordinary draft can be cleared using null. |
| Validate and finish | REST POST `/validate`, `/submit`, `/approve`, `/decline`. GraphQL `validateSigningSubmission`, `submitSignature`, `approveEnvelope`, `declineEnvelope` | Flush, validate and require role-specific explicit intent. Keep the action key on retry. |
| End | REST POST `/session/end`, GraphQL `endSigningSession` | End portal session and clear client-held credential. |
| Completion | GraphQL `completionLinkInfo` and `completionArtifactDownloadUrl` | Use separate completion token for status and authorized downloads. |

Context permissions are backed by session and current revision checks. Other recipients’ draft data and private artifacts are protected. The fields response includes issued geometry and can expose other recipients’ submitted ordinary values. Shared dropdown values use the option label. Use `assignedToViewer`, `readOnly` and context permissions to enable editing. The creator gets only permitted submitted evidence. Store ordinary values by field ID and show progress based on server-required counts or the reference field rules, including radio groups and required checkboxes.

Typed evidence requires `adoptedText` and `styleId`. Drawn/uploaded evidence needs a verified image and assigned `fieldId`. The reference dialog rasterizes typed text too, captures strokes on canvas or normalizes an uploaded image, then uses the same PNG grant flow. PNG grant size is positive up to 5 MiB. Evidence assets are verified for purpose, actor, revision, recipient and field. Initials use the same flow with field-specific type. `createSignature` and `saveSigningFields` are different transactions. Submitted values and signatures are immutable. Use `confirmSigningIntent:true`, `confirmApproval:true` or `confirmDecline:true` as applicable, sending the exact returned `revisionId`. Decline may include a bounded reason and ends the agreement; it cannot be undone from the signing portal.

## 19. Finalization

A submission atomically validates consent and inputs, commits recipient evidence and audit events, marks the revision recipient completed, and schedules either the next invitation or finalization. `AWAITING_OTHER_RECIPIENTS` and `FINALIZATION_READY` describe the **submission result**. When everyone required has acted, the envelope enters `FINALIZING` while the asynchronous worker validates evidence, renders the signed document and audit certificate, uploads both, verifies stored copies and publishes them. The worker avoids normal regeneration of already-published matching artifacts. The published output belongs to a revision.

| Stage | Percent | Frontend meaning |
| --- | ---: | --- |
| Waiting on other recipients | 0 | Submission recorded, finalization `NOT_REQUIRED`. |
| `QUEUED` | 10 | Durable job pending. |
| `REVISION_VALIDATED` | 20 | Revision and submitted values validated. |
| `ASSETS_LOADED` | 35 | Source and signature evidence ready. |
| `SIGNED_PDF_RENDERED` | 60 | PDF rendered, publication pending. |
| `CERTIFICATE_RENDERED` | 75 | Certificate rendered. |
| `ARTIFACTS_UPLOADED` | 90 | Both objects uploaded. |
| `ARTIFACTS_VERIFIED` | 95 | Storage checks passed. |
| `PUBLISHED` | 100 | Both artifacts verified and available. |

Read `finalizationStatus` for creator progress, based on envelope/revision ID from detail. Read `completionLinkInfo` for recipient progress. Honor `processingMessage`, `finalizationStatus`, `canRetry` and artifact flags. Failed jobs can leave the envelope in `FINALIZING` while status returns `FAILED`. Only the authorized creator may call `retryFinalization`/POST `…/finalization/retry` when appropriate. The reference creator polls the envelope every five seconds while active and has a dedicated finalization query. The completion link polls processing at one second, pending at three seconds and errors at three or 15 seconds with no background polling. The immediate recipient completion screen polls at one second only when finalization was ready and stops on terminal status or repeated errors. On reload, reconstruct creator context from detail or reopen the authorized completion link. Resume from backend status rather than a local timer.

## 20. Downloads

| Download | Authorized transport | Browser behavior |
| --- | --- | --- |
| Working/original verified PDF | Owner `requestFileDownload` or POST `/api/v1/files/:id/download` with source asset ID | Open returned `downloadUrl` and honor `expiresAt`. Use the issued revision’s source asset for an issued preview. |
| Recipient issued source | GraphQL `signingDocumentDownloadUrl` with signing credential | Load the immutable issued source with a short-lived URL. |
| Signed PDF | Owner `signedDocumentDownloadUrl` or GET `…/revisions/:revisionId/signed-document?attachment=true` | Gate by published availability and use returned `url`. |
| Audit certificate | Owner `auditCertificateDownloadUrl` or GET `…/revisions/:revisionId/audit-certificate?attachment=true` | Use separate artifact, filename and availability. |
| Historical output | Same owner revision-specific APIs | Published artifacts only. A historical snapshot alone does not mean an output exists. |
| Recipient/CC completion | GraphQL `completionArtifactDownloadUrl` | Use `SIGNED_PDF` or authorized `AUDIT_CERTIFICATE` with scoped link. |

The application returns signed URLs and metadata. The storage provider streams bytes; browser downloads should navigate directly or use an anchor. Signed PDFs and certificates use `application/pdf` with an issued filename and signed `Content-Disposition` override. Use `attachment:true` for download; inline is the default for owner signed/certificate queries. Default URL TTL is 300 seconds. Fetch a fresh URL after expiration and refetch artifact status when absent. Do not persist presigned URLs or use them as permanent file IDs. Creator integrity verification `verifyDocumentIntegrity` is GraphQL-only and compares the provided SHA-256 with artifact metadata. See `31 for the reserved combined package.

```ts
interface ArtifactLink { url: string; filename: string; mimeType: string; expiresAt: string }

function openAuthorizedDownload(link: ArtifactLink) {
  const anchor = document.createElement('a');
  anchor.href = link.url;
  anchor.referrerPolicy = 'no-referrer';
  anchor.rel = 'noopener noreferrer';
  anchor.click();
}
```

## 21. Templates and contacts

Choose an owned ready template using `myTemplates`/GET `/api/v1/templates`, load its detail and preparation, then map placeholders with `templateRecipientId`, `name` and `email`. `contactId` is optional and must point to an owned contact when supplied. Use `expectedConfigurationVersion` from the latest template. Required placeholders must resolve via assignments or valid configured defaults. `createEnvelopeFromTemplate` or POST `/api/v1/templates/:id/envelopes` takes a key and creates an independent draft with copied working source association, mapped recipients and inherited fields. Save changes on the new envelope after creation. There is no issued template revision API for existing instantiated envelopes.

Choose `templatePreparation` for the authoring wizard, `attachTemplateDocument` for the verified PDF, placeholder CRUD and order, `saveTemplateFields` for versioned geometry, then `validateTemplate` and activate when ready. Template statuses are `DRAFT, ACTIVE, ARCHIVED`. Restore an archived template before changing preparation. Selecting a template or saving an envelope as a template never copies recipient signing evidence.

Contact search uses `myContacts` or REST GET `/api/v1/contacts` with `first` 1–50 (default 20), `after`, `search` up to 100 and `sort` `NAME`/`RECENT`. The search matches terms across first name, last name, email and company, scoped to owner. Use `contact`, `createContact` and `updateContact` for the edit drawer; `deleteContact` affects the address book only. Input limits are 100 characters per name, 254 email, 50 phone, 200 company/job title and 4,000 notes. Normalize contact-to-recipient forms against the recipient limits in `11.

## 22. Permissions

| Action | Owner creator | Assigned authorized signing session | Other recipient/session | Unrelated authenticated user or administrator | Anonymous or completion token |
| --- | --- | --- | --- | --- | --- |
| List/detail and owner audit | Own records | No | No | Owner checks apply to all roles | No |
| Verify/upload or edit working PDF, metadata, recipients and fields | Owned working resources, valid inputs and versions | No | No | No cross-owner privilege on these routes | No |
| Read issued PDF | Owner view/download from issued source asset or snapshot | Active assigned revision | Only own authorized revision | No | Invitation exchange required |
| Read fields and values | Own working fields and permitted issued submitted evidence | Own drafts and server-permitted shared submitted evidence | May see permitted shared submitted evidence from another recipient, no private drafts | No | No |
| Fill ordinary fields and adopt evidence | Set working prefill only | Own current eligible editable fields | Other assignments forbidden | No | No |
| Submit or approve | Cannot act as recipient using bearer alone | Matching role, consent, valid fields and current revision only | Cannot submit on another recipient’s behalf | No | No |
| Overwrite submitted evidence | No | No | No | No | No |
| Send/reissue/void | Owned, operation-specific version, revision and state conditions | No | No | No | No |
| Download completed artifacts | Owned published revision | Scoped completion credential when issued | Own link scope only | No | A valid completion token permits authorized artifacts only |

| Status | Working edit UI | First send | Reissue in reference UI | Void in reference UI | Delete in reference UI |
| --- | --- | --- | --- | --- | --- |
| `DRAFT` | Yes | With valid config and no issued revision | No | No | Yes |
| `SENT` | Yes | No for an issued envelope | Changed working config | Current revision | No |
| `IN_PROGRESS` | Yes | No | Changed working config | Current revision | No |
| `FINALIZING` | Yes | No | UI allows changed working config; avoid interrupting publication | Current revision | No |
| `COMPLETED` | Working config remains editable separately | No | Hidden | Hidden and blocked by service | Hidden |
| `DECLINED` | Working config remains editable separately | No | Hidden | Hidden | Hidden |
| `VOIDED` | Working config remains editable separately | No | Hidden | Hidden and blocked by service | Hidden |
| `EXPIRED` | Working config remains editable separately | No | Hidden | Hidden | Hidden |

The table describes the sample actions. Backend authorization depends on owner, revision, session and per-operation checks. The delete and reissue discrepancies in `31 mean a UI restriction alone provides no security guarantee.

## 23. Angular architecture

**RECOMMENDED**. Use lazy feature routes and standalone components, typed domain services and a small GraphQL transport. Use reactive forms for schema-shaped controls, Angular CDK or Pointer Events for the surface (using `12 formulas), and PDF.js for rendering. Use Signals for interactive geometry and form state. Use RxJS for server cancellation, query deduplication, polling, retry budgets and serialized mutation queues.

```text
src/app/
  core/
    auth/
    config/
    graphql/
    http/
  features/
    envelopes/
      pages/
      components/
      models/
      services/
      state/
      utils/
    signing/
    templates/
    contacts/
  shared/
    components/
    directives/
    utilities/
```

Use a functional interceptor for account traffic, exact backend-origin matching and an explicit context flag for attaching bearer auth. Use absolute URLs for flagged API calls. Handle GraphQL resolver errors in the transport in addition to HTTP errors. Use a separate service backed by HttpBackend for presigned transfers. Keep recipient signing tokens distinct from platform sessions and clear them on navigation when possible.

```ts
import { HttpContextToken, HttpInterceptorFn } from '@angular/common/http';
import { inject, InjectionToken } from '@angular/core';

export const AUTHENTICATED_API = new HttpContextToken(() => false);
export const API_ORIGIN = new InjectionToken<string>('Zep docx API origin');

export const apiAuthInterceptor: HttpInterceptorFn = (request, next) => {
  const origin = inject(API_ORIGIN);
  if (!URL.canParse(request.url) || new URL(request.url).origin !== origin ||
      !request.context.get(AUTHENTICATED_API)) return next(request);
  // Replace this with the in-memory access-token signal in the Angular app.
  const accessToken = inject(AccessTokenStore).current();
  return next(accessToken ? request.clone({
    setHeaders: { Authorization: 'Bearer ' + accessToken },
  }) : request);
};
```

Creator GraphQL fetches that need refresh should join a shared refresh observable and replay only as permitted by `27. Scope route subscriptions with `DestroyRef`/`takeUntilDestroyed`. PDF.js and event listeners should dispose when a file or route changes. Use a route guard or unsaved-changes dialog for unresolved drafts. [Angular HTTP interceptors](https://angular.dev/guide/http/interceptors)

## 24. Next.js mapping

| Reference mechanism | Angular implementation | Behavior to preserve |
| --- | --- | --- |
| TanStack Query in envelope hooks and workspaces | Typed services and cache backed by Signals/RxJS or an Angular query library | Filter-keyed pages, detail keyed by envelope, revision-specific artifact cache, stale reads invalidated after writes. |
| Zustand in auth/connectivity and signing draft state, React refs/state in creator editor | Feature Signals store and queued intent service | Keep transient editor state independent from authoritative server state. |
| Axios GraphQL client | Angular HttpClient with typed GraphQL response adapter | Credentials for account session paths, shared refresh, resolver error parsing, request correlation. |
| React Hook Form and Zod where used, local controlled state in editors | Reactive Forms and client checks from contract | Preserve backend issue rendering and cross-field validations. |
| Pointer capture and requestAnimationFrame | Pointer Events or CDK with page-relative geometry | Preserve zoom normalization, snapping/clamping and final queued updates. |
| React-PDF/PDF.js | PDF.js with worker or Angular wrapper | Current-page render, stable PDF source and overlay geometry. |
| React effects, Next.js routes | Angular Router, DestroyRef | Cleanup timers/URLs and block route change until flush succeeds. |
| TanStack refetch timers and offline store | Visibility/connectivity-aware RxJS polling | Stop inactive work, refetch after reconnect and keep server state authoritative. |
| Debounce, refs and frozen in-flight batch | RxJS timers and serialized drain | Coalesce edits, retry exact uncertain batch and reconcile canonical response. |

## 25. Screens

| Screen | Next.js reference | Recommended Angular route | Load → action → outcome |
| --- | --- | --- | --- |
| All documents | `/documents` and `/envelopes` | `/envelopes` | Fetch paged `myEnvelopes` by filter. Show skeleton, empty list or retry. Open detail only when selected. Reset cursor on search/sort/filter changes. |
| Drafts | Document workspace filter on `/documents` | `/envelopes?view=draft` | Filter `DRAFT` server-side. Open setup/preparation, or confirm delete, invalidate and stay on list. |
| Awaiting signatures | Document workspace filter on `/documents` | `/envelopes?view=awaiting` | Load `SENT` and `IN_PROGRESS`. Use a separate filter for `FINALIZING`. Open issued detail or live preview. |
| Completed | Document workspace filter on `/documents` | `/envelopes?view=completed` | Filter `COMPLETED`, offer detail then revision-specific download based on availability. |
| Dashboard | `/dashboard` | `/dashboard` | Load `myEnvelopeDashboard` for a date range. Show zero totals meaningfully and cancel stale date-range reads. |
| Create and upload | `/envelopes/new` | `/envelopes/new` | Choose local PDF or template. Draft → authorize → PUT → confirm → attach. Block advancing while pending and retain verified asset ID for attach retry. |
| Manage recipients and order | `/envelopes/:id/setup?step=recipients` | `/envelopes/:id/setup/recipients` | Load detail, use `myContacts` for suggestions. Add, edit, remove/reassign and save full order. Invalidate detail on changes. |
| Prepare PDF | `/envelopes/:id/prepare` | `/envelopes/:id/prepare` | Load detail → resolve source URL → render page. Empty document directs to upload; empty recipients directs to setup. Edit queue and block review until flushed. |
| Field properties | Panel inside `/envelopes/:id/prepare` | Same Angular route and selected field signal | Read selected local/canonical field, validate property form, queue complete updated value. Keep panel state during recoverable errors. |
| Settings | Dialog on `/envelopes/:id` and setup actions | `/envelopes/:id/settings` | Load current version; update metadata/expiration/order; show field errors or version refresh. |
| Review and send | `/envelopes/:id?send=1` | `/envelopes/:id/review` | Flush preparation, load current detail, validate, confirm, then send. Show actionable validation errors; success leads to issued detail. |
| Envelope detail/live preview | `/envelopes/:id`, `/envelopes/:id/prepare?view=live` | `/envelopes/:id` and `/envelopes/:id/live` | Detail + current revision and activity on demand. Read `creatorSigningPreview` for submitted overlay. Offer resend/reissue/void under `22. |
| Revision history | `/envelopes/:id/revisions` | `/envelopes/:id/revisions` | Page revisions; load selected detail and artifact availability. No history is a valid empty state. |
| Signing portal | `/sign/:invitationToken` | `/sign/:invitationToken` | Exchange once, load context/fields/PDF, consent and draft/evidence operations, flush then validate and complete. Waiting, expired and revoked states have distinct messages. |
| Finalization and creator downloads | Detail and finalization panels on `/envelopes/:id` | `/envelopes/:id` or an artifact child route | Poll the current/requested revision. Retry only when eligible. Download link requested on click. Keep “signed and processing” distinct from “ready”. |
| Recipient downloads | `/completed`; immediate completion view on signing route | `/completed` | Use completion token and API availability, show waiting/processing/error, request signed PDF/certificate only when authorized. |
| Template and contacts | `/templates`, `/templates/:id`, `/templates/:id/prepare`, `/contacts` | Equivalent Angular feature routes | Reuse template preparation and contact directory in creation; independently invalidate their caches. |

## 26. Internship agreement

Use a two-page fictional `Internship Agreement.pdf`, 32,851 bytes. The backend assigns IDs. The examples below show the values the test client captures and then substitutes. The fixture emails use `example.test`. Send only in an isolated environment with a disabled or mocked delivery provider.

| Alias | Example UUID suffix on `ca15f911-d016-47da-8a30-000000000000` | Value |
| --- | --- | --- |
| `E` | `000000000001` | Envelope ID |
| `A` | `000000000003` | Verified source asset ID |
| `D` | `000000000004` | Attached document ID |
| `V` | `000000000005` | Issued revision ID |
| `R1/R2/R3` | `000000000011 / 000000000012 / 000000000013` | Intern Amina Noor, HR Manager Iman Saleem, Director Omar Khan |
| `F1/F2/F3` | `000000000041 / 000000000042 / 000000000043` | Intern signature, full name and date signed |
| `F4–F9` | `000000000044` through `000000000049` | HR and Director fields, three per person |
| `F-old` | `000000000051` | Working field to delete in an edit batch |
| `S1/S2/S3` | `000000000071 / 000000000072 / 000000000073` | Adopted artifact IDs from the three independent sessions |

| Sequence | REST | GraphQL operation and variables | Carry forward |
| --- | --- | --- | --- |
| 1. Create | POST `/api/v1/envelopes` with key and `{"title":"Internship Agreement","subject":"Internship agreement for signature","signingMode":"SEQUENTIAL"}` | `createEnvelope(input,idempotencyKey)` with identical input | `E` and first versions |
| 2. Upload | POST `/api/v1/files/uploads` with `{"filename":"Internship Agreement.pdf","mimeType":"application/pdf","sizeBytes":32851,"purpose":"SOURCE_PDF"}` | `requestFileUpload(input)` with same body in `input` | `asset.id=A`, `uploadUrl`, `method`, `requiredHeaders` and `expiresAt` |
| 3. Confirm | PUT bytes on storage, then POST `/api/v1/files/A/confirm` | Storage PUT, then `confirmFileUpload(assetId:A)` | `READY` and page count |
| 4. Attach | POST `/api/v1/envelopes/E/document` with key, `{"assetId":"<A>","name":"Internship Agreement.pdf"}` | `addDocument(envelopeId,input,idempotencyKey)` | `D` plus current versions |
| 5. Add three | Three POST `…/recipients` calls, independent keys | Three `addRecipient(envelopeId,input,idempotencyKey)` calls | `R1/R2/R3`; capture latest configuration version |
| 6. Order | PATCH `…/recipients/order` with `signingMode:SEQUENTIAL`, `recipientIds:[R1,R2,R3]` and version | `updateSigningOrder(envelopeId,input)` | Authoritative ordered recipients |
| 7. Prepare | PUT `…/fields/batch` with frozen geometry batch and key | `saveFields(envelopeId,input,idempotencyKey)` | Canonical server IDs `F1–F9` |
| 8. Edit and save | Same batch route with fresh key and latest structural version | Same GraphQL mutation | Use full replacements for position/property edits. |
| 9. Settings | PATCH `/api/v1/envelopes/E` with `message` and optional future `expiresAt` plus expected version | `updateEnvelope(id,input)` | Refresh detail and version |
| 10. Review | POST `…/validate` without a required body | `validateEnvelope(envelopeId:E)` | `valid:true` and validated config version |
| 11. Issue | POST `…/send` with `expectedConfigurationVersion` and key | `sendEnvelope(envelopeId,input,idempotencyKey)` | `V`, `SENT`, `QUEUED` and first recipient |
| 12. Sign as Intern | POST `/api/v1/signing/exchange`, then GET context/fields, consent, adopt, save, validate and submit | `exchangeSigningInvitation`, `signingContext`, `signingFields`, `signingDocumentDownloadUrl`, `acceptElectronicConsent`, `createSignature`, `saveSigningFields`, `validateSigningSubmission`, `submitSignature` | `AWAITING_OTHER_RECIPIENTS` and activation of HR |
| 13. Sign as HR | Same recipient flow with HR’s separately issued token and `F4/F5`, artifact `S2` | Same operations with HR’s scoped credential | `AWAITING_OTHER_RECIPIENTS` and activation of Director |
| 14. Sign as Director | Same recipient flow with Director’s token and `F7/F8`, artifact `S3` | Same operations with Director’s scoped credential | `FINALIZATION_READY` and optionally completion access token |
| 15. Poll | GET `…/revisions/V/finalization` then `…/artifacts` | `finalizationStatus(envelopeId,revisionId)` then `envelopeArtifacts` | `COMPLETED` and two publication flags |
| 16. Download | GET `…/revisions/V/signed-document?attachment=true` and GET `…/audit-certificate?attachment=true` | `signedDocumentDownloadUrl` and `auditCertificateDownloadUrl` with `attachment:true` | Two independent presigned storage links |

For step 5, the three JSON bodies are:

```json
[
  {"name":"Amina Noor","email":"amina.noor@example.test","role":"SIGNER","colorIndex":0},
  {"name":"Iman Saleem","email":"iman.saleem@example.test","role":"SIGNER","colorIndex":1},
  {"name":"Omar Khan","email":"omar.khan@example.test","role":"SIGNER","colorIndex":2}
]
```

Create the signature, name and signed-date controls for each recipient. This runnable TypeScript fixture builds the exact JSON body for REST and GraphQL. Use the structural version read from the current detail. The GraphQL input type is `SaveDocumentFieldsInput!`.

```ts
const fixtureId = (suffix: number) =>
  'ca15f911-d016-47da-8a30-' + String(suffix).padStart(12, '0');

const initialOperations: FieldOperation[] = [11, 12, 13].flatMap((recipient, index) => {
  const y = [0.55, 0.68, 0.81][index];
  const base = { recipientId: fixtureId(recipient), pageNumber: 2, y, height: 0.055, required: true };
  return [
    { operation: 'CREATE', clientId: fixtureId(91 + index * 3),
      field: { ...base, type: 'SIGNATURE', x: 0.08, width: 0.24, label: 'Signature' } },
    { operation: 'CREATE', clientId: fixtureId(92 + index * 3),
      field: { ...base, type: 'FULL_NAME', x: 0.37, width: 0.28, label: 'Full name' } },
    { operation: 'CREATE', clientId: fixtureId(93 + index * 3),
      field: { ...base, type: 'DATE_SIGNED', x: 0.70, width: 0.21, label: 'Date signed',
        valueSource: 'SYSTEM', readOnly: true } },
  ];
});

const firstBatch = {
  expectedStructuralVersion: currentEnvelope.structuralVersion,
  operations: initialOperations,
};

const revisedBatch: FieldBatch = {
  expectedStructuralVersion: firstSave.structuralVersion,
  operations: [
    { operation: 'UPDATE', field: { ...projectFieldInput(firstSave.fields, fixtureId(41)),
      id: fixtureId(41), x: 0.1, y: 0.56 } },
    { operation: 'UPDATE', field: { ...projectFieldInput(firstSave.fields, fixtureId(42)),
      id: fixtureId(42), label: 'Intern legal name', placeholder: 'Enter your full name' } },
    { operation: 'DELETE', id: fixtureId(51) },
  ],
};
```

`projectFieldInput` selects only the properties listed in `FieldDraft` from the canonical record. Replace fixture field UUIDs by the canonical IDs returned in your real run. The optional deletion presupposes that the working field already existed before the initial batch. When building an entirely new draft with no unwanted field, create an optional test field first or omit that deletion.

```graphql
mutation SaveInternshipFields($envelopeId: ID!, $input: SaveDocumentFieldsInput!, $idempotencyKey: String!) {
  saveFields(envelopeId: $envelopeId, input: $input, idempotencyKey: $idempotencyKey) {
    structuralVersion
    fields { id recipientId type pageNumber x y width height label required valueSource }
  }
}
```

GraphQL variables are `{envelopeId: fixtureId(1), input: firstBatch, idempotencyKey: actionKey}`. Reuse the same action key for an uncertain result, then use a different action key with `revisedBatch`. The REST request sends only the batch as JSON body plus `Idempotency-Key` header.

Each signer adopts evidence and sets two draft entries. Example for Intern, after consent and after `createSignature` returns the artifact ID:

```json
{
  "updates": [
    {"fieldId":"ca15f911-d016-47da-8a30-000000000041","signatureArtifactId":"ca15f911-d016-47da-8a30-000000000071"},
    {"fieldId":"ca15f911-d016-47da-8a30-000000000042","value":"Amina Noor"}
  ]
}
```

REST uses the signing credential header and idempotency key on the batch. GraphQL wraps those entries in `input:{signingCredential,updates}`. Leave the system date to submission. After validation, submit the REST body `{"revisionId":"ca15f911-d016-47da-8a30-000000000005","confirmSigningIntent":true}` with the signing credential header and a submission key.

```graphql
mutation SubmitInternship($input: SubmitSignatureInput!, $idempotencyKey: String!) {
  submitSignature(input: $input, idempotencyKey: $idempotencyKey) {
    status revisionId completedAt completionAccessToken
  }
}
```

Use `input:{signingCredential,revisionId,confirmSigningIntent:true}` and the submission key; replace the credential for HR and Director as each receives an invitation. The final owner download queries take the same `E` and `V` throughout.

## 27. Recovery

```json
{"success":false,"message":"Envelope not found","error":{"code":"NOT_FOUND"}}
```

```json
{"data":null,"errors":[{"message":"Authentication required","path":["envelope"],"extensions":{"code":"UNAUTHENTICATED","statusCode":401}}]}
```

| Failure | Actual transport or extension | Angular behavior |
| --- | --- | --- |
| Missing, invalid or expired platform access token | `401 UNAUTHENTICATED` for protected resolver/route. GraphQL application errors are commonly inside HTTP 200. | Share one eligible refresh call, then replay once where safe. No refresh for a recipient token error. |
| Missing/invalid refresh or reuse | `401 UNAUTHENTICATED` extension, e.g. “Refresh session not found” or “Refresh token reuse detected”. | Clear session and redirect to login. Preserve nonsecret UI intent if appropriate. |
| Wrong owner, missing envelope/revision/file/recipient | `404 NOT_FOUND` for scoped resources. | Show unavailable and invalidate the detail. Do not reveal another account's existence. |
| Invalid IDs, JSON, field configuration or coordinates | `400 BAD_USER_INPUT`. Zod errors include per-field details. Native GraphQL validation uses `GRAPHQL_VALIDATION_FAILED`. | Show the server field details; preserve inputs. |
| Document missing on a valid envelope | GraphQL `document` can return null. Other document-dependent operations can return `404` or validation issues. | Guide the creator to verified upload and attachment. |
| Invalid or incomplete issuance | Validation payload or `422 BAD_USER_INPUT` for send/reissue with issues. | Open affected prep screen and rerun validation after correcting fields/order. |
| Invalid draft signing values | `400 BAD_USER_INPUT` for submitting incomplete/invalid fields, with the separate validation endpoint exposing field issues. Required electronic consent can return `403 BAD_USER_INPUT`. | Scroll to missing controls or consent dialog; keep unchanged evidence until accepted. |
| Rotated invitation, stale revision, waiting order, conflicting action | `409 CONFLICT` depending on operation. | Explain status using refreshed context; do not bypass order. |
| Expired invitation or envelope | `410 CONFLICT`. Some invalid/expired signing sessions produce `401 UNAUTHENTICATED`. | Show stale link state and guide the user to the owner for resend where eligible. |
| Unauthorized signing role/assignment | `403 FORBIDDEN` or operation-specific scoped not-found. | Disable controls and present session context. |
| Duplicate submission | Identical completed idempotent request can replay. A distinct key does not make a completed session signable. | Treat confirmed replay as success; refresh state on conflict. |
| Configuration or structural mismatch, idempotency mismatch | `409 CONFLICT`. | Refetch latest versions and rebase after a definitive failure. Exact same retry for uncertain outcome. |
| Source rejected as actual non-PDF | `415 UNSUPPORTED_MEDIA_TYPE` when confirmation detects non-PDF bytes; invalid declared type or malformed input fails Zod as `400 BAD_USER_INPUT`. | Choose a verified PDF. Distinguish compression/encryption/corruption guidance. |
| File or JSON payload too large | `413 PAYLOAD_TOO_LARGE` for configured byte caps; hard schema limit can fail as `400 BAD_USER_INPUT`. | Select smaller source or split batch operations where valid. |
| Transfer failed, grant expired or confirmation interrupted | Storage transport response or `409 CONFLICT` for an expired/cancelled backend upload. Storage configuration and temporary unavailability can produce `503 SERVICE_UNAVAILABLE`. | Use current asset state and expiry to retry PUT, re-confirm, cancel or obtain a new grant. |
| Invitation job failed | Revision invitation state `FAILED` or `RETRY_SCHEDULED`, not an assertion that the envelope failed to issue. | Show separate delivery badges. Resend via action only if eligibility and cooldown allow. |
| Artifact unavailable | `404 NOT_FOUND` for absent/unavailable revision artifact lookup, or `503 SERVICE_UNAVAILABLE` when published storage integrity/availability checks fail. | Refetch status and retain current revision. Offer recovery when allowed, otherwise retry later. |
| PDF generation failed | Finalization `FAILED` with safe `errorCode` and `canRetry`. | Show backend status and optional creator retry; avoid polling a terminal failure forever. |
| Resend/rate limiting | `429 TOO_MANY_REQUESTS`, optional `Retry-After` or details. | Honor delay and disable repeated clicks during cooldown. |
| Browser network or CORS | Angular can report status 0 because no readable response exists. The server may have returned preflight `403 FORBIDDEN`. | Inspect Network and storage/Express origins separately. Keep uncertain mutations and exact action keys until reconciled. |

## 28. Performance and security

**SOURCE_VERIFIED**. The reference uses server-side filtering/cursors, batched list recipient summaries, detail on open, memoized current-page rendering, object URL cleanup, coalesced geometry, transactional batches, shared access-token refresh and polling. Creator detail polling runs while active. Recipient/completion queries use different timers and stop on terminal outcomes as described in `19. The document search cancels obsolete reads via its query signal. In-memory pending batches survive a failed request while the page remains loaded. Reloading the tab is a different recovery case.

**RECOMMENDED**. Avoid fetching PDF bytes for each geometry mutation and avoid rebuilding the canvas when only its overlay changes. Key source PDFs by asset ID and output metadata by revision ID. Hold cache long enough to stabilize editing, but resolve expiring links on demand. Reset private caches on identity or session change. Pause optional pollers while hidden/offline and refetch the authoritative revision after reconnect. Put a bound on concurrent API calls and request bodies. Use request IDs in sanitized diagnostics. Omit invite URLs, credentials, refresh cookies, signed URLs and private evidence from telemetry. Use the backend guards as authority regardless of visible controls. This build uses polling for these flows.

## 29. Postman

Use the existing collections and isolated environment as a starting point. Create local values for:

```dotenv
BASE_URL=http://localhost:5000
GRAPHQL_URL=http://localhost:5000/graphql
ACCESS_TOKEN=<creator_access_token>
ENVELOPE_ID=<issued_or_working_envelope_uuid>
SOURCE_ASSET_ID=<verified_source_asset_uuid>
DOCUMENT_ID=<attached_document_uuid>
RECIPIENT_ID=<working_recipient_uuid>
FIELD_ID=<working_or_issued_field_uuid>
REVISION_ID=<issued_revision_uuid>
SIGNING_INVITATION_TOKEN=<isolated_invitation_token>
SIGNING_SESSION_TOKEN=<signing_credential_from_exchange>
COMPLETION_ACCESS_TOKEN=<separate_completion_token>
IDEMPOTENCY_KEY=<single_action_uuid>
```

Use a fresh cookie jar for account sign-in and refresh. For REST add `Authorization: Bearer {{ACCESS_TOKEN}}` for owner calls, `X-Signing-Credential: {{SIGNING_SESSION_TOKEN}}` for signing calls, and `Idempotency-Key` for operations declaring it. For GraphQL put the key and signing credential in the declared variables. GraphQL POST uses JSON. Presigned PUT uses only returned signed headers and the binary fixture. Apply `26’s order and inspect `success/data` or GraphQL `data/errors`. Separate operation errors from HTTP status. Exercise missing bearer, alternate owner, expired invitation, stale version, mismatched idempotency key and a blocked browser preflight. Postman itself does not enforce browser CORS, so reproduce browser issues with an authorized isolated frontend and its Network panel. Keep secrets and generated URLs out of exported collections.

## 30. Source verification

| Label | Interpretation |
| --- | --- |
| **SOURCE_VERIFIED** | Route/schema/resolver/service or actual reference client source was examined. |
| **TEST_VERIFIED** | Relevant existing tests executed successfully for the behavior named below. This does not imply every branch or browser delivery is covered. |
| **RUNTIME_VERIFIED** | An authorized live runtime request directly confirmed the claim. No production workflow behavior is assigned this label. |
| **RECOMMENDED** | Angular design or operational guidance derived from the contract. |
| **UNVERIFIED** | Evidence insufficient, such as live Vercel reachability, production deployment parity or browser third-party cookie behavior. |
| **NOT_IMPLEMENTED** | No corresponding current client-facing feature was found in route/schema and service review. |

| Area | Verification and representative tests |
| --- | --- |
| Core routes/auth | **SOURCE_VERIFIED**, **TEST_VERIFIED** for origin/preflights, sign-in and refresh, CSRF, scoped REST auth, OAuth return and signed callback boundaries. [Express integration](../../../src/graphql/express.test.ts) · [CORS env](../../../src/config/env.cors.test.ts) · QStash routes (historical path: `../../src/infrastructure/jobs/job.routes.test.ts`) |
| Working envelope, files, recipients, fields | **SOURCE_VERIFIED**, **TEST_VERIFIED** for validation, ownership/version behavior, storage workflow and batch semantics where exercised. [Envelope service](../../../src/modules/envelopes/envelope.service.test.ts) · [Fields](../../../src/modules/fields/field.service.test.ts) · [Files](../../../src/modules/files/file.service.test.ts) · [Recipient validation](../../../src/modules/recipients/recipient.validation.test.ts) |
| Issuance and signing | **SOURCE_VERIFIED**, **TEST_VERIFIED** for revision rules, submission evidence and signature asset behavior where exercised. [Revisions](../../../src/modules/revisions/revision.service.test.ts) · [Signing service](../../../src/modules/signing/signing.service.test.ts) · [Signing assets](../../../src/modules/signing/signing-asset.service.test.ts) · [Signing field values](../../../src/modules/signing/signing-field-values.test.ts) |
| Finalization/downloads | **SOURCE_VERIFIED**, **TEST_VERIFIED** for progress policy, rendering bounds, artifact service and completion links where exercised. [PDF renderer](../../../src/modules/pdf/pdf-renderer.test.ts) · [Policy](../../../src/modules/finalization/pdf-job-policy.test.ts) · [Finalization service](../../../src/modules/finalization/finalization.service.test.ts) · [Completion links](../../../src/modules/finalization/completion-link.test.ts) |
| Address book/templates | **SOURCE_VERIFIED**, **TEST_VERIFIED** for contact and template service behavior where exercised. [Contacts](../../../src/modules/contacts/contact.service.test.ts) · [Templates](../../../src/modules/templates/template.service.test.ts) |
| Sample editor | **SOURCE_VERIFIED**, **TEST_VERIFIED** for field operation coalescing, save retry and recipient value utilities. Queue (historical path: `../../../dev-client/tests/field-operation-queue.test.mjs`) · Retry (historical path: `../../../dev-client/tests/save-retry.test.mjs`) · Signing values (historical path: `../../../dev-client/tests/signing-values.test.mjs`) |

Executed isolated backend Vitest suite (298 tests in 52 files) and existing Next.js Node unit suite (14 tests). Backend used a loopback dummy database URL, disabled delivery, local jobs and a separate dotenv path. The 87 GraphQL reference operations were validated locally against merged source SDL and variable coercion. An additional check passed 62 REST and GraphQL request-body examples through the relevant current Zod validators, with route values and signing credentials supplied where the controllers normally supply them. Response fixtures are synthetic and assume the related fixture records already exist. The appendix cross-references registered handlers, validation and available tests.

## 31. Limitations and discrepancies

| Observation | Integration consequence |
| --- | --- |
| The older API reference predates contacts, template preparation, dashboard and some active account contract changes. | Use the current registry in `8 and the checked GraphQL signatures. Direct password sign-in uses `signIn`; `login` returns an OTP challenge. |
| REST list converts only `first`, `after`, `status` and `search` into envelope service inputs. | Use GraphQL for multi-status filters, sort, date ranges and total counts. |
| Working envelope edits and soft deletion are owner-scoped but broadly permitted by the service. The sample limits delete to drafts. | Keep the Angular delete action draft-only for parity. Do not mistake that UI restriction for a lifecycle authorization rule. |
| The reissue service does not guard terminal states directly. The UI hides terminal reissue. Void only rejects missing/stale current revision, already voided and completed. | Preserve the sample’s cautious UI and avoid issuing terminal transitions from client shortcuts. Prior evidence is revision-bound. |
| Revision `workflowStatus` is a derived projection using revision recipient states. It differs from the envelope enum, and voided/expired states do not always map to the expected history label. | Use envelope `status` for the current lifecycle, revision IDs and raw issued-recipient states for historical evidence. |
| The signing guard reads current envelope expiration in addition to the issued session expiry. | Explain the effect on active links before changing expiration on an issued envelope. |
| Rotated pages can render in the browser. Final stamping rejects nonzero rotation. The upload page limit is higher than the default finalization page cap. | Validate document characteristics ahead of preparation and handle PDF job failure using actual status. |
| `ATTACHMENT` exists in schemas, but recipient attachment completion is **NOT_IMPLEMENTED**. | Keep it out of mandatory signer workflows. |
| `COMBINED_PACKAGE` exists in the artifact enum. Current worker publication is signed PDF plus audit certificate. | A standalone combined package and its publisher are **NOT_IMPLEMENTED** in this workflow. |
| No automatic recurring reminder UI/API, direct envelope duplication, browser upload multipart endpoint, review status, WebSocket/subscription status stream or inbox-delivery tracking was found. | Use manual resend, template instantiation, presigned PUT, client-side review, polling and provider-acceptance status respectively. |
| Creator editor retains in-flight intent in memory and batch CREATE lacks an explicit ID mapping. | A tab reload can lose pending work. Reconcile IDs before sending dependent edits. |
| The platform cookie can be shared across authorized frontends. Refresh is single-flight in the reference client instance only. | Coordinate across tabs/frontends or use a deployment topology that keeps sessions bounded. |
| Live delivery configuration, deployment parity and completion permissions for a specific production record are **UNVERIFIED**. | Use an isolated deployment to confirm CORS, storage CORS, email and browser policy. |

## 32. Angular checklist

- Configure exact backend origin, separate session credential types, HttpOnly refresh and a single-flight refresh path.
- Implement filtered cursor lists and detail load on open. Use IDs and versions returned by the backend.
- Implement verified presigned source upload, attach, replacement confirmation and cancellation.
- Implement contact selection, recipient roles, unique order and assignment-level validation.
- Reproduce PDF overlay coordinate formulas and immutable issued preview.
- Implement optimistic queue, versioned atomic batch, stable retry identity and flush guards.
- Implement review, initial issuance, separate resend and confirm reissue/void actions.
- Implement recipient consent, PNG evidence, draft save, validation and role-specific submission.
- Revisit finalization from server state and request revision-specific downloads on click.
- Confirm production cookie, storage CORS, mocked-email testing and last-write conflict recovery in an isolated environment.

## 33. Sources

- API composition, middleware and schema. [Express app](../../../src/app.ts) · [GraphQL schema registry](../../../src/graphql/schema.ts) · [GraphQL resolver registry](../../../src/graphql/resolvers.ts) · [Apollo](../../../src/graphql/apollo.ts) · [GraphQL auth context](../../../src/graphql/context.ts) · [Prisma](../../../prisma/schema.prisma) · [environment defaults](../../../src/config/env.ts) · [CORS](../../../src/common/middleware/cors.middleware.ts) · [REST envelope serializers](../../../src/modules/envelopes/envelope.mapper.ts) · [error normalizer](../../../src/common/errors/error.normalizer.ts) · [idempotency implementation](../../../src/common/idempotency)
- Signed state, storage, audit and background work. [Revision service](../../../src/modules/revisions/revision.service.ts) · [Revision repository](../../../src/modules/revisions/revision.repository.ts) · [Canonical snapshots](../../../src/modules/revisions/revision.canonical.ts) · [Signing service](../../../src/modules/signing/signing.service.ts) · [Signed asset storage](../../../src/infrastructure/storage/s3-storage.provider.ts) · [PDF coordinates](../../../src/modules/pdf/pdf-coordinate.ts) · [PDF worker](../../../src/workers/pdf.worker.ts) · [Audit certificate](../../../src/modules/audit-certificate/audit-certificate.service.ts) · [Outbox worker](../../../src/workers/outbox.worker.ts) · QStash adapter (historical path: `../../src/infrastructure/jobs/qstash.adapter.ts`) · [SES guidance](../operations/SES_EMAIL_INTEGRATION.md)
- Creator reference. Document workspace (historical path: `../../../dev-client/src/features/envelopes/documents-workspace.tsx`) · Create/setup (historical path: `../../../dev-client/src/features/envelopes/document-creation-workspace.tsx`) · Envelope detail (historical path: `../../../dev-client/src/features/envelopes/envelope-workspace.tsx`) · Detail service (historical path: `../../../dev-client/src/features/envelopes/envelope-detail-service.ts`) · Query hooks (historical path: `../../../dev-client/src/features/envelopes/envelope-hooks.ts`) · Preparation (historical path: `../../../dev-client/src/features/fields/preparation-workspace.tsx`) · Queue (historical path: `../../../dev-client/src/features/fields/field-operation-queue.ts`) · PDF canvas (historical path: `../../../dev-client/src/features/fields/pdf-page-canvas.tsx`)
- Session and shared workflows. GraphQL client (historical path: `../../../dev-client/src/lib/graphql-client.ts`) · Signing portal (historical path: `../../../dev-client/src/features/signing/recipient-signing-portal.tsx`) · Signature dialog (historical path: `../../../dev-client/src/features/signing/signature-adoption-dialog.tsx`) · Signing draft (historical path: `../../../dev-client/src/features/signing/signing-draft.ts`) · Completion screen (historical path: `../../../dev-client/src/features/completion/completed-document-workspace.tsx`) · Template picker (historical path: `../../../dev-client/src/features/templates/template-picker.tsx`) · Contact picker (historical path: `../../../dev-client/src/features/contacts/contact-picker.tsx`) · Next.js package dependencies (historical path: `../../../dev-client/package.json`)
- Existing supporting documentation. [Backend README](../../../README.md) · [prior API reference](../8-12-26/Zep-docx-API-Reference.md) · [storage](../implementation/phase-two-apis.md) · [fields](../implementation/phase-four-fields.md) · [revisions](../implementation/phase-five-revisions.md) · [signing](../implementation/phase-seven-signing.md) · [finalization](../implementation/phase-eight-finalization.md) · queue (historical path: `../phase-8.16-qstash.md`) · [templates](../implementation/phase-8.17-template-workflows.md)

## Appendix A. REST contracts

All requests use the API origin in §4. UUID path values are opaque IDs returned by the workflow. Body examples are JSON. A request with no body shown needs no body. Owner endpoints require a bearer unless explicitly marked. Errors use the shared contract in §27. No runtime response is implied.

All successful response examples are source-derived JSON fixtures. Endpoint-specific business rules are in the numbered workflow sections. The paired GraphQL model is a field-level reference where the two transports share a DTO.

<a id="rest-health"></a>

### API-01 · GET /health

**SOURCE_VERIFIED** · Public. Check the selected backend origin without opening a session. [4. Connectivity](#4-connectivity)

Path parameters none. Query parameters none. 

```http
GET /health
```

HTTP 200 with `success`, `message` and `data`. See [Health](#model-health) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Zep Docx server is running successfully",
  "data": {
    "uptime": 45,
    "timestamp": "2026-12-11T09:00:00.000Z"
  }
}
```

See §27 for shared transport and network errors.

[modules/health/health.routes.ts:15](../../../src/modules/health/health.routes.ts#L15) · [modules/health/health.schema.ts:10](../../../src/modules/health/health.schema.ts#L10) · [modules/health/health.resolver.ts:5](../../../src/modules/health/health.resolver.ts#L5) · [modules/health/health.service.ts](../../../src/modules/health/health.service.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts)

<a id="rest-createenvelope"></a>

### API-08 · POST /api/v1/envelopes

**SOURCE_VERIFIED** · Owner bearer. Start a new owner draft. Retain its ID and versions and invalidate list/dashboard caches. [9. Envelopes](#9-envelopes)

Path parameters none. Query parameters none. A stable idempotency key is required.

Use the owned working configuration. Required ownership, resource and version checks apply.

```http
POST /api/v1/envelopes
Authorization: Bearer <creator_access_token>
Content-Type: application/json
Idempotency-Key: <key_for_this_action>
```

```json
{
  "title": "Internship Agreement",
  "subject": "Please sign the internship agreement",
  "message": "Maya and Eli, please review and sign the attached agreement.",
  "signingMode": "SEQUENTIAL"
}
```

| Property | Data type | Required | Default | Validation and purpose |
| title | String! | Yes | — | Trimmed 1–255. |
| subject | String! | Yes | — | Trimmed 1–255. |
| message | String | No | — | Trimmed nullable string, max 10,000. |
| signingMode | EnvelopeSigningMode | No | — | SEQUENTIAL or PARALLEL; default SEQUENTIAL for creation. Structural update requires current configuration version. |

HTTP 201 with `success`, `message` and `data`. See [Envelope](#model-envelope) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Envelope created",
  "data": {
    "id": "ca15f911-d016-47da-8a30-000000000001",
    "creatorId": "ca15f911-d016-47da-8a30-000000000002",
    "title": "Internship Agreement",
    "subject": "Please sign the internship agreement",
    "message": "Maya and Eli, please review and sign the attached agreement.",
    "status": "DRAFT",
    "signingMode": "SEQUENTIAL",
    "configurationVersion": 1,
    "structuralVersion": 1,
    "issuedConfigurationVersion": null,
    "currentRevisionId": null,
    "workingConfigurationDiffersFromIssuedRevision": false,
    "expiresAt": null,
    "sentAt": null,
    "completedAt": null,
    "voidedAt": null,
    "createdAt": "2026-12-08T08:00:00.000Z",
    "updatedAt": "2026-12-08T08:00:00.000Z"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/envelopes/envelope.routes.ts:49](../../../src/modules/envelopes/envelope.routes.ts#L49) · [modules/envelopes/envelope.controller.ts:10](../../../src/modules/envelopes/envelope.controller.ts#L10) · [modules/envelopes/envelope.schema.ts:118](../../../src/modules/envelopes/envelope.schema.ts#L118) · [modules/envelopes/envelope.resolvers.ts:45](../../../src/modules/envelopes/envelope.resolvers.ts#L45) · [modules/envelopes/envelope-dashboard.service.ts](../../../src/modules/envelopes/envelope-dashboard.service.ts) · [modules/envelopes/envelope.mapper.ts](../../../src/modules/envelopes/envelope.mapper.ts) · [modules/envelopes/envelope.service.ts](../../../src/modules/envelopes/envelope.service.ts) · [modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/envelopes/envelope-dashboard.service.test.ts](../../../src/modules/envelopes/envelope-dashboard.service.test.ts) · [modules/envelopes/envelope.service.test.ts](../../../src/modules/envelopes/envelope.service.test.ts) · [modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts)

<a id="rest-myenvelopes"></a>

### API-09 · GET /api/v1/envelopes

**SOURCE_VERIFIED** · Owner bearer. Load a filtered page. Retain the cursor per filter and request the next page only when available. [9. Envelopes](#9-envelopes)

Path parameters none. Query parameters first (1–100, default 20), after, status, search (max 100). 

```http
GET /api/v1/envelopes?first=20&search=Internship
Authorization: Bearer <creator_access_token>
```

HTTP 200 with `success`, `message` and `data`. See [EnvelopePage](#model-envelopepage) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Envelopes retrieved",
  "data": {
    "items": [
      {
        "id": "ca15f911-d016-47da-8a30-000000000001",
        "creatorId": "ca15f911-d016-47da-8a30-000000000002",
        "title": "Internship Agreement",
        "subject": "Please sign the internship agreement",
        "message": "Maya and Eli, please review and sign the attached agreement.",
        "status": "DRAFT",
        "signingMode": "SEQUENTIAL",
        "configurationVersion": 1,
        "structuralVersion": 1,
        "issuedConfigurationVersion": null,
        "currentRevisionId": null,
        "workingConfigurationDiffersFromIssuedRevision": false,
        "expiresAt": null,
        "sentAt": null,
        "completedAt": null,
        "voidedAt": null,
        "createdAt": "2026-12-08T08:00:00.000Z",
        "updatedAt": "2026-12-08T08:00:00.000Z"
      }
    ],
    "pageInfo": {
      "hasNextPage": false,
      "endCursor": null
    },
    "totalCount": null
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/envelopes/envelope.routes.ts:50](../../../src/modules/envelopes/envelope.routes.ts#L50) · [modules/envelopes/envelope.controller.ts:20](../../../src/modules/envelopes/envelope.controller.ts#L20) · [modules/envelopes/envelope.schema.ts:103](../../../src/modules/envelopes/envelope.schema.ts#L103) · [modules/envelopes/envelope.resolvers.ts:27](../../../src/modules/envelopes/envelope.resolvers.ts#L27) · [modules/envelopes/envelope-dashboard.service.ts](../../../src/modules/envelopes/envelope-dashboard.service.ts) · [modules/envelopes/envelope.mapper.ts](../../../src/modules/envelopes/envelope.mapper.ts) · [modules/envelopes/envelope.service.ts](../../../src/modules/envelopes/envelope.service.ts) · [modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/envelopes/envelope-dashboard.service.test.ts](../../../src/modules/envelopes/envelope-dashboard.service.test.ts) · [modules/envelopes/envelope.service.test.ts](../../../src/modules/envelopes/envelope.service.test.ts) · [modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts)

<a id="rest-envelope"></a>

### API-10 · GET /api/v1/envelopes/:id

**SOURCE_VERIFIED** · Owner bearer. Open or resume an existing envelope. Read its current revision ID and versions before any dependent write. [9. Envelopes](#9-envelopes)

Path parameters `id` (UUIDs). Query parameters none. 

```http
GET /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001
Authorization: Bearer <creator_access_token>
```

HTTP 200 with `success`, `message` and `data`. See [Envelope](#model-envelope) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Envelope retrieved",
  "data": {
    "id": "ca15f911-d016-47da-8a30-000000000001",
    "creatorId": "ca15f911-d016-47da-8a30-000000000002",
    "title": "Internship Agreement",
    "subject": "Please sign the internship agreement",
    "message": "Maya and Eli, please review and sign the attached agreement.",
    "status": "SENT",
    "signingMode": "SEQUENTIAL",
    "configurationVersion": 9,
    "structuralVersion": 1,
    "issuedConfigurationVersion": 9,
    "currentRevisionId": "ca15f911-d016-47da-8a30-000000000009",
    "workingConfigurationDiffersFromIssuedRevision": false,
    "expiresAt": null,
    "sentAt": "2026-12-08T08:00:00.000Z",
    "completedAt": null,
    "voidedAt": null,
    "createdAt": "2026-12-08T08:00:00.000Z",
    "updatedAt": "2026-12-08T08:00:00.000Z"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/envelopes/envelope.routes.ts:51](../../../src/modules/envelopes/envelope.routes.ts#L51) · [modules/envelopes/envelope.controller.ts:31](../../../src/modules/envelopes/envelope.controller.ts#L31) · [modules/envelopes/envelope.schema.ts:114](../../../src/modules/envelopes/envelope.schema.ts#L114) · [modules/envelopes/envelope.resolvers.ts:35](../../../src/modules/envelopes/envelope.resolvers.ts#L35) · [modules/envelopes/envelope-dashboard.service.ts](../../../src/modules/envelopes/envelope-dashboard.service.ts) · [modules/envelopes/envelope.mapper.ts](../../../src/modules/envelopes/envelope.mapper.ts) · [modules/envelopes/envelope.service.ts](../../../src/modules/envelopes/envelope.service.ts) · [modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/envelopes/envelope-dashboard.service.test.ts](../../../src/modules/envelopes/envelope-dashboard.service.test.ts) · [modules/envelopes/envelope.service.test.ts](../../../src/modules/envelopes/envelope.service.test.ts) · [modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts)

<a id="rest-updateenvelope"></a>

### API-11 · PATCH /api/v1/envelopes/:id

**SOURCE_VERIFIED** · Owner bearer. Submit a nonempty envelope settings patch. Reload detail and validate before issuing. [9. Envelopes](#9-envelopes)

Path parameters `id` (UUIDs). Query parameters none. 

Use the owned working configuration. Required ownership, resource and version checks apply.

```http
PATCH /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001
Authorization: Bearer <creator_access_token>
Content-Type: application/json
```

```json
{
  "expectedConfigurationVersion": 3,
  "expiresAt": "2027-01-15T17:00:00+05:00",
  "message": "Maya and Eli, please review and sign the attached agreement."
}
```

| Property | Data type | Required | Default | Validation and purpose |
| title | String | No | — | Trimmed 1–255. |
| subject | String | No | — | Trimmed 1–255. |
| message | String | No | — | Trimmed nullable string, max 10,000. |
| signingMode | EnvelopeSigningMode | No | — | SEQUENTIAL or PARALLEL; default SEQUENTIAL for creation. Structural update requires current configuration version. |
| expiresAt | String | No | — | ISO datetime with offset or null; requires matching expectedConfigurationVersion on envelope update. |
| expectedConfigurationVersion | Int | No | — | Positive integer matching the latest configuration version. |

HTTP 200 with `success`, `message` and `data`. See [Envelope](#model-envelope) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Envelope updated",
  "data": {
    "id": "ca15f911-d016-47da-8a30-000000000001",
    "creatorId": "ca15f911-d016-47da-8a30-000000000002",
    "title": "Internship Agreement",
    "subject": "Please sign the internship agreement",
    "message": "Maya and Eli, please review and sign the attached agreement.",
    "status": "DRAFT",
    "signingMode": "SEQUENTIAL",
    "configurationVersion": 1,
    "structuralVersion": 1,
    "issuedConfigurationVersion": null,
    "currentRevisionId": null,
    "workingConfigurationDiffersFromIssuedRevision": false,
    "expiresAt": null,
    "sentAt": null,
    "completedAt": null,
    "voidedAt": null,
    "createdAt": "2026-12-08T08:00:00.000Z",
    "updatedAt": "2026-12-08T08:00:00.000Z"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/envelopes/envelope.routes.ts:52](../../../src/modules/envelopes/envelope.routes.ts#L52) · [modules/envelopes/envelope.controller.ts:37](../../../src/modules/envelopes/envelope.controller.ts#L37) · [modules/envelopes/envelope.schema.ts:122](../../../src/modules/envelopes/envelope.schema.ts#L122) · [modules/envelopes/envelope.resolvers.ts:58](../../../src/modules/envelopes/envelope.resolvers.ts#L58) · [modules/envelopes/envelope-dashboard.service.ts](../../../src/modules/envelopes/envelope-dashboard.service.ts) · [modules/envelopes/envelope.mapper.ts](../../../src/modules/envelopes/envelope.mapper.ts) · [modules/envelopes/envelope.service.ts](../../../src/modules/envelopes/envelope.service.ts) · [modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/envelopes/envelope-dashboard.service.test.ts](../../../src/modules/envelopes/envelope-dashboard.service.test.ts) · [modules/envelopes/envelope.service.test.ts](../../../src/modules/envelopes/envelope.service.test.ts) · [modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts)

<a id="rest-deleteenvelope"></a>

### API-12 · DELETE /api/v1/envelopes/:id

**SOURCE_VERIFIED** · Owner bearer. Confirm removal in the draft UI. Invalidate lists, clear detail and return to documents after success. [9. Envelopes](#9-envelopes)

Path parameters `id` (UUIDs). Query parameters none. 

Draft only in the reference UI. The owner service itself has no status guard.

```http
DELETE /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001
Authorization: Bearer <creator_access_token>
```

HTTP 204. The response has no body. 

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/envelopes/envelope.routes.ts:53](../../../src/modules/envelopes/envelope.routes.ts#L53) · [modules/envelopes/envelope.controller.ts:48](../../../src/modules/envelopes/envelope.controller.ts#L48) · [modules/envelopes/envelope.schema.ts:123](../../../src/modules/envelopes/envelope.schema.ts#L123) · [modules/envelopes/envelope.resolvers.ts:71](../../../src/modules/envelopes/envelope.resolvers.ts#L71) · [modules/envelopes/envelope-dashboard.service.ts](../../../src/modules/envelopes/envelope-dashboard.service.ts) · [modules/envelopes/envelope.mapper.ts](../../../src/modules/envelopes/envelope.mapper.ts) · [modules/envelopes/envelope.service.ts](../../../src/modules/envelopes/envelope.service.ts) · [modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/envelopes/envelope-dashboard.service.test.ts](../../../src/modules/envelopes/envelope-dashboard.service.test.ts) · [modules/envelopes/envelope.service.test.ts](../../../src/modules/envelopes/envelope.service.test.ts) · [modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts)

<a id="rest-requestfileupload"></a>

### API-14 · POST /api/v1/files/uploads

**SOURCE_VERIFIED** · Owner bearer. Authorize direct upload and retain the pending asset ID and the signed PUT grant. [10. Documents](#10-documents)

Path parameters none. Query parameters none. 

```http
POST /api/v1/files/uploads
Authorization: Bearer <creator_access_token>
Content-Type: application/json
```

```json
{
  "filename": "Internship Agreement.pdf",
  "mimeType": "application/pdf",
  "sizeBytes": 32851,
  "purpose": "SOURCE_PDF"
}
```

| Property | Data type | Required | Default | Validation and purpose |
| filename | String! | Yes | — | Trimmed 1–255 characters; no slash, backslash or control characters. |
| mimeType | String! | Yes | — | Exactly application/pdf for SOURCE_PDF. |
| sizeBytes | Int! | Yes | — | Positive integer; creator maximum 50 MiB at schema layer and 25 MiB by default at service layer; signing PNG maximum 5 MiB. |
| purpose | FilePurpose! | Yes | — | SOURCE_PDF for creator uploads. |

HTTP 201 with `success`, `message` and `data`. See [FileUploadRequest](#model-fileuploadrequest) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "File upload initialized",
  "data": {
    "asset": {
      "id": "ca15f911-d016-47da-8a30-000000000003",
      "ownerId": "ca15f911-d016-47da-8a30-000000000002",
      "originalFilename": "Internship Agreement.pdf",
      "mimeType": "application/pdf",
      "sizeBytes": "32851",
      "checksum": null,
      "pageCount": null,
      "purpose": "SOURCE_PDF",
      "status": "PENDING",
      "verifiedAt": null,
      "uploadExpiresAt": "2026-12-08T08:00:00.000Z",
      "createdAt": "2026-12-08T08:00:00.000Z"
    },
    "uploadUrl": "https://storage.example.test/presigned-put-placeholder",
    "method": "PUT",
    "requiredHeaders": {
      "Content-Type": "application/pdf"
    },
    "expiresAt": "2026-12-08T08:00:00.000Z"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/files/file.routes.ts:8](../../../src/modules/files/file.routes.ts#L8) · [modules/files/file.controller.ts:10](../../../src/modules/files/file.controller.ts#L10) · [modules/files/file.schema.ts:59](../../../src/modules/files/file.schema.ts#L59) · [modules/files/file.resolvers.ts:24](../../../src/modules/files/file.resolvers.ts#L24) · [modules/files/file.service.ts](../../../src/modules/files/file.service.ts) · [modules/files/file.validation.ts](../../../src/modules/files/file.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/files/file.service.test.ts](../../../src/modules/files/file.service.test.ts) · [modules/files/file.validation.test.ts](../../../src/modules/files/file.validation.test.ts)

<a id="rest-confirmfileupload"></a>

### API-15 · POST /api/v1/files/:id/confirm

**SOURCE_VERIFIED** · Owner bearer. Verify a completed upload before attaching the returned READY asset. [10. Documents](#10-documents)

Path parameters `id` (UUIDs). Query parameters none. 

```http
POST /api/v1/files/ca15f911-d016-47da-8a30-000000000003/confirm
Authorization: Bearer <creator_access_token>
```

HTTP 200 with `success`, `message` and `data`. See [FileAsset](#model-fileasset) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "File upload confirmed",
  "data": {
    "id": "ca15f911-d016-47da-8a30-000000000003",
    "ownerId": "ca15f911-d016-47da-8a30-000000000002",
    "originalFilename": "Internship Agreement.pdf",
    "mimeType": "application/pdf",
    "sizeBytes": "32851",
    "checksum": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "pageCount": 1,
    "purpose": "SOURCE_PDF",
    "status": "READY",
    "verifiedAt": "2026-12-08T08:00:00.000Z",
    "uploadExpiresAt": null,
    "createdAt": "2026-12-08T08:00:00.000Z"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/files/file.routes.ts:9](../../../src/modules/files/file.routes.ts#L9) · [modules/files/file.controller.ts:19](../../../src/modules/files/file.controller.ts#L19) · [modules/files/file.schema.ts:60](../../../src/modules/files/file.schema.ts#L60) · [modules/files/file.resolvers.ts:36](../../../src/modules/files/file.resolvers.ts#L36) · [modules/files/file.service.ts](../../../src/modules/files/file.service.ts) · [modules/files/file.validation.ts](../../../src/modules/files/file.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/files/file.service.test.ts](../../../src/modules/files/file.service.test.ts) · [modules/files/file.validation.test.ts](../../../src/modules/files/file.validation.test.ts)

<a id="rest-fileasset"></a>

### API-16 · GET /api/v1/files/:id

**SOURCE_VERIFIED** · Owner bearer. Read asset metadata when recovering about an uncertain upload or confirmation. [10. Documents](#10-documents)

Path parameters `id` (UUIDs). Query parameters none. 

```http
GET /api/v1/files/ca15f911-d016-47da-8a30-000000000003
Authorization: Bearer <creator_access_token>
```

HTTP 200 with `success`, `message` and `data`. See [FileAsset](#model-fileasset) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "File asset retrieved",
  "data": {
    "id": "ca15f911-d016-47da-8a30-000000000003",
    "ownerId": "ca15f911-d016-47da-8a30-000000000002",
    "originalFilename": "Internship Agreement.pdf",
    "mimeType": "application/pdf",
    "sizeBytes": "32851",
    "checksum": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "pageCount": 1,
    "purpose": "SOURCE_PDF",
    "status": "READY",
    "verifiedAt": "2026-12-08T08:00:00.000Z",
    "uploadExpiresAt": null,
    "createdAt": "2026-12-08T08:00:00.000Z"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/files/file.routes.ts:10](../../../src/modules/files/file.routes.ts#L10) · [modules/files/file.controller.ts:30](../../../src/modules/files/file.controller.ts#L30) · [modules/files/file.schema.ts:55](../../../src/modules/files/file.schema.ts#L55) · [modules/files/file.resolvers.ts:14](../../../src/modules/files/file.resolvers.ts#L14) · [modules/files/file.service.ts](../../../src/modules/files/file.service.ts) · [modules/files/file.validation.ts](../../../src/modules/files/file.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/files/file.service.test.ts](../../../src/modules/files/file.service.test.ts) · [modules/files/file.validation.test.ts](../../../src/modules/files/file.validation.test.ts)

<a id="rest-requestfiledownload"></a>

### API-17 · POST /api/v1/files/:id/download

**SOURCE_VERIFIED** · Owner bearer. Resolve a fresh temporary download link for the authorized verified asset. [10. Documents](#10-documents)

Path parameters `id` (UUIDs). Query parameters none. 

```http
POST /api/v1/files/ca15f911-d016-47da-8a30-000000000003/download
Authorization: Bearer <creator_access_token>
```

HTTP 200 with `success`, `message` and `data`. See [FileDownloadRequest](#model-filedownloadrequest) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "File download authorized",
  "data": {
    "downloadUrl": "https://storage.example.test/signed-download-placeholder",
    "expiresAt": "2026-12-08T08:00:00.000Z"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/files/file.routes.ts:11](../../../src/modules/files/file.routes.ts#L11) · [modules/files/file.controller.ts:36](../../../src/modules/files/file.controller.ts#L36) · [modules/files/file.schema.ts:61](../../../src/modules/files/file.schema.ts#L61) · [modules/files/file.resolvers.ts:48](../../../src/modules/files/file.resolvers.ts#L48) · [modules/files/file.service.ts](../../../src/modules/files/file.service.ts) · [modules/files/file.validation.ts](../../../src/modules/files/file.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/files/file.service.test.ts](../../../src/modules/files/file.service.test.ts) · [modules/files/file.validation.test.ts](../../../src/modules/files/file.validation.test.ts)

<a id="rest-cancelfileupload"></a>

### API-18 · DELETE /api/v1/files/:id/upload

**SOURCE_VERIFIED** · Owner bearer. Cancel a pending upload after stopping the browser transfer. [10. Documents](#10-documents)

Path parameters `id` (UUIDs). Query parameters none. 

```http
DELETE /api/v1/files/ca15f911-d016-47da-8a30-000000000003/upload
Authorization: Bearer <creator_access_token>
```

HTTP 204. The response has no body. 

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/files/file.routes.ts:12](../../../src/modules/files/file.routes.ts#L12) · [modules/files/file.controller.ts:47](../../../src/modules/files/file.controller.ts#L47) · [modules/files/file.schema.ts:62](../../../src/modules/files/file.schema.ts#L62) · [modules/files/file.resolvers.ts:60](../../../src/modules/files/file.resolvers.ts#L60) · [modules/files/file.service.ts](../../../src/modules/files/file.service.ts) · [modules/files/file.validation.ts](../../../src/modules/files/file.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/files/file.service.test.ts](../../../src/modules/files/file.service.test.ts) · [modules/files/file.validation.test.ts](../../../src/modules/files/file.validation.test.ts)

<a id="rest-adddocument"></a>

### API-19 · POST /api/v1/envelopes/:id/document

**SOURCE_VERIFIED** · Owner bearer. Bind an owned, verified PDF to the working envelope and refresh detail. [10. Documents](#10-documents)

Path parameters `id` (UUIDs). Query parameters none. A stable idempotency key is required.

Use the owned working configuration. Required ownership, resource and version checks apply.

```http
POST /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/document
Authorization: Bearer <creator_access_token>
Content-Type: application/json
Idempotency-Key: <key_for_this_action>
```

```json
{
  "assetId": "ca15f911-d016-47da-8a30-000000000003",
  "name": "Internship Agreement.pdf"
}
```

| Property | Data type | Required | Default | Validation and purpose |
| assetId | ID! | Yes | — | UUID for the authorized asset and required purpose. |
| name | String! | Yes | — | Trimmed nonempty; max 255 for documents/templates and 200 for recipients. |

HTTP 201 with `success`, `message` and `data`. See [DocumentMutationResult](#model-documentmutationresult) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Document added",
  "data": {
    "document": {
      "id": "ca15f911-d016-47da-8a30-000000000004",
      "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
      "sourceAssetId": "ca15f911-d016-47da-8a30-000000000003",
      "name": "Internship Agreement.pdf",
      "pageCount": 1,
      "sourceAsset": {
        "id": "ca15f911-d016-47da-8a30-000000000003",
        "originalFilename": "Internship Agreement.pdf",
        "mimeType": "application/pdf",
        "sizeBytes": "32851",
        "checksum": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "verifiedAt": "2026-12-08T08:00:00.000Z"
      },
      "fields": [
        {
          "id": "ca15f911-d016-47da-8a30-000000000007",
          "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
          "documentId": "ca15f911-d016-47da-8a30-000000000004",
          "recipientId": "ca15f911-d016-47da-8a30-000000000005",
          "type": "SIGNATURE",
          "label": "HR signature",
          "placeholder": null,
          "pageNumber": 1,
          "x": 0.1,
          "y": 0.55,
          "width": 0.3,
          "height": 0.08,
          "required": true,
          "readOnly": false,
          "valueSource": "MANUAL",
          "configuration": null,
          "radioGroupId": null,
          "createdAt": "2026-12-08T08:00:00.000Z",
          "updatedAt": "2026-12-08T08:00:00.000Z"
        }
      ],
      "createdAt": "2026-12-08T08:00:00.000Z",
      "updatedAt": "2026-12-08T08:00:00.000Z"
    },
    "configurationVersion": 2
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/envelopes/envelope.routes.ts:36](../../../src/modules/envelopes/envelope.routes.ts#L36) · [modules/documents/document.controller.ts:10](../../../src/modules/documents/document.controller.ts#L10) · [modules/documents/document.schema.ts:52](../../../src/modules/documents/document.schema.ts#L52) · [modules/documents/document.resolvers.ts:24](../../../src/modules/documents/document.resolvers.ts#L24) · [modules/documents/document.mapper.ts](../../../src/modules/documents/document.mapper.ts) · [modules/documents/document.service.ts](../../../src/modules/documents/document.service.ts) · [modules/documents/document.validation.ts](../../../src/modules/documents/document.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/documents/document.service.test.ts](../../../src/modules/documents/document.service.test.ts) · [modules/documents/document.validation.test.ts](../../../src/modules/documents/document.validation.test.ts)

<a id="rest-document"></a>

### API-20 · GET /api/v1/envelopes/:id/document

**SOURCE_VERIFIED** · Owner bearer. Load the current working document metadata when reopening preparation. [10. Documents](#10-documents)

Path parameters `id` (UUIDs). Query parameters none. 

```http
GET /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/document
Authorization: Bearer <creator_access_token>
```

HTTP 200 with `success`, `message` and `data`. See [EnvelopeDocument](#model-envelopedocument) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Document retrieved",
  "data": {
    "id": "ca15f911-d016-47da-8a30-000000000004",
    "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
    "sourceAssetId": "ca15f911-d016-47da-8a30-000000000003",
    "name": "Internship Agreement.pdf",
    "pageCount": 1,
    "sourceAsset": {
      "id": "ca15f911-d016-47da-8a30-000000000003",
      "originalFilename": "Internship Agreement.pdf",
      "mimeType": "application/pdf",
      "sizeBytes": "32851",
      "checksum": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "verifiedAt": "2026-12-08T08:00:00.000Z"
    },
    "fields": [
      {
        "id": "ca15f911-d016-47da-8a30-000000000007",
        "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
        "documentId": "ca15f911-d016-47da-8a30-000000000004",
        "recipientId": "ca15f911-d016-47da-8a30-000000000005",
        "type": "SIGNATURE",
        "label": "HR signature",
        "placeholder": null,
        "pageNumber": 1,
        "x": 0.1,
        "y": 0.55,
        "width": 0.3,
        "height": 0.08,
        "required": true,
        "readOnly": false,
        "valueSource": "MANUAL",
        "configuration": null,
        "radioGroupId": null,
        "createdAt": "2026-12-08T08:00:00.000Z",
        "updatedAt": "2026-12-08T08:00:00.000Z"
      }
    ],
    "createdAt": "2026-12-08T08:00:00.000Z",
    "updatedAt": "2026-12-08T08:00:00.000Z"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/envelopes/envelope.routes.ts:37](../../../src/modules/envelopes/envelope.routes.ts#L37) · [modules/documents/document.controller.ts:21](../../../src/modules/documents/document.controller.ts#L21) · [modules/documents/document.schema.ts:24](../../../src/modules/documents/document.schema.ts#L24) · [modules/documents/document.resolvers.ts:14](../../../src/modules/documents/document.resolvers.ts#L14) · [modules/documents/document.mapper.ts](../../../src/modules/documents/document.mapper.ts) · [modules/documents/document.service.ts](../../../src/modules/documents/document.service.ts) · [modules/documents/document.validation.ts](../../../src/modules/documents/document.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/documents/document.service.test.ts](../../../src/modules/documents/document.service.test.ts) · [modules/documents/document.validation.test.ts](../../../src/modules/documents/document.validation.test.ts)

<a id="rest-updatedocument"></a>

### API-21 · PATCH /api/v1/envelopes/:id/document

**SOURCE_VERIFIED** · Owner bearer. Rename the working document and refresh detail. [10. Documents](#10-documents)

Path parameters `id` (UUIDs). Query parameters none. 

Use the owned working configuration. Required ownership, resource and version checks apply.

```http
PATCH /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/document
Authorization: Bearer <creator_access_token>
Content-Type: application/json
```

```json
{
  "name": "Internship Agreement – reviewed.pdf"
}
```

| Property | Data type | Required | Default | Validation and purpose |
| name | String! | Yes | — | Trimmed nonempty; max 255 for documents/templates and 200 for recipients. |

HTTP 200 with `success`, `message` and `data`. See [DocumentMutationResult](#model-documentmutationresult) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Document updated",
  "data": {
    "document": {
      "id": "ca15f911-d016-47da-8a30-000000000004",
      "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
      "sourceAssetId": "ca15f911-d016-47da-8a30-000000000003",
      "name": "Internship Agreement.pdf",
      "pageCount": 1,
      "sourceAsset": {
        "id": "ca15f911-d016-47da-8a30-000000000003",
        "originalFilename": "Internship Agreement.pdf",
        "mimeType": "application/pdf",
        "sizeBytes": "32851",
        "checksum": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "verifiedAt": "2026-12-08T08:00:00.000Z"
      },
      "fields": [
        {
          "id": "ca15f911-d016-47da-8a30-000000000007",
          "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
          "documentId": "ca15f911-d016-47da-8a30-000000000004",
          "recipientId": "ca15f911-d016-47da-8a30-000000000005",
          "type": "SIGNATURE",
          "label": "HR signature",
          "placeholder": null,
          "pageNumber": 1,
          "x": 0.1,
          "y": 0.55,
          "width": 0.3,
          "height": 0.08,
          "required": true,
          "readOnly": false,
          "valueSource": "MANUAL",
          "configuration": null,
          "radioGroupId": null,
          "createdAt": "2026-12-08T08:00:00.000Z",
          "updatedAt": "2026-12-08T08:00:00.000Z"
        }
      ],
      "createdAt": "2026-12-08T08:00:00.000Z",
      "updatedAt": "2026-12-08T08:00:00.000Z"
    },
    "configurationVersion": 2
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/envelopes/envelope.routes.ts:38](../../../src/modules/envelopes/envelope.routes.ts#L38) · [modules/documents/document.controller.ts:27](../../../src/modules/documents/document.controller.ts#L27) · [modules/documents/document.schema.ts:57](../../../src/modules/documents/document.schema.ts#L57) · [modules/documents/document.resolvers.ts:41](../../../src/modules/documents/document.resolvers.ts#L41) · [modules/documents/document.mapper.ts](../../../src/modules/documents/document.mapper.ts) · [modules/documents/document.service.ts](../../../src/modules/documents/document.service.ts) · [modules/documents/document.validation.ts](../../../src/modules/documents/document.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/documents/document.service.test.ts](../../../src/modules/documents/document.service.test.ts) · [modules/documents/document.validation.test.ts](../../../src/modules/documents/document.validation.test.ts)

<a id="rest-replacedocument"></a>

### API-22 · POST /api/v1/envelopes/:id/document/replace

**SOURCE_VERIFIED** · Owner bearer. Replace the working source only after verification and explicit field clearing when required. [10. Documents](#10-documents)

Path parameters `id` (UUIDs). Query parameters none. 

Use the owned working configuration. Required ownership, resource and version checks apply.

```http
POST /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/document/replace
Authorization: Bearer <creator_access_token>
Content-Type: application/json
```

```json
{
  "assetId": "ca15f911-d016-47da-8a30-000000000006",
  "expectedConfigurationVersion": 3,
  "clearExistingFields": false
}
```

| Property | Data type | Required | Default | Validation and purpose |
| assetId | ID! | Yes | — | UUID for the authorized asset and required purpose. |
| expectedConfigurationVersion | Int! | Yes | — | Positive integer matching the latest configuration version. |
| clearExistingFields | Boolean | No | false | Explicit true acknowledges removal of existing field configuration. |

HTTP 200 with `success`, `message` and `data`. See [DocumentMutationResult](#model-documentmutationresult) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Document replaced",
  "data": {
    "document": {
      "id": "ca15f911-d016-47da-8a30-000000000004",
      "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
      "sourceAssetId": "ca15f911-d016-47da-8a30-000000000003",
      "name": "Internship Agreement.pdf",
      "pageCount": 1,
      "sourceAsset": {
        "id": "ca15f911-d016-47da-8a30-000000000003",
        "originalFilename": "Internship Agreement.pdf",
        "mimeType": "application/pdf",
        "sizeBytes": "32851",
        "checksum": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "verifiedAt": "2026-12-08T08:00:00.000Z"
      },
      "fields": [
        {
          "id": "ca15f911-d016-47da-8a30-000000000007",
          "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
          "documentId": "ca15f911-d016-47da-8a30-000000000004",
          "recipientId": "ca15f911-d016-47da-8a30-000000000005",
          "type": "SIGNATURE",
          "label": "HR signature",
          "placeholder": null,
          "pageNumber": 1,
          "x": 0.1,
          "y": 0.55,
          "width": 0.3,
          "height": 0.08,
          "required": true,
          "readOnly": false,
          "valueSource": "MANUAL",
          "configuration": null,
          "radioGroupId": null,
          "createdAt": "2026-12-08T08:00:00.000Z",
          "updatedAt": "2026-12-08T08:00:00.000Z"
        }
      ],
      "createdAt": "2026-12-08T08:00:00.000Z",
      "updatedAt": "2026-12-08T08:00:00.000Z"
    },
    "configurationVersion": 2
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/envelopes/envelope.routes.ts:39](../../../src/modules/envelopes/envelope.routes.ts#L39) · [modules/documents/document.controller.ts:38](../../../src/modules/documents/document.controller.ts#L38) · [modules/documents/document.schema.ts:58](../../../src/modules/documents/document.schema.ts#L58) · [modules/documents/document.resolvers.ts:57](../../../src/modules/documents/document.resolvers.ts#L57) · [modules/documents/document.mapper.ts](../../../src/modules/documents/document.mapper.ts) · [modules/documents/document.service.ts](../../../src/modules/documents/document.service.ts) · [modules/documents/document.validation.ts](../../../src/modules/documents/document.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/documents/document.service.test.ts](../../../src/modules/documents/document.service.test.ts) · [modules/documents/document.validation.test.ts](../../../src/modules/documents/document.validation.test.ts)

<a id="rest-removedocument"></a>

### API-23 · DELETE /api/v1/envelopes/:id/document

**SOURCE_VERIFIED** · Owner bearer. Remove the working document after confirming required field clearing. [10. Documents](#10-documents)

Path parameters `id` (UUIDs). Query parameters none. 

Use the owned working configuration. Required ownership, resource and version checks apply.

```http
DELETE /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/document
Authorization: Bearer <creator_access_token>
Content-Type: application/json
```

```json
{
  "clearExistingFields": false
}
```

| Property | Data type | Required | Default | Validation and purpose |
| clearExistingFields | Boolean | No | false | Explicit true acknowledges removal of existing field configuration. |

HTTP 200 with `success`, `message` and `data`. See [DocumentMutationResult](#model-documentmutationresult) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Document removed",
  "data": {
    "document": null,
    "configurationVersion": 10
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/envelopes/envelope.routes.ts:40](../../../src/modules/envelopes/envelope.routes.ts#L40) · [modules/documents/document.controller.ts:49](../../../src/modules/documents/document.controller.ts#L49) · [modules/documents/document.schema.ts:59](../../../src/modules/documents/document.schema.ts#L59) · [modules/documents/document.resolvers.ts:73](../../../src/modules/documents/document.resolvers.ts#L73) · [modules/documents/document.mapper.ts](../../../src/modules/documents/document.mapper.ts) · [modules/documents/document.service.ts](../../../src/modules/documents/document.service.ts) · [modules/documents/document.validation.ts](../../../src/modules/documents/document.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/documents/document.service.test.ts](../../../src/modules/documents/document.service.test.ts) · [modules/documents/document.validation.test.ts](../../../src/modules/documents/document.validation.test.ts)

<a id="rest-addrecipient"></a>

### API-24 · POST /api/v1/envelopes/:id/recipients

**SOURCE_VERIFIED** · Owner bearer. Create a working recipient before assigning fields. Reload settings, recipients and versions. [11. Recipients](#11-recipients)

Path parameters `id` (UUIDs). Query parameters none. A stable idempotency key is required.

Use the owned working configuration. Required ownership, resource and version checks apply.

```http
POST /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/recipients
Authorization: Bearer <creator_access_token>
Content-Type: application/json
Idempotency-Key: <key_for_this_action>
```

```json
{
  "name": "Maya Chen",
  "email": "amina.noor@example.test",
  "role": "SIGNER"
}
```

| Property | Data type | Required | Default | Validation and purpose |
| name | String! | Yes | — | Trimmed nonempty; max 255 for documents/templates and 200 for recipients. |
| email | String! | Yes | — | Valid trimmed email up to 254, normalized lowercase on write. |
| role | RecipientRole! | Yes | — | SIGNER, APPROVER or CC. |
| phone | String | No | — | Trimmed nullable phone up to 32. |
| company | String | No | — | Trimmed nullable company up to 255. |
| jobTitle | String | No | — | Trimmed nullable job title up to 255. |

HTTP 201 with `success`, `message` and `data`. See [RecipientMutationResult](#model-recipientmutationresult) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Recipient added",
  "data": {
    "recipient": {
      "id": "ca15f911-d016-47da-8a30-000000000005",
      "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
      "name": "Maya Chen",
      "email": "maya.chen@example.test",
      "phone": null,
      "company": null,
      "jobTitle": null,
      "role": "SIGNER",
      "signingOrder": 1,
      "status": "PENDING",
      "viewedAt": null,
      "signedAt": null,
      "declinedAt": null,
      "createdAt": "2026-12-08T08:00:00.000Z",
      "updatedAt": "2026-12-08T08:00:00.000Z",
      "colorIndex": null
    },
    "configurationVersion": 3
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/envelopes/envelope.routes.ts:42](../../../src/modules/envelopes/envelope.routes.ts#L42) · [modules/recipients/recipient.controller.ts:10](../../../src/modules/recipients/recipient.controller.ts#L10) · [modules/recipients/recipient.schema.ts:85](../../../src/modules/recipients/recipient.schema.ts#L85) · [modules/recipients/recipient.resolvers.ts:37](../../../src/modules/recipients/recipient.resolvers.ts#L37) · [modules/recipients/recipient.mapper.ts](../../../src/modules/recipients/recipient.mapper.ts) · [modules/recipients/recipient.service.ts](../../../src/modules/recipients/recipient.service.ts) · [modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts)

<a id="rest-recipients"></a>

### API-25 · GET /api/v1/envelopes/:id/recipients

**SOURCE_VERIFIED** · Owner bearer. undefined [11. Recipients](#11-recipients)

Path parameters `id` (UUIDs). Query parameters none. 

```http
GET /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/recipients
Authorization: Bearer <creator_access_token>
```

HTTP 200 with `success`, `message` and `data`. See [EnvelopeRecipient](#model-enveloperecipient) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Recipients retrieved",
  "data": [
    {
      "id": "ca15f911-d016-47da-8a30-000000000005",
      "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
      "name": "Maya Chen",
      "email": "maya.chen@example.test",
      "phone": null,
      "company": null,
      "jobTitle": null,
      "role": "SIGNER",
      "signingOrder": 1,
      "status": "PENDING",
      "viewedAt": null,
      "signedAt": null,
      "declinedAt": null,
      "createdAt": "2026-12-08T08:00:00.000Z",
      "updatedAt": "2026-12-08T08:00:00.000Z",
      "colorIndex": null
    }
  ]
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/envelopes/envelope.routes.ts:43](../../../src/modules/envelopes/envelope.routes.ts#L43) · [modules/recipients/recipient.controller.ts:21](../../../src/modules/recipients/recipient.controller.ts#L21) · [modules/recipients/recipient.schema.ts:44](../../../src/modules/recipients/recipient.schema.ts#L44) · [modules/recipients/recipient.resolvers.ts:15](../../../src/modules/recipients/recipient.resolvers.ts#L15) · [modules/recipients/recipient.mapper.ts](../../../src/modules/recipients/recipient.mapper.ts) · [modules/recipients/recipient.service.ts](../../../src/modules/recipients/recipient.service.ts) · [modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts)

<a id="rest-updatesigningorder"></a>

### API-26 · PATCH /api/v1/envelopes/:id/recipients/order

**SOURCE_VERIFIED** · Owner bearer. Persist the full sequential order or parallel mode using the current version. [11. Recipients](#11-recipients)

Path parameters `id` (UUIDs). Query parameters none. 

Use the owned working configuration. Required ownership, resource and version checks apply.

```http
PATCH /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/recipients/order
Authorization: Bearer <creator_access_token>
Content-Type: application/json
```

```json
{
  "signingMode": "SEQUENTIAL",
  "recipientIds": [
    "ca15f911-d016-47da-8a30-000000000011",
    "ca15f911-d016-47da-8a30-000000000012"
  ],
  "expectedConfigurationVersion": 3
}
```

| Property | Data type | Required | Default | Validation and purpose |
| signingMode | EnvelopeSigningMode! | Yes | — | SEQUENTIAL or PARALLEL; default SEQUENTIAL for creation. Structural update requires current configuration version. |
| recipientIds | [ID!] | No | — | Unique UUID list, max 100; required for SEQUENTIAL and complete if supplied. |
| expectedConfigurationVersion | Int! | Yes | — | Positive integer matching the latest configuration version. |

HTTP 200 with `success`, `message` and `data`. See [SigningOrderResult](#model-signingorderresult) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Signing order updated",
  "data": {
    "signingMode": "SEQUENTIAL",
    "configurationVersion": 5,
    "recipients": [
      {
        "id": "ca15f911-d016-47da-8a30-000000000005",
        "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
        "name": "Maya Chen",
        "email": "maya.chen@example.test",
        "phone": null,
        "company": null,
        "jobTitle": null,
        "role": "SIGNER",
        "signingOrder": 1,
        "status": "PENDING",
        "viewedAt": null,
        "signedAt": null,
        "declinedAt": null,
        "createdAt": "2026-12-08T08:00:00.000Z",
        "updatedAt": "2026-12-08T08:00:00.000Z",
        "colorIndex": null
      },
      {
        "id": "ca15f911-d016-47da-8a30-000000000006",
        "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
        "name": "Eli Morgan",
        "email": "eli.morgan@example.test",
        "phone": null,
        "company": null,
        "jobTitle": null,
        "role": "SIGNER",
        "signingOrder": 2,
        "status": "PENDING",
        "viewedAt": null,
        "signedAt": null,
        "declinedAt": null,
        "createdAt": "2026-12-08T08:00:00.000Z",
        "updatedAt": "2026-12-08T08:00:00.000Z",
        "colorIndex": null
      }
    ]
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/envelopes/envelope.routes.ts:44](../../../src/modules/envelopes/envelope.routes.ts#L44) · [modules/recipients/recipient.controller.ts:61](../../../src/modules/recipients/recipient.controller.ts#L61) · [modules/recipients/recipient.schema.ts:100](../../../src/modules/recipients/recipient.schema.ts#L100) · [modules/recipients/recipient.resolvers.ts:88](../../../src/modules/recipients/recipient.resolvers.ts#L88) · [modules/recipients/recipient.mapper.ts](../../../src/modules/recipients/recipient.mapper.ts) · [modules/recipients/recipient.service.ts](../../../src/modules/recipients/recipient.service.ts) · [modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts)

<a id="rest-recipient"></a>

### API-27 · GET /api/v1/envelopes/:id/recipients/:recipientId

**SOURCE_VERIFIED** · Owner bearer. undefined [11. Recipients](#11-recipients)

Path parameters `id`, `recipientId` (UUIDs). Query parameters none. 

```http
GET /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/recipients/ca15f911-d016-47da-8a30-000000000011
Authorization: Bearer <creator_access_token>
```

HTTP 200 with `success`, `message` and `data`. See [EnvelopeRecipient](#model-enveloperecipient) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Recipient retrieved",
  "data": {
    "id": "ca15f911-d016-47da-8a30-000000000005",
    "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
    "name": "Maya Chen",
    "email": "maya.chen@example.test",
    "phone": null,
    "company": null,
    "jobTitle": null,
    "role": "SIGNER",
    "signingOrder": 1,
    "status": "PENDING",
    "viewedAt": null,
    "signedAt": null,
    "declinedAt": null,
    "createdAt": "2026-12-08T08:00:00.000Z",
    "updatedAt": "2026-12-08T08:00:00.000Z",
    "colorIndex": null
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/envelopes/envelope.routes.ts:45](../../../src/modules/envelopes/envelope.routes.ts#L45) · [modules/recipients/recipient.controller.ts:27](../../../src/modules/recipients/recipient.controller.ts#L27) · [modules/recipients/recipient.schema.ts:37](../../../src/modules/recipients/recipient.schema.ts#L37) · [modules/recipients/recipient.resolvers.ts:23](../../../src/modules/recipients/recipient.resolvers.ts#L23) · [modules/recipients/recipient.mapper.ts](../../../src/modules/recipients/recipient.mapper.ts) · [modules/recipients/recipient.service.ts](../../../src/modules/recipients/recipient.service.ts) · [modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts)

<a id="rest-updaterecipient"></a>

### API-28 · PATCH /api/v1/envelopes/:id/recipients/:recipientId

**SOURCE_VERIFIED** · Owner bearer. Apply a working recipient patch and any required clear-fields confirmation. [11. Recipients](#11-recipients)

Path parameters `id`, `recipientId` (UUIDs). Query parameters none. 

Use the owned working configuration. Required ownership, resource and version checks apply.

```http
PATCH /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/recipients/ca15f911-d016-47da-8a30-000000000011
Authorization: Bearer <creator_access_token>
Content-Type: application/json
```

```json
{
  "jobTitle": "HR Manager"
}
```

| Property | Data type | Required | Default | Validation and purpose |
| name | String | No | — | Trimmed nonempty; max 255 for documents/templates and 200 for recipients. |
| email | String | No | — | Valid trimmed email up to 254, normalized lowercase on write. |
| phone | String | No | — | Trimmed nullable phone up to 32. |
| company | String | No | — | Trimmed nullable company up to 255. |
| jobTitle | String | No | — | Trimmed nullable job title up to 255. |
| role | RecipientRole | No | — | SIGNER, APPROVER or CC. |
| expectedConfigurationVersion | Int | No | — | Positive integer matching the latest configuration version. |
| clearAssignedFields | Boolean | No | false | Explicit true acknowledges clearing a recipient’s assigned fields. |

HTTP 200 with `success`, `message` and `data`. See [RecipientMutationResult](#model-recipientmutationresult) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Recipient updated",
  "data": {
    "recipient": {
      "id": "ca15f911-d016-47da-8a30-000000000005",
      "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
      "name": "Maya Chen",
      "email": "maya.chen@example.test",
      "phone": null,
      "company": null,
      "jobTitle": null,
      "role": "SIGNER",
      "signingOrder": 1,
      "status": "PENDING",
      "viewedAt": null,
      "signedAt": null,
      "declinedAt": null,
      "createdAt": "2026-12-08T08:00:00.000Z",
      "updatedAt": "2026-12-08T08:00:00.000Z",
      "colorIndex": null
    },
    "configurationVersion": 3
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/envelopes/envelope.routes.ts:46](../../../src/modules/envelopes/envelope.routes.ts#L46) · [modules/recipients/recipient.controller.ts:37](../../../src/modules/recipients/recipient.controller.ts#L37) · [modules/recipients/recipient.schema.ts:90](../../../src/modules/recipients/recipient.schema.ts#L90) · [modules/recipients/recipient.resolvers.ts:54](../../../src/modules/recipients/recipient.resolvers.ts#L54) · [modules/recipients/recipient.mapper.ts](../../../src/modules/recipients/recipient.mapper.ts) · [modules/recipients/recipient.service.ts](../../../src/modules/recipients/recipient.service.ts) · [modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts)

<a id="rest-removerecipient"></a>

### API-29 · DELETE /api/v1/envelopes/:id/recipients/:recipientId

**SOURCE_VERIFIED** · Owner bearer. Confirm removal and explicitly clear or reassign working fields first. [11. Recipients](#11-recipients)

Path parameters `id`, `recipientId` (UUIDs). Query parameters none. 

Use the owned working configuration. Required ownership, resource and version checks apply.

```http
DELETE /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/recipients/ca15f911-d016-47da-8a30-000000000011
Authorization: Bearer <creator_access_token>
Content-Type: application/json
```

```json
{
  "clearAssignedFields": false
}
```

| Property | Data type | Required | Default | Validation and purpose |
| clearAssignedFields | Boolean | No | false | Explicit true acknowledges clearing a recipient’s assigned fields. |

HTTP 200 with `success`, `message` and `data`. See [RecipientMutationResult](#model-recipientmutationresult) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Recipient removed",
  "data": {
    "recipient": null,
    "configurationVersion": 10
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/envelopes/envelope.routes.ts:47](../../../src/modules/envelopes/envelope.routes.ts#L47) · [modules/recipients/recipient.controller.ts:49](../../../src/modules/recipients/recipient.controller.ts#L49) · [modules/recipients/recipient.schema.ts:95](../../../src/modules/recipients/recipient.schema.ts#L95) · [modules/recipients/recipient.resolvers.ts:71](../../../src/modules/recipients/recipient.resolvers.ts#L71) · [modules/recipients/recipient.mapper.ts](../../../src/modules/recipients/recipient.mapper.ts) · [modules/recipients/recipient.service.ts](../../../src/modules/recipients/recipient.service.ts) · [modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts)

<a id="rest-fields"></a>

### API-30 · GET /api/v1/envelopes/:id/fields

**SOURCE_VERIFIED** · Owner bearer. Load canonical current working fields when opening or rebasing preparation. [13. Fields](#13-fields)

Path parameters `id` (UUIDs). Query parameters none. 

```http
GET /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/fields
Authorization: Bearer <creator_access_token>
```

HTTP 200 with `success`, `message` and `data`. See [DocumentField](#model-documentfield) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Fields retrieved",
  "data": [
    {
      "id": "ca15f911-d016-47da-8a30-000000000007",
      "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
      "documentId": "ca15f911-d016-47da-8a30-000000000004",
      "recipientId": "ca15f911-d016-47da-8a30-000000000005",
      "type": "SIGNATURE",
      "label": "HR signature",
      "placeholder": null,
      "pageNumber": 1,
      "x": 0.1,
      "y": 0.55,
      "width": 0.3,
      "height": 0.08,
      "required": true,
      "readOnly": false,
      "valueSource": "MANUAL",
      "configuration": null,
      "radioGroupId": null,
      "createdAt": "2026-12-08T08:00:00.000Z",
      "updatedAt": "2026-12-08T08:00:00.000Z"
    }
  ]
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/envelopes/envelope.routes.ts:29](../../../src/modules/envelopes/envelope.routes.ts#L29) · [modules/fields/field.controller.ts:10](../../../src/modules/fields/field.controller.ts#L10) · [modules/fields/field.schema.ts:49](../../../src/modules/fields/field.schema.ts#L49) · [modules/fields/field.resolvers.ts:23](../../../src/modules/fields/field.resolvers.ts#L23) · [modules/fields/field.mapper.ts](../../../src/modules/fields/field.mapper.ts) · [modules/fields/field.service.ts](../../../src/modules/fields/field.service.ts) · [modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/fields/field.service.test.ts](../../../src/modules/fields/field.service.test.ts) · [modules/fields/field.validation.test.ts](../../../src/modules/fields/field.validation.test.ts)

<a id="rest-addfield"></a>

### API-31 · POST /api/v1/envelopes/:id/fields

**SOURCE_VERIFIED** · Owner bearer. Create one working field after attaching a PDF and adding its recipient. [13. Fields](#13-fields)

Path parameters `id` (UUIDs). Query parameters none. A stable idempotency key is required.

Use the owned working configuration. Required ownership, resource and version checks apply.

```http
POST /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/fields
Authorization: Bearer <creator_access_token>
Content-Type: application/json
Idempotency-Key: <key_for_this_action>
```

```json
{
  "recipientId": "ca15f911-d016-47da-8a30-000000000011",
  "type": "SIGNATURE",
  "label": "HR signature",
  "pageNumber": 1,
  "x": 0.1,
  "y": 0.55,
  "width": 0.3,
  "height": 0.08,
  "required": true
}
```

| Property | Data type | Required | Default | Validation and purpose |
| recipientId | ID! | Yes | — | UUID of an active recipient of the envelope. |
| type | DocumentFieldType! | Yes | — | See the exact input definition and service scope. |
| label | String | No | — | Nullable, trimmed; default max 200. |
| placeholder | String | No | — | Nullable, trimmed; default max 250. |
| pageNumber | Int! | Yes | — | Positive integer within the confirmed PDF page count. |
| x | Float! | Yes | — | Normalized left position at most six decimal places. |
| y | Float! | Yes | — | Normalized top position at most six decimal places. |
| width | Float! | Yes | — | Positive normalized width at most six decimal places; field stays on page. |
| height | Float! | Yes | — | Positive normalized height at most six decimal places; field stays on page. |
| required | Boolean | No | true | See the exact input definition and service scope. |
| readOnly | Boolean | No | false | See the exact input definition and service scope. |
| valueSource | DocumentFieldValueSource | No | "MANUAL" | MANUAL, PREFILLED or SYSTEM; consistent with readOnly and type. |
| configuration | JSON | No | — | Nullable JSON object; type-dependent keys and byte budget in the field section. |
| radioGroupId | String | No | — | Required only for RADIO; trimmed 1–100 characters. |

HTTP 201 with `success`, `message` and `data`. See [FieldMutationResult](#model-fieldmutationresult) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Field added",
  "data": {
    "fields": [
      {
        "id": "ca15f911-d016-47da-8a30-000000000007",
        "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
        "documentId": "ca15f911-d016-47da-8a30-000000000004",
        "recipientId": "ca15f911-d016-47da-8a30-000000000005",
        "type": "SIGNATURE",
        "label": "HR signature",
        "placeholder": null,
        "pageNumber": 1,
        "x": 0.1,
        "y": 0.55,
        "width": 0.3,
        "height": 0.08,
        "required": true,
        "readOnly": false,
        "valueSource": "MANUAL",
        "configuration": null,
        "radioGroupId": null,
        "createdAt": "2026-12-08T08:00:00.000Z",
        "updatedAt": "2026-12-08T08:00:00.000Z"
      }
    ],
    "structuralVersion": 2
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/envelopes/envelope.routes.ts:30](../../../src/modules/envelopes/envelope.routes.ts#L30) · [modules/fields/field.controller.ts:25](../../../src/modules/fields/field.controller.ts#L25) · [modules/fields/field.schema.ts:98](../../../src/modules/fields/field.schema.ts#L98) · [modules/fields/field.resolvers.ts:41](../../../src/modules/fields/field.resolvers.ts#L41) · [modules/fields/field.mapper.ts](../../../src/modules/fields/field.mapper.ts) · [modules/fields/field.service.ts](../../../src/modules/fields/field.service.ts) · [modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/fields/field.service.test.ts](../../../src/modules/fields/field.service.test.ts) · [modules/fields/field.validation.test.ts](../../../src/modules/fields/field.validation.test.ts)

<a id="rest-savefields"></a>

### API-32 · PUT /api/v1/envelopes/:id/fields/batch

**SOURCE_VERIFIED** · Owner bearer. Atomically drain a frozen optimistic batch with a stable key and expected structural version. [13. Fields](#13-fields)

Path parameters `id` (UUIDs). Query parameters none. A stable idempotency key is required.

Use the owned working configuration. Required ownership, resource and version checks apply.

```http
PUT /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/fields/batch
Authorization: Bearer <creator_access_token>
Content-Type: application/json
Idempotency-Key: <key_for_this_action>
```

```json
{
  "expectedStructuralVersion": 3,
  "operations": [
    {
      "operation": "UPDATE",
      "field": {
        "recipientId": "ca15f911-d016-47da-8a30-000000000011",
        "type": "SIGNATURE",
        "label": "HR signature",
        "pageNumber": 1,
        "x": 0.1,
        "y": 0.57,
        "width": 0.3,
        "height": 0.08,
        "required": true,
        "id": "ca15f911-d016-47da-8a30-000000000041"
      }
    },
    {
      "operation": "UPDATE",
      "field": {
        "recipientId": "ca15f911-d016-47da-8a30-000000000012",
        "type": "SIGNATURE",
        "label": "Intern signature",
        "pageNumber": 1,
        "x": 0.1,
        "y": 0.74,
        "width": 0.3,
        "height": 0.08,
        "required": true,
        "id": "ca15f911-d016-47da-8a30-000000000042"
      }
    },
    {
      "operation": "CREATE",
      "field": {
        "recipientId": "ca15f911-d016-47da-8a30-000000000012",
        "type": "FULL_NAME",
        "label": "Intern full name",
        "pageNumber": 1,
        "x": 0.1,
        "y": 0.34,
        "width": 0.3,
        "height": 0.08,
        "required": true
      }
    },
    {
      "operation": "CREATE",
      "field": {
        "recipientId": "ca15f911-d016-47da-8a30-000000000012",
        "type": "DATE_SIGNED",
        "label": "Intern signing date",
        "pageNumber": 1,
        "x": 0.1,
        "y": 0.84,
        "width": 0.3,
        "height": 0.08,
        "required": true,
        "readOnly": true,
        "valueSource": "SYSTEM"
      }
    }
  ]
}
```

| Property | Data type | Required | Default | Validation and purpose |
| expectedStructuralVersion | Int! | Yes | — | Positive integer matching the latest structural version. |
| operations | [JSON!]! | Yes | — | Atomic discriminated CREATE/UPDATE/DELETE array; default max 100. |

HTTP 200 with `success`, `message` and `data`. See [FieldMutationResult](#model-fieldmutationresult) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Fields saved",
  "data": {
    "fields": [
      {
        "id": "ca15f911-d016-47da-8a30-000000000007",
        "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
        "documentId": "ca15f911-d016-47da-8a30-000000000004",
        "recipientId": "ca15f911-d016-47da-8a30-000000000005",
        "type": "SIGNATURE",
        "label": "HR signature",
        "placeholder": null,
        "pageNumber": 1,
        "x": 0.1,
        "y": 0.57,
        "width": 0.3,
        "height": 0.08,
        "required": true,
        "readOnly": false,
        "valueSource": "MANUAL",
        "configuration": null,
        "radioGroupId": null,
        "createdAt": "2026-12-08T08:00:00.000Z",
        "updatedAt": "2026-12-08T08:00:00.000Z"
      },
      {
        "id": "ca15f911-d016-47da-8a30-000000000008",
        "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
        "documentId": "ca15f911-d016-47da-8a30-000000000004",
        "recipientId": "ca15f911-d016-47da-8a30-000000000006",
        "type": "SIGNATURE",
        "label": "Intern signature",
        "placeholder": null,
        "pageNumber": 1,
        "x": 0.1,
        "y": 0.74,
        "width": 0.3,
        "height": 0.08,
        "required": true,
        "readOnly": false,
        "valueSource": "MANUAL",
        "configuration": null,
        "radioGroupId": null,
        "createdAt": "2026-12-08T08:00:00.000Z",
        "updatedAt": "2026-12-08T08:00:00.000Z"
      },
      {
        "id": "ca15f911-d016-47da-8a30-000000000017",
        "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
        "documentId": "ca15f911-d016-47da-8a30-000000000004",
        "recipientId": "ca15f911-d016-47da-8a30-000000000006",
        "type": "FULL_NAME",
        "label": "Intern full name",
        "placeholder": null,
        "pageNumber": 1,
        "x": 0.1,
        "y": 0.34,
        "width": 0.3,
        "height": 0.08,
        "required": true,
        "readOnly": false,
        "valueSource": "MANUAL",
        "configuration": null,
        "radioGroupId": null,
        "createdAt": "2026-12-08T08:00:00.000Z",
        "updatedAt": "2026-12-08T08:00:00.000Z"
      },
      {
        "id": "ca15f911-d016-47da-8a30-000000000018",
        "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
        "documentId": "ca15f911-d016-47da-8a30-000000000004",
        "recipientId": "ca15f911-d016-47da-8a30-000000000006",
        "type": "DATE_SIGNED",
        "label": "Intern signing date",
        "placeholder": null,
        "pageNumber": 1,
        "x": 0.1,
        "y": 0.84,
        "width": 0.3,
        "height": 0.08,
        "required": true,
        "readOnly": true,
        "valueSource": "SYSTEM",
        "configuration": null,
        "radioGroupId": null,
        "createdAt": "2026-12-08T08:00:00.000Z",
        "updatedAt": "2026-12-08T08:00:00.000Z"
      }
    ],
    "structuralVersion": 4
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/envelopes/envelope.routes.ts:31](../../../src/modules/envelopes/envelope.routes.ts#L31) · [modules/fields/field.controller.ts:60](../../../src/modules/fields/field.controller.ts#L60) · [modules/fields/field.schema.ts:101](../../../src/modules/fields/field.schema.ts#L101) · [modules/fields/field.resolvers.ts:85](../../../src/modules/fields/field.resolvers.ts#L85) · [modules/fields/field.mapper.ts](../../../src/modules/fields/field.mapper.ts) · [modules/fields/field.service.ts](../../../src/modules/fields/field.service.ts) · [modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/fields/field.service.test.ts](../../../src/modules/fields/field.service.test.ts) · [modules/fields/field.validation.test.ts](../../../src/modules/fields/field.validation.test.ts)

<a id="rest-field"></a>

### API-33 · GET /api/v1/envelopes/:id/fields/:fieldId

**SOURCE_VERIFIED** · Owner bearer. Load an individual working field by ID for property inspection. [13. Fields](#13-fields)

Path parameters `id`, `fieldId` (UUIDs). Query parameters none. 

```http
GET /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/fields/ca15f911-d016-47da-8a30-000000000041
Authorization: Bearer <creator_access_token>
```

HTTP 200 with `success`, `message` and `data`. See [DocumentField](#model-documentfield) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Field retrieved",
  "data": {
    "id": "ca15f911-d016-47da-8a30-000000000007",
    "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
    "documentId": "ca15f911-d016-47da-8a30-000000000004",
    "recipientId": "ca15f911-d016-47da-8a30-000000000005",
    "type": "SIGNATURE",
    "label": "HR signature",
    "placeholder": null,
    "pageNumber": 1,
    "x": 0.1,
    "y": 0.55,
    "width": 0.3,
    "height": 0.08,
    "required": true,
    "readOnly": false,
    "valueSource": "MANUAL",
    "configuration": null,
    "radioGroupId": null,
    "createdAt": "2026-12-08T08:00:00.000Z",
    "updatedAt": "2026-12-08T08:00:00.000Z"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/envelopes/envelope.routes.ts:32](../../../src/modules/envelopes/envelope.routes.ts#L32) · [modules/fields/field.controller.ts:15](../../../src/modules/fields/field.controller.ts#L15) · [modules/fields/field.schema.ts:94](../../../src/modules/fields/field.schema.ts#L94) · [modules/fields/field.resolvers.ts:31](../../../src/modules/fields/field.resolvers.ts#L31) · [modules/fields/field.mapper.ts](../../../src/modules/fields/field.mapper.ts) · [modules/fields/field.service.ts](../../../src/modules/fields/field.service.ts) · [modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/fields/field.service.test.ts](../../../src/modules/fields/field.service.test.ts) · [modules/fields/field.validation.test.ts](../../../src/modules/fields/field.validation.test.ts)

<a id="rest-updatefield"></a>

### API-34 · PATCH /api/v1/envelopes/:id/fields/:fieldId

**SOURCE_VERIFIED** · Owner bearer. Patch a working field after checking its current document and assignment. [13. Fields](#13-fields)

Path parameters `id`, `fieldId` (UUIDs). Query parameters none. 

Use the owned working configuration. Required ownership, resource and version checks apply.

```http
PATCH /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/fields/ca15f911-d016-47da-8a30-000000000041
Authorization: Bearer <creator_access_token>
Content-Type: application/json
```

```json
{
  "y": 0.57
}
```

| Property | Data type | Required | Default | Validation and purpose |
| recipientId | ID | No | — | UUID of an active recipient of the envelope. |
| type | DocumentFieldType | No | — | See the exact input definition and service scope. |
| label | String | No | — | Nullable, trimmed; default max 200. |
| placeholder | String | No | — | Nullable, trimmed; default max 250. |
| pageNumber | Int | No | — | Positive integer within the confirmed PDF page count. |
| x | Float | No | — | Normalized left position at most six decimal places. |
| y | Float | No | — | Normalized top position at most six decimal places. |
| width | Float | No | — | Positive normalized width at most six decimal places; field stays on page. |
| height | Float | No | — | Positive normalized height at most six decimal places; field stays on page. |
| required | Boolean | No | true on create | See the exact input definition and service scope. |
| readOnly | Boolean | No | false on create | See the exact input definition and service scope. |
| valueSource | DocumentFieldValueSource | No | MANUAL on create | MANUAL, PREFILLED or SYSTEM; consistent with readOnly and type. |
| configuration | JSON | No | — | Nullable JSON object; type-dependent keys and byte budget in the field section. |
| radioGroupId | String | No | — | Required only for RADIO; trimmed 1–100 characters. |

HTTP 200 with `success`, `message` and `data`. See [FieldMutationResult](#model-fieldmutationresult) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Field updated",
  "data": {
    "fields": [
      {
        "id": "ca15f911-d016-47da-8a30-000000000007",
        "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
        "documentId": "ca15f911-d016-47da-8a30-000000000004",
        "recipientId": "ca15f911-d016-47da-8a30-000000000005",
        "type": "SIGNATURE",
        "label": "HR signature",
        "placeholder": null,
        "pageNumber": 1,
        "x": 0.1,
        "y": 0.55,
        "width": 0.3,
        "height": 0.08,
        "required": true,
        "readOnly": false,
        "valueSource": "MANUAL",
        "configuration": null,
        "radioGroupId": null,
        "createdAt": "2026-12-08T08:00:00.000Z",
        "updatedAt": "2026-12-08T08:00:00.000Z"
      },
      {
        "id": "ca15f911-d016-47da-8a30-000000000008",
        "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
        "documentId": "ca15f911-d016-47da-8a30-000000000004",
        "recipientId": "ca15f911-d016-47da-8a30-000000000006",
        "type": "SIGNATURE",
        "label": "Intern signature",
        "placeholder": null,
        "pageNumber": 1,
        "x": 0.1,
        "y": 0.72,
        "width": 0.3,
        "height": 0.08,
        "required": true,
        "readOnly": false,
        "valueSource": "MANUAL",
        "configuration": null,
        "radioGroupId": null,
        "createdAt": "2026-12-08T08:00:00.000Z",
        "updatedAt": "2026-12-08T08:00:00.000Z"
      }
    ],
    "structuralVersion": 4
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/envelopes/envelope.routes.ts:33](../../../src/modules/envelopes/envelope.routes.ts#L33) · [modules/fields/field.controller.ts:37](../../../src/modules/fields/field.controller.ts#L37) · [modules/fields/field.schema.ts:99](../../../src/modules/fields/field.schema.ts#L99) · [modules/fields/field.resolvers.ts:56](../../../src/modules/fields/field.resolvers.ts#L56) · [modules/fields/field.mapper.ts](../../../src/modules/fields/field.mapper.ts) · [modules/fields/field.service.ts](../../../src/modules/fields/field.service.ts) · [modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/fields/field.service.test.ts](../../../src/modules/fields/field.service.test.ts) · [modules/fields/field.validation.test.ts](../../../src/modules/fields/field.validation.test.ts)

<a id="rest-removefield"></a>

### API-35 · DELETE /api/v1/envelopes/:id/fields/:fieldId

**SOURCE_VERIFIED** · Owner bearer. Delete one working field and reconcile source detail. [13. Fields](#13-fields)

Path parameters `id`, `fieldId` (UUIDs). Query parameters none. 

Use the owned working configuration. Required ownership, resource and version checks apply.

```http
DELETE /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/fields/ca15f911-d016-47da-8a30-000000000041
Authorization: Bearer <creator_access_token>
```

HTTP 200 with `success`, `message` and `data`. See [FieldMutationResult](#model-fieldmutationresult) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Field removed",
  "data": {
    "fields": [
      {
        "id": "ca15f911-d016-47da-8a30-000000000008",
        "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
        "documentId": "ca15f911-d016-47da-8a30-000000000004",
        "recipientId": "ca15f911-d016-47da-8a30-000000000006",
        "type": "SIGNATURE",
        "label": "Intern signature",
        "placeholder": null,
        "pageNumber": 1,
        "x": 0.1,
        "y": 0.72,
        "width": 0.3,
        "height": 0.08,
        "required": true,
        "readOnly": false,
        "valueSource": "MANUAL",
        "configuration": null,
        "radioGroupId": null,
        "createdAt": "2026-12-08T08:00:00.000Z",
        "updatedAt": "2026-12-08T08:00:00.000Z"
      }
    ],
    "structuralVersion": 5
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/envelopes/envelope.routes.ts:34](../../../src/modules/envelopes/envelope.routes.ts#L34) · [modules/fields/field.controller.ts:49](../../../src/modules/fields/field.controller.ts#L49) · [modules/fields/field.schema.ts:100](../../../src/modules/fields/field.schema.ts#L100) · [modules/fields/field.resolvers.ts:71](../../../src/modules/fields/field.resolvers.ts#L71) · [modules/fields/field.mapper.ts](../../../src/modules/fields/field.mapper.ts) · [modules/fields/field.service.ts](../../../src/modules/fields/field.service.ts) · [modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/fields/field.service.test.ts](../../../src/modules/fields/field.service.test.ts) · [modules/fields/field.validation.test.ts](../../../src/modules/fields/field.validation.test.ts)

<a id="rest-validateenvelope"></a>

### API-36 · POST /api/v1/envelopes/:id/validate

**SOURCE_VERIFIED** · Owner bearer. Validate the latest working envelope after flushing edits. Show issue codes and affected field or recipient. [17. Revisions](#17-revisions)

Path parameters `id` (UUIDs). Query parameters none. 

```http
POST /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/validate
Authorization: Bearer <creator_access_token>
```

HTTP 200 with `success`, `message` and `data`. See [EnvelopeValidationResult](#model-envelopevalidationresult) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Envelope validation completed",
  "data": {
    "valid": true,
    "configurationVersion": 9,
    "structuralVersion": 4,
    "errors": [],
    "warnings": []
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/envelopes/envelope.routes.ts:21](../../../src/modules/envelopes/envelope.routes.ts#L21) · [modules/revisions/revision.controller.ts:10](../../../src/modules/revisions/revision.controller.ts#L10) · [modules/revisions/revision.schema.ts:179](../../../src/modules/revisions/revision.schema.ts#L179) · [modules/revisions/revision.resolvers.ts:51](../../../src/modules/revisions/revision.resolvers.ts#L51) · [modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) · [modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts)

<a id="rest-sendenvelope"></a>

### API-37 · POST /api/v1/envelopes/:id/send

**SOURCE_VERIFIED** · Owner bearer. Issue a valid first revision and reflect queued invitations. Refetch revisions and activity. [17. Revisions](#17-revisions)

Path parameters `id` (UUIDs). Query parameters none. A stable idempotency key is required.

First issuance only, with no current revision. Service guard admits DRAFT or a legacy SENT without an issued revision.

```http
POST /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/send
Authorization: Bearer <creator_access_token>
Content-Type: application/json
Idempotency-Key: <key_for_this_action>
```

```json
{
  "expectedConfigurationVersion": 3
}
```

| Property | Data type | Required | Default | Validation and purpose |
| expectedConfigurationVersion | Int! | Yes | — | Positive integer matching the latest configuration version. |

HTTP 201 with `success`, `message` and `data`. See [EnvelopeIssuanceResult](#model-envelopeissuanceresult) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Envelope issued",
  "data": {
    "success": true,
    "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
    "revisionId": "ca15f911-d016-47da-8a30-000000000009",
    "revisionNumber": 1,
    "status": "SENT",
    "configurationVersion": 9,
    "invitationStatus": "QUEUED",
    "eligibleRecipientCount": 1,
    "issuedAt": "2026-12-08T08:00:00.000Z"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |
| Configuration or required values invalid | 422 | BAD_USER_INPUT | Render the corresponding validation issues. |

[modules/envelopes/envelope.routes.ts:22](../../../src/modules/envelopes/envelope.routes.ts#L22) · [modules/revisions/revision.controller.ts:18](../../../src/modules/revisions/revision.controller.ts#L18) · [modules/revisions/revision.schema.ts:180](../../../src/modules/revisions/revision.schema.ts#L180) · [modules/revisions/revision.resolvers.ts:59](../../../src/modules/revisions/revision.resolvers.ts#L59) · [modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) · [modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts)

<a id="rest-reissueenvelope"></a>

### API-38 · POST /api/v1/envelopes/:id/reissue

**SOURCE_VERIFIED** · Owner bearer. After material edits, confirm issuance of a new revision and refresh current IDs and activity. [17. Revisions](#17-revisions)

Path parameters `id` (UUIDs). Query parameters none. A stable idempotency key is required.

Current issued revision, valid material change, matching configuration version and confirmation. The reference UI hides it for terminal states.

```http
POST /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/reissue
Authorization: Bearer <creator_access_token>
Content-Type: application/json
Idempotency-Key: <key_for_this_action>
```

```json
{
  "expectedConfigurationVersion": 3,
  "expectedCurrentRevisionId": "ca15f911-d016-47da-8a30-000000000005",
  "reason": "Corrected agreement terms",
  "confirmReissue": true
}
```

| Property | Data type | Required | Default | Validation and purpose |
| expectedConfigurationVersion | Int! | Yes | — | Positive integer matching the latest configuration version. |
| expectedCurrentRevisionId | ID! | Yes | — | UUID matching the current issued revision. |
| reason | String! | Yes | — | Trimmed 1–500 characters when supplied. |
| confirmReissue | Boolean! | Yes | — | Literal true. |

HTTP 201 with `success`, `message` and `data`. See [EnvelopeIssuanceResult](#model-envelopeissuanceresult) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Envelope reissued",
  "data": {
    "success": true,
    "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
    "revisionId": "ca15f911-d016-47da-8a30-000000000009",
    "revisionNumber": 1,
    "status": "SENT",
    "configurationVersion": 9,
    "invitationStatus": "QUEUED",
    "eligibleRecipientCount": 1,
    "issuedAt": "2026-12-08T08:00:00.000Z"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |
| Configuration or required values invalid | 422 | BAD_USER_INPUT | Render the corresponding validation issues. |

[modules/envelopes/envelope.routes.ts:23](../../../src/modules/envelopes/envelope.routes.ts#L23) · [modules/revisions/revision.controller.ts:29](../../../src/modules/revisions/revision.controller.ts#L29) · [modules/revisions/revision.schema.ts:181](../../../src/modules/revisions/revision.schema.ts#L181) · [modules/revisions/revision.resolvers.ts:72](../../../src/modules/revisions/revision.resolvers.ts#L72) · [modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) · [modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts)

<a id="rest-enveloperevisions"></a>

### API-39 · GET /api/v1/envelopes/:id/revisions

**SOURCE_VERIFIED** · Owner bearer. Page through the immutable issued revisions for the owner. [17. Revisions](#17-revisions)

Path parameters `id` (UUIDs). Query parameters first (1–100, default 20), after. 

```http
GET /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/revisions?first=20
Authorization: Bearer <creator_access_token>
```

HTTP 200 with `success`, `message` and `data`. See [EnvelopeRevisionPage](#model-enveloperevisionpage) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Envelope revisions retrieved",
  "data": {
    "items": [
      {
        "id": "ca15f911-d016-47da-8a30-000000000009",
        "revisionNumber": 1,
        "configurationVersion": 9,
        "issuedAt": "2026-12-08T08:00:00.000Z",
        "contentHash": "2db2ef5bee230739f96329c75352217e3170acaad4c2dade128f21e688db55df",
        "snapshotHash": "82086d27e9fdd6b9869117f764722c3bedac2f55fea9abb9ee104524d38d5242",
        "createdById": "ca15f911-d016-47da-8a30-000000000002",
        "workflowStatus": "IN_PROGRESS",
        "isCurrent": true
      }
    ],
    "pageInfo": {
      "hasNextPage": false,
      "endCursor": null
    }
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/envelopes/envelope.routes.ts:24](../../../src/modules/envelopes/envelope.routes.ts#L24) · [modules/revisions/revision.controller.ts:63](../../../src/modules/revisions/revision.controller.ts#L63) · [modules/revisions/revision.schema.ts:173](../../../src/modules/revisions/revision.schema.ts#L173) · [modules/revisions/revision.resolvers.ts:17](../../../src/modules/revisions/revision.resolvers.ts#L17) · [modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) · [modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts)

<a id="rest-enveloperevision"></a>

### API-40 · GET /api/v1/envelopes/:id/revisions/:revisionId

**SOURCE_VERIFIED** · Owner bearer. Load one issued snapshot, recipient states and invitation delivery states. [17. Revisions](#17-revisions)

Path parameters `id`, `revisionId` (UUIDs). Query parameters none. 

```http
GET /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/revisions/ca15f911-d016-47da-8a30-000000000005
Authorization: Bearer <creator_access_token>
```

HTTP 200 with `success`, `message` and `data`. See [EnvelopeRevisionDetail](#model-enveloperevisiondetail) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Envelope revision retrieved",
  "data": {
    "id": "ca15f911-d016-47da-8a30-000000000009",
    "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
    "revisionNumber": 1,
    "configurationVersion": 9,
    "issuedAt": "2026-12-08T08:00:00.000Z",
    "reason": null,
    "contentHash": "2db2ef5bee230739f96329c75352217e3170acaad4c2dade128f21e688db55df",
    "snapshotHash": "82086d27e9fdd6b9869117f764722c3bedac2f55fea9abb9ee104524d38d5242",
    "snapshot": {
      "schemaVersion": 1,
      "revisionNumber": 1,
      "configurationVersion": 9,
      "contentHash": "2db2ef5bee230739f96329c75352217e3170acaad4c2dade128f21e688db55df",
      "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
      "title": "Internship Agreement",
      "subject": "Please sign the internship agreement",
      "message": "Maya and Eli, please review and sign the attached agreement.",
      "signingMode": "SEQUENTIAL",
      "expiresAt": null,
      "document": {
        "id": "ca15f911-d016-47da-8a30-000000000004",
        "assetId": "ca15f911-d016-47da-8a30-000000000003",
        "name": "Internship Agreement.pdf",
        "storageKey": "fixtures/internship-agreement.pdf",
        "checksum": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "pageCount": 1
      },
      "recipients": [
        {
          "id": "ca15f911-d016-47da-8a30-000000000005",
          "name": "Maya Chen",
          "email": "maya.chen@example.test",
          "role": "SIGNER",
          "signingOrder": 1
        },
        {
          "id": "ca15f911-d016-47da-8a30-000000000006",
          "name": "Eli Morgan",
          "email": "eli.morgan@example.test",
          "role": "SIGNER",
          "signingOrder": 2
        }
      ],
      "fields": [
        {
          "id": "ca15f911-d016-47da-8a30-000000000007",
          "recipientId": "ca15f911-d016-47da-8a30-000000000005",
          "type": "SIGNATURE",
          "label": "HR signature",
          "placeholder": null,
          "pageNumber": 1,
          "x": 0.1,
          "y": 0.57,
          "width": 0.3,
          "height": 0.08,
          "required": true,
          "readOnly": false,
          "valueSource": "MANUAL",
          "configuration": null,
          "radioGroupId": null
        },
        {
          "id": "ca15f911-d016-47da-8a30-000000000008",
          "recipientId": "ca15f911-d016-47da-8a30-000000000006",
          "type": "SIGNATURE",
          "label": "Intern signature",
          "placeholder": null,
          "pageNumber": 1,
          "x": 0.1,
          "y": 0.74,
          "width": 0.3,
          "height": 0.08,
          "required": true,
          "readOnly": false,
          "valueSource": "MANUAL",
          "configuration": null,
          "radioGroupId": null
        },
        {
          "id": "ca15f911-d016-47da-8a30-000000000017",
          "recipientId": "ca15f911-d016-47da-8a30-000000000006",
          "type": "FULL_NAME",
          "label": "Intern full name",
          "placeholder": null,
          "pageNumber": 1,
          "x": 0.1,
          "y": 0.34,
          "width": 0.3,
          "height": 0.08,
          "required": true,
          "readOnly": false,
          "valueSource": "MANUAL",
          "configuration": null,
          "radioGroupId": null
        },
        {
          "id": "ca15f911-d016-47da-8a30-000000000018",
          "recipientId": "ca15f911-d016-47da-8a30-000000000006",
          "type": "DATE_SIGNED",
          "label": "Intern signing date",
          "placeholder": null,
          "pageNumber": 1,
          "x": 0.1,
          "y": 0.84,
          "width": 0.3,
          "height": 0.08,
          "required": true,
          "readOnly": true,
          "valueSource": "SYSTEM",
          "configuration": null,
          "radioGroupId": null
        }
      ]
    },
    "workflowStatus": "IN_PROGRESS",
    "recipients": [
      {
        "id": "ca15f911-d016-47da-8a30-000000000010",
        "recipientId": "ca15f911-d016-47da-8a30-000000000005",
        "name": "Maya Chen",
        "email": "maya.chen@example.test",
        "role": "SIGNER",
        "signingOrder": 1,
        "status": "ELIGIBLE",
        "invitationEmailStatus": "QUEUED",
        "invitationEmailAcceptedAt": null,
        "invitationEmailRetryAt": null,
        "invitedAt": null,
        "viewedAt": null,
        "completedAt": null,
        "declinedAt": null
      },
      {
        "id": "ca15f911-d016-47da-8a30-000000000011",
        "recipientId": "ca15f911-d016-47da-8a30-000000000006",
        "name": "Eli Morgan",
        "email": "eli.morgan@example.test",
        "role": "SIGNER",
        "signingOrder": 2,
        "status": "WAITING",
        "invitationEmailStatus": "WAITING",
        "invitationEmailAcceptedAt": null,
        "invitationEmailRetryAt": null,
        "invitedAt": null,
        "viewedAt": null,
        "completedAt": null,
        "declinedAt": null
      }
    ]
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/envelopes/envelope.routes.ts:25](../../../src/modules/envelopes/envelope.routes.ts#L25) · [modules/revisions/revision.controller.ts:73](../../../src/modules/revisions/revision.controller.ts#L73) · [modules/revisions/revision.schema.ts:174](../../../src/modules/revisions/revision.schema.ts#L174) · [modules/revisions/revision.resolvers.ts:25](../../../src/modules/revisions/revision.resolvers.ts#L25) · [modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) · [modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts)

<a id="rest-resendinvitation"></a>

### API-41 · POST /api/v1/envelopes/:id/recipients/:recipientId/resend

**SOURCE_VERIFIED** · Owner bearer. Queue an eligible recipient replacement invitation, subject to cooldown and hourly restrictions. [17. Revisions](#17-revisions)

Path parameters `id`, `recipientId` (UUIDs). Query parameters none. A stable idempotency key is required.

Current unexpired eligible non-CC revision recipient, with cooldown and hourly quota.

```http
POST /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/recipients/ca15f911-d016-47da-8a30-000000000011/resend
Authorization: Bearer <creator_access_token>
Idempotency-Key: <key_for_this_action>
```

HTTP 200 with `success`, `message` and `data`. See [EnvelopeIssuanceResult](#model-envelopeissuanceresult) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Invitation resent",
  "data": {
    "success": true,
    "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
    "revisionId": "ca15f911-d016-47da-8a30-000000000009",
    "revisionNumber": 1,
    "status": "SENT",
    "configurationVersion": 9,
    "invitationStatus": "QUEUED",
    "eligibleRecipientCount": 1,
    "issuedAt": "2026-12-08T08:00:00.000Z"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |
| Resend restriction | 429 | TOO_MANY_REQUESTS | Wait for eligibility or cooldown. |

[modules/envelopes/envelope.routes.ts:26](../../../src/modules/envelopes/envelope.routes.ts#L26) · [modules/revisions/revision.controller.ts:40](../../../src/modules/revisions/revision.controller.ts#L40) · [modules/revisions/revision.schema.ts:182](../../../src/modules/revisions/revision.schema.ts#L182) · [modules/revisions/revision.resolvers.ts:85](../../../src/modules/revisions/revision.resolvers.ts#L85) · [modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) · [modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts)

<a id="rest-voidenvelope"></a>

### API-42 · POST /api/v1/envelopes/:id/void

**SOURCE_VERIFIED** · Owner bearer. Confirm voiding an issued revision using its current ID. Refresh revision and invalidate active UI. [17. Revisions](#17-revisions)

Path parameters `id` (UUIDs). Query parameters none. A stable idempotency key is required.

Current issued revision. Service blocks COMPLETED and VOIDED.

```http
POST /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/void
Authorization: Bearer <creator_access_token>
Content-Type: application/json
Idempotency-Key: <key_for_this_action>
```

```json
{
  "expectedCurrentRevisionId": "ca15f911-d016-47da-8a30-000000000005",
  "reason": "Test agreement withdrawn"
}
```

| Property | Data type | Required | Default | Validation and purpose |
| expectedCurrentRevisionId | ID! | Yes | — | UUID matching the current issued revision. |
| reason | String! | Yes | — | Trimmed 1–500 characters when supplied. |

HTTP 200 with `success`, `message` and `data`. See [EnvelopeIssuanceResult](#model-envelopeissuanceresult) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Envelope voided",
  "data": {
    "success": true,
    "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
    "revisionId": "ca15f911-d016-47da-8a30-000000000009",
    "revisionNumber": 1,
    "status": "VOIDED",
    "configurationVersion": 9,
    "invitationStatus": "QUEUED",
    "eligibleRecipientCount": 0,
    "issuedAt": "2026-12-08T08:00:00.000Z"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/envelopes/envelope.routes.ts:27](../../../src/modules/envelopes/envelope.routes.ts#L27) · [modules/revisions/revision.controller.ts:52](../../../src/modules/revisions/revision.controller.ts#L52) · [modules/revisions/revision.schema.ts:183](../../../src/modules/revisions/revision.schema.ts#L183) · [modules/revisions/revision.resolvers.ts:99](../../../src/modules/revisions/revision.resolvers.ts#L99) · [modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) · [modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts)

<a id="rest-exchangesigninginvitation"></a>

### API-45 · POST /api/v1/signing/exchange

**SOURCE_VERIFIED** · Invitation token. Exchange the recipient invitation token and retain the returned revision-scoped credential. [18. Signing](#18-signing)

Path parameters none. Query parameters none. 

Valid current invitation for an eligible required recipient with an open agreement.

```http
POST /api/v1/signing/exchange
Content-Type: application/json
```

```json
{
  "invitationToken": "EXAMPLE_INVITATION_TOKEN_32_CHARS"
}
```

| Property | Data type | Required | Default | Validation and purpose |
| invitationToken | String! | Yes | — | Trimmed opaque string of 32–256 characters. |

HTTP 200 with `success`, `message` and `data`. See [SigningExchangeResult](#model-signingexchangeresult) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Signing invitation exchanged",
  "data": {
    "signingCredential": "<restricted-signing-credential>",
    "credentialExpiresAt": "2026-12-08T08:00:00.000Z",
    "revisionId": "ca15f911-d016-47da-8a30-000000000009",
    "revisionRecipientId": "ca15f911-d016-47da-8a30-000000000010"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid or expired signing session or invitation | 401/410 | UNAUTHENTICATED / CONFLICT | Recover by reopening the authorized invitation or request a new link. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/signing/signing.routes.ts:7](../../../src/modules/signing/signing.routes.ts#L7) · [modules/signing/signing.controller.ts:10](../../../src/modules/signing/signing.controller.ts#L10) · [modules/signing/signing.schema.ts:219](../../../src/modules/signing/signing.schema.ts#L219) · [modules/signing/signing.resolvers.ts:26](../../../src/modules/signing/signing.resolvers.ts#L26) · [modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts)

<a id="rest-signingcontext"></a>

### API-46 · GET /api/v1/signing/context

**SOURCE_VERIFIED** · Signing credential. Load open signing context, consent policy, role, readiness and permissions. [18. Signing](#18-signing)

Path parameters none. Query parameters none. 

Use an active, current revision session with the indicated role and permission.

```http
GET /api/v1/signing/context
X-Signing-Credential: <signing_credential>
```

HTTP 200 with `success`, `message` and `data`. See [SigningContextView](#model-signingcontextview) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Signing context retrieved",
  "data": {
    "revisionId": "ca15f911-d016-47da-8a30-000000000009",
    "revisionNumber": 1,
    "title": "Internship Agreement",
    "senderName": "Maya Chen",
    "recipient": {
      "name": "Maya Chen",
      "email": "maya.chen@example.test",
      "role": "SIGNER",
      "status": "VIEWED"
    },
    "document": {
      "name": "Internship Agreement.pdf",
      "pageCount": 1
    },
    "consentRequired": true,
    "consentAccepted": false,
    "consentPolicyVersion": "1",
    "consentText": "<electronic consent text>",
    "permissions": {
      "canView": true,
      "canEditDraftFields": true,
      "canSubmit": true,
      "canDecline": true,
      "canApprove": false
    },
    "progress": {
      "requiredFields": 1,
      "completedRequiredFields": 0
    }
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid or expired signing session or invitation | 401/410 | UNAUTHENTICATED / CONFLICT | Recover by reopening the authorized invitation or request a new link. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |

[modules/signing/signing.routes.ts:8](../../../src/modules/signing/signing.routes.ts#L8) · [modules/signing/signing.controller.ts:14](../../../src/modules/signing/signing.controller.ts#L14) · [modules/signing/signing.schema.ts:212](../../../src/modules/signing/signing.schema.ts#L212) · [modules/signing/signing.resolvers.ts:12](../../../src/modules/signing/signing.resolvers.ts#L12) · [modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts)

<a id="rest-signingfields"></a>

### API-47 · GET /api/v1/signing/fields

**SOURCE_VERIFIED** · Signing credential. Load fields and permitted shared submitted evidence for the active revision. [18. Signing](#18-signing)

Path parameters none. Query parameters none. 

Use an active, current revision session with the indicated role and permission.

```http
GET /api/v1/signing/fields
X-Signing-Credential: <signing_credential>
```

HTTP 200 with `success`, `message` and `data`. See [SigningFieldView](#model-signingfieldview) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Signing fields retrieved",
  "data": [
    {
      "fieldId": "ca15f911-d016-47da-8a30-000000000007",
      "recipientId": "ca15f911-d016-47da-8a30-000000000005",
      "assignedToViewer": true,
      "type": "SIGNATURE",
      "label": "HR signature",
      "placeholder": null,
      "pageNumber": 1,
      "x": 0.1,
      "y": 0.55,
      "width": 0.3,
      "height": 0.08,
      "required": true,
      "readOnly": false,
      "valueSource": "MANUAL",
      "configuration": null,
      "radioGroupId": null,
      "value": null,
      "status": "DRAFT",
      "signatureArtifactId": null,
      "signatureMethod": null,
      "signatureText": null,
      "signatureStyleId": null,
      "signaturePreviewUrl": null
    }
  ]
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid or expired signing session or invitation | 401/410 | UNAUTHENTICATED / CONFLICT | Recover by reopening the authorized invitation or request a new link. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |

[modules/signing/signing.routes.ts:9](../../../src/modules/signing/signing.routes.ts#L9) · [modules/signing/signing.controller.ts:18](../../../src/modules/signing/signing.controller.ts#L18) · [modules/signing/signing.schema.ts:213](../../../src/modules/signing/signing.schema.ts#L213) · [modules/signing/signing.resolvers.ts:15](../../../src/modules/signing/signing.resolvers.ts#L15) · [modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts)

<a id="rest-acceptelectronicconsent"></a>

### API-48 · POST /api/v1/signing/consent

**SOURCE_VERIFIED** · Signing credential. Record explicit consent against the server-provided policy before signing. [18. Signing](#18-signing)

Path parameters none. Query parameters none. 

Use an active, current revision session with the indicated role and permission.

```http
POST /api/v1/signing/consent
X-Signing-Credential: <signing_credential>
Content-Type: application/json
```

```json
{
  "confirmElectronicConsent": true
}
```

| Property | Data type | Required | Default | Validation and purpose |
| confirmElectronicConsent | Boolean! | Yes | — | Literal true. |

HTTP 200 with `success`, `message` and `data`. See [ConsentAcceptanceView](#model-consentacceptanceview) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Electronic consent accepted",
  "data": {
    "accepted": true,
    "policyVersion": "1",
    "acceptedAt": "2026-12-08T08:00:00.000Z",
    "idempotentReplay": false
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid or expired signing session or invitation | 401/410 | UNAUTHENTICATED / CONFLICT | Recover by reopening the authorized invitation or request a new link. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/signing/signing.routes.ts:10](../../../src/modules/signing/signing.routes.ts#L10) · [modules/signing/signing.controller.ts:22](../../../src/modules/signing/signing.controller.ts#L22) · [modules/signing/signing.schema.ts:220](../../../src/modules/signing/signing.schema.ts#L220) · [modules/signing/signing.resolvers.ts:29](../../../src/modules/signing/signing.resolvers.ts#L29) · [modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts)

<a id="rest-createsignature"></a>

### API-49 · POST /api/v1/signing/signatures

**SOURCE_VERIFIED** · Signing credential. Adopt field-appropriate typed or verified image evidence, then save its artifact ID as a draft value. [18. Signing](#18-signing)

Path parameters none. Query parameters none. A stable idempotency key is required.

Use an active, current revision session with the indicated role and permission.

```http
POST /api/v1/signing/signatures
X-Signing-Credential: <signing_credential>
Content-Type: application/json
Idempotency-Key: <key_for_this_action>
```

```json
{
  "fieldId": "ca15f911-d016-47da-8a30-000000000041",
  "method": "TYPED",
  "adoptedText": "Maya Chen",
  "styleId": "SCRIPT_2"
}
```

| Property | Data type | Required | Default | Validation and purpose |
| method | SignatureArtifactMethod! | Yes | — | TYPED, DRAWN or UPLOADED. |
| fieldId | ID | No | — | UUID scoped to the active document or authorized recipient as applicable. |
| adoptedText | String | No | — | Required for TYPED; trimmed 1–200. |
| styleId | String | No | — | Required for TYPED; trimmed 1–100. |
| assetId | ID | No | — | UUID for the authorized asset and required purpose. |

HTTP 201 with `success`, `message` and `data`. See [SignatureArtifactView](#model-signatureartifactview) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Signature adopted",
  "data": {
    "artifactId": "ca15f911-d016-47da-8a30-000000000013",
    "checksum": "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
    "method": "TYPED"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid or expired signing session or invitation | 401/410 | UNAUTHENTICATED / CONFLICT | Recover by reopening the authorized invitation or request a new link. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/signing/signing.routes.ts:11](../../../src/modules/signing/signing.routes.ts#L11) · [modules/signing/signing.controller.ts:29](../../../src/modules/signing/signing.controller.ts#L29) · [modules/signing/signing.schema.ts:223](../../../src/modules/signing/signing.schema.ts#L223) · [modules/signing/signing.resolvers.ts:38](../../../src/modules/signing/signing.resolvers.ts#L38) · [modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts)

<a id="rest-savesigningfields"></a>

### API-50 · PATCH /api/v1/signing/fields/batch

**SOURCE_VERIFIED** · Signing credential. Persist recipient draft values with a stable key. Reconcile returned values and counts. [18. Signing](#18-signing)

Path parameters none. Query parameters none. A stable idempotency key is required.

Use an active, current revision session with the indicated role and permission.

```http
PATCH /api/v1/signing/fields/batch
X-Signing-Credential: <signing_credential>
Content-Type: application/json
Idempotency-Key: <key_for_this_action>
```

```json
{
  "updates": [
    {
      "fieldId": "ca15f911-d016-47da-8a30-000000000041",
      "signatureArtifactId": "ca15f911-d016-47da-8a30-000000000071"
    }
  ]
}
```

| Property | Data type | Required | Default | Validation and purpose |
| updates | [SigningFieldUpdateInput!]! | Yes | — | 1–500 unique field IDs. Each supplies a value or artifact reference. |

HTTP 200 with `success`, `message` and `data`. See [SigningFieldSaveView](#model-signingfieldsaveview) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Signing fields saved",
  "data": [
    {
      "fieldId": "ca15f911-d016-47da-8a30-000000000007",
      "value": null,
      "status": "DRAFT"
    }
  ]
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid or expired signing session or invitation | 401/410 | UNAUTHENTICATED / CONFLICT | Recover by reopening the authorized invitation or request a new link. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/signing/signing.routes.ts:12](../../../src/modules/signing/signing.routes.ts#L12) · [modules/signing/signing.controller.ts:37](../../../src/modules/signing/signing.controller.ts#L37) · [modules/signing/signing.schema.ts:224](../../../src/modules/signing/signing.schema.ts#L224) · [modules/signing/signing.resolvers.ts:41](../../../src/modules/signing/signing.resolvers.ts#L41) · [modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts)

<a id="rest-validatesigningsubmission"></a>

### API-51 · POST /api/v1/signing/validate

**SOURCE_VERIFIED** · Signing credential. Validate required recipient values after flushing the recipient draft queue. [18. Signing](#18-signing)

Path parameters none. Query parameters none. 

Use an active, current revision session with the indicated role and permission.

```http
POST /api/v1/signing/validate
X-Signing-Credential: <signing_credential>
```

HTTP 200 with `success`, `message` and `data`. See [SigningValidationView](#model-signingvalidationview) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Signing submission validated",
  "data": {
    "valid": true,
    "requiredFieldCount": 1,
    "completedRequiredFieldCount": 1,
    "errors": []
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid or expired signing session or invitation | 401/410 | UNAUTHENTICATED / CONFLICT | Recover by reopening the authorized invitation or request a new link. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |

[modules/signing/signing.routes.ts:13](../../../src/modules/signing/signing.routes.ts#L13) · [modules/signing/signing.controller.ts:44](../../../src/modules/signing/signing.controller.ts#L44) · [modules/signing/signing.schema.ts:215](../../../src/modules/signing/signing.schema.ts#L215) · [modules/signing/signing.resolvers.ts:21](../../../src/modules/signing/signing.resolvers.ts#L21) · [modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts)

<a id="rest-submitsignature"></a>

### API-52 · POST /api/v1/signing/submit

**SOURCE_VERIFIED** · Signing credential. Commit signer evidence with explicit intent and transition to waiting or finalization. [18. Signing](#18-signing)

Path parameters none. Query parameters none. A stable idempotency key is required.

Use an active, current revision session with the indicated role and permission.

```http
POST /api/v1/signing/submit
X-Signing-Credential: <signing_credential>
Content-Type: application/json
Idempotency-Key: <key_for_this_action>
```

```json
{
  "revisionId": "ca15f911-d016-47da-8a30-000000000005",
  "confirmSigningIntent": true
}
```

| Property | Data type | Required | Default | Validation and purpose |
| revisionId | ID! | Yes | — | See the exact input definition and service scope. |
| confirmSigningIntent | Boolean! | Yes | — | Literal true. |

HTTP 200 with `success`, `message` and `data`. See [SigningSubmissionView](#model-signingsubmissionview) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Signature submitted",
  "data": {
    "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
    "revisionId": "ca15f911-d016-47da-8a30-000000000009",
    "status": "AWAITING_OTHER_RECIPIENTS",
    "completedAt": "2026-12-08T08:00:00.000Z",
    "completionAccessToken": "<completion-access-token>"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid or expired signing session or invitation | 401/410 | UNAUTHENTICATED / CONFLICT | Recover by reopening the authorized invitation or request a new link. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |
| Required values missing or consent not accepted | 400 or 403 | BAD_USER_INPUT | Open affected controls or the consent dialog. |

[modules/signing/signing.routes.ts:14](../../../src/modules/signing/signing.routes.ts#L14) · [modules/signing/signing.controller.ts:48](../../../src/modules/signing/signing.controller.ts#L48) · [modules/signing/signing.schema.ts:225](../../../src/modules/signing/signing.schema.ts#L225) · [modules/signing/signing.resolvers.ts:44](../../../src/modules/signing/signing.resolvers.ts#L44) · [modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts)

<a id="rest-approveenvelope"></a>

### API-53 · POST /api/v1/signing/approve

**SOURCE_VERIFIED** · Signing credential. Commit approver completion using explicit approval and a stable key. [18. Signing](#18-signing)

Path parameters none. Query parameters none. A stable idempotency key is required.

Use an active, current revision session with the indicated role and permission.

```http
POST /api/v1/signing/approve
X-Signing-Credential: <signing_credential>
Content-Type: application/json
Idempotency-Key: <key_for_this_action>
```

```json
{
  "revisionId": "ca15f911-d016-47da-8a30-000000000005",
  "confirmApproval": true
}
```

| Property | Data type | Required | Default | Validation and purpose |
| revisionId | ID! | Yes | — | See the exact input definition and service scope. |
| confirmApproval | Boolean! | Yes | — | Literal true. |

HTTP 200 with `success`, `message` and `data`. See [ApprovalView](#model-approvalview) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Envelope approved",
  "data": {
    "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
    "revisionId": "ca15f911-d016-47da-8a30-000000000009",
    "approvedAt": "2026-12-08T08:00:00.000Z",
    "status": "FINALIZATION_READY",
    "completionAccessToken": "<completion-access-token>",
    "completedAt": "2026-12-08T08:00:00.000Z"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid or expired signing session or invitation | 401/410 | UNAUTHENTICATED / CONFLICT | Recover by reopening the authorized invitation or request a new link. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |
| Required values missing or consent not accepted | 400 or 403 | BAD_USER_INPUT | Open affected controls or the consent dialog. |

[modules/signing/signing.routes.ts:15](../../../src/modules/signing/signing.routes.ts#L15) · [modules/signing/signing.controller.ts:60](../../../src/modules/signing/signing.controller.ts#L60) · [modules/signing/signing.schema.ts:226](../../../src/modules/signing/signing.schema.ts#L226) · [modules/signing/signing.resolvers.ts:47](../../../src/modules/signing/signing.resolvers.ts#L47) · [modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts)

<a id="rest-declineenvelope"></a>

### API-54 · POST /api/v1/signing/decline

**SOURCE_VERIFIED** · Signing credential. Show confirmation, decline the issued revision and close the editing UI. [18. Signing](#18-signing)

Path parameters none. Query parameters none. A stable idempotency key is required.

Use an active, current revision session with the indicated role and permission.

```http
POST /api/v1/signing/decline
X-Signing-Credential: <signing_credential>
Content-Type: application/json
Idempotency-Key: <key_for_this_action>
```

```json
{
  "revisionId": "ca15f911-d016-47da-8a30-000000000005",
  "confirmDecline": true,
  "reason": "Terms require correction"
}
```

| Property | Data type | Required | Default | Validation and purpose |
| revisionId | ID! | Yes | — | See the exact input definition and service scope. |
| confirmDecline | Boolean! | Yes | — | Literal true. |
| reason | String | No | — | Trimmed 1–500 characters when supplied. |

HTTP 200 with `success`, `message` and `data`. See [JSON](#model-json) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Envelope declined",
  "data": {
    "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
    "revisionId": "ca15f911-d016-47da-8a30-000000000009",
    "declinedAt": "2026-12-08T08:00:00.000Z"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid or expired signing session or invitation | 401/410 | UNAUTHENTICATED / CONFLICT | Recover by reopening the authorized invitation or request a new link. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/signing/signing.routes.ts:16](../../../src/modules/signing/signing.routes.ts#L16) · [modules/signing/signing.controller.ts:72](../../../src/modules/signing/signing.controller.ts#L72) · [modules/signing/signing.schema.ts:227](../../../src/modules/signing/signing.schema.ts#L227) · [modules/signing/signing.resolvers.ts:50](../../../src/modules/signing/signing.resolvers.ts#L50) · [modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts)

<a id="rest-endsigningsession"></a>

### API-55 · POST /api/v1/signing/session/end

**SOURCE_VERIFIED** · Signing credential. Stop the session and clear the local signing credential. [18. Signing](#18-signing)

Path parameters none. Query parameters none. 

Use an active, current revision session with the indicated role and permission.

```http
POST /api/v1/signing/session/end
X-Signing-Credential: <signing_credential>
```

HTTP 200 with `success`, `message` and `data`. See [JSON](#model-json) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Signing session ended",
  "data": {
    "ended": true
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid or expired signing session or invitation | 401/410 | UNAUTHENTICATED / CONFLICT | Recover by reopening the authorized invitation or request a new link. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/signing/signing.routes.ts:17](../../../src/modules/signing/signing.routes.ts#L17) · [modules/signing/signing.controller.ts:85](../../../src/modules/signing/signing.controller.ts#L85) · [modules/signing/signing.schema.ts:228](../../../src/modules/signing/signing.schema.ts#L228) · [modules/signing/signing.resolvers.ts:53](../../../src/modules/signing/signing.resolvers.ts#L53) · [modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts)

<a id="rest-finalizationstatus"></a>

### API-59 · GET /api/v1/envelopes/:id/revisions/:revisionId/finalization

**SOURCE_VERIFIED** · Owner bearer. Load and poll revision finalization while pending or processing. [19. Finalization](#19-finalization)

Path parameters `id`, `revisionId` (UUIDs). Query parameters none. 

An owned issued revision. Job and artifact flags can be pending, unavailable or failed.

```http
GET /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/revisions/ca15f911-d016-47da-8a30-000000000005/finalization
Authorization: Bearer <creator_access_token>
```

HTTP 200 with `success`, `message` and `data`. See [FinalizationStatusView](#model-finalizationstatusview) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Finalization status retrieved",
  "data": {
    "revisionId": "ca15f911-d016-47da-8a30-000000000009",
    "signingStatus": "COMPLETED",
    "finalizationStatus": "COMPLETED",
    "requiredRecipientCount": 2,
    "completedRecipientCount": 2,
    "signedDocumentAvailable": true,
    "auditCertificateAvailable": true,
    "progressPercent": 100,
    "processingStage": "PUBLISHED",
    "processingMessage": "Your completed documents are ready.",
    "attemptCount": 1,
    "startedAt": "2026-12-08T08:00:00.000Z",
    "updatedAt": "2026-12-08T08:00:00.000Z",
    "canRetry": false,
    "errorCode": null
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/envelopes/envelope.routes.ts:15](../../../src/modules/envelopes/envelope.routes.ts#L15) · [modules/finalization/finalization.controller.ts:20](../../../src/modules/finalization/finalization.controller.ts#L20) · [modules/finalization/finalization.schema.ts:19](../../../src/modules/finalization/finalization.schema.ts#L19) · [modules/finalization/finalization.resolvers.ts:17](../../../src/modules/finalization/finalization.resolvers.ts#L17) · [modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/finalization/completion-link.test.ts](../../../src/modules/finalization/completion-link.test.ts) · [modules/finalization/finalization.service.test.ts](../../../src/modules/finalization/finalization.service.test.ts) · [modules/finalization/pdf-job-policy.test.ts](../../../src/modules/finalization/pdf-job-policy.test.ts)

<a id="rest-envelopeartifacts"></a>

### API-60 · GET /api/v1/envelopes/:id/revisions/:revisionId/artifacts

**SOURCE_VERIFIED** · Owner bearer. Load the authoritative published artifact metadata for the requested revision. [19. Finalization](#19-finalization)

Path parameters `id`, `revisionId` (UUIDs). Query parameters none. 

An owned issued revision. Only currently available publication records are returned.

```http
GET /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/revisions/ca15f911-d016-47da-8a30-000000000005/artifacts
Authorization: Bearer <creator_access_token>
```

HTTP 200 with `success`, `message` and `data`. See [FinalizationArtifactView](#model-finalizationartifactview) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Finalization artifacts retrieved",
  "data": [
    {
      "artifactType": "SIGNED_PDF",
      "filename": "Internship Agreement-signed.pdf",
      "mimeType": "application/pdf",
      "sizeBytes": "40625",
      "pageCount": 1,
      "checksumSha256": "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
      "renderingVersion": 1,
      "publishedAt": "2026-12-08T08:00:00.000Z"
    }
  ]
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/envelopes/envelope.routes.ts:16](../../../src/modules/envelopes/envelope.routes.ts#L16) · [modules/finalization/finalization.controller.ts:29](../../../src/modules/finalization/finalization.controller.ts#L29) · [modules/finalization/finalization.schema.ts:90](../../../src/modules/finalization/finalization.schema.ts#L90) · [modules/finalization/finalization.resolvers.ts:21](../../../src/modules/finalization/finalization.resolvers.ts#L21) · [modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/finalization/completion-link.test.ts](../../../src/modules/finalization/completion-link.test.ts) · [modules/finalization/finalization.service.test.ts](../../../src/modules/finalization/finalization.service.test.ts) · [modules/finalization/pdf-job-policy.test.ts](../../../src/modules/finalization/pdf-job-policy.test.ts)

<a id="rest-signeddocumentdownloadurl"></a>

### API-61 · GET /api/v1/envelopes/:id/revisions/:revisionId/signed-document

**SOURCE_VERIFIED** · Owner bearer. Request a fresh signed PDF link once publication is available. [19. Finalization](#19-finalization)

Path parameters `id`, `revisionId` (UUIDs). Query parameters attachment=true requests attachment disposition. Omission is inline. 

Owned issued revision and published SIGNED_PDF.

```http
GET /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/revisions/ca15f911-d016-47da-8a30-000000000005/signed-document?attachment=true
Authorization: Bearer <creator_access_token>
```

HTTP 200 with `success`, `message` and `data`. See [ArtifactDownloadView](#model-artifactdownloadview) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Signed document download URL created",
  "data": {
    "url": "https://storage.example.test/signed-download-placeholder",
    "filename": "Internship Agreement-signed.pdf",
    "mimeType": "application/pdf",
    "expiresAt": "2026-12-08T08:00:00.000Z"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/envelopes/envelope.routes.ts:17](../../../src/modules/envelopes/envelope.routes.ts#L17) · [modules/finalization/finalization.controller.ts:38](../../../src/modules/finalization/finalization.controller.ts#L38) · [modules/finalization/finalization.schema.ts:91](../../../src/modules/finalization/finalization.schema.ts#L91) · [modules/finalization/finalization.resolvers.ts:25](../../../src/modules/finalization/finalization.resolvers.ts#L25) · [modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/finalization/completion-link.test.ts](../../../src/modules/finalization/completion-link.test.ts) · [modules/finalization/finalization.service.test.ts](../../../src/modules/finalization/finalization.service.test.ts) · [modules/finalization/pdf-job-policy.test.ts](../../../src/modules/finalization/pdf-job-policy.test.ts)

<a id="rest-auditcertificatedownloadurl"></a>

### API-62 · GET /api/v1/envelopes/:id/revisions/:revisionId/audit-certificate

**SOURCE_VERIFIED** · Owner bearer. Request a fresh certificate link once publication is available. [19. Finalization](#19-finalization)

Path parameters `id`, `revisionId` (UUIDs). Query parameters attachment=true requests attachment disposition. Omission is inline. 

Owned issued revision and published AUDIT_CERTIFICATE.

```http
GET /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/revisions/ca15f911-d016-47da-8a30-000000000005/audit-certificate?attachment=true
Authorization: Bearer <creator_access_token>
```

HTTP 200 with `success`, `message` and `data`. See [ArtifactDownloadView](#model-artifactdownloadview) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Audit certificate download URL created",
  "data": {
    "url": "https://storage.example.test/signed-download-placeholder",
    "filename": "Internship Agreement-signed.pdf",
    "mimeType": "application/pdf",
    "expiresAt": "2026-12-08T08:00:00.000Z"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/envelopes/envelope.routes.ts:18](../../../src/modules/envelopes/envelope.routes.ts#L18) · [modules/finalization/finalization.controller.ts:49](../../../src/modules/finalization/finalization.controller.ts#L49) · [modules/finalization/finalization.schema.ts:92](../../../src/modules/finalization/finalization.schema.ts#L92) · [modules/finalization/finalization.resolvers.ts:35](../../../src/modules/finalization/finalization.resolvers.ts#L35) · [modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/finalization/completion-link.test.ts](../../../src/modules/finalization/completion-link.test.ts) · [modules/finalization/finalization.service.test.ts](../../../src/modules/finalization/finalization.service.test.ts) · [modules/finalization/pdf-job-policy.test.ts](../../../src/modules/finalization/pdf-job-policy.test.ts)

<a id="rest-retryfinalization"></a>

### API-63 · POST /api/v1/envelopes/:id/revisions/:revisionId/finalization/retry

**SOURCE_VERIFIED** · Owner bearer. Retry as owner only when the status response shows recovery is supported. [19. Finalization](#19-finalization)

Path parameters `id`, `revisionId` (UUIDs). Query parameters none. A stable idempotency key is required.

Owned issued revision, every required recipient complete and no active processing or existing valid publication.

```http
POST /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/revisions/ca15f911-d016-47da-8a30-000000000005/finalization/retry
Authorization: Bearer <creator_access_token>
Idempotency-Key: <key_for_this_action>
```

HTTP 200 with `success`, `message` and `data`. See [RetryFinalizationView](#model-retryfinalizationview) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Finalization retry scheduled",
  "data": {
    "revisionId": "ca15f911-d016-47da-8a30-000000000009",
    "status": "PENDING"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/envelopes/envelope.routes.ts:19](../../../src/modules/envelopes/envelope.routes.ts#L19) · [modules/finalization/finalization.controller.ts:60](../../../src/modules/finalization/finalization.controller.ts#L60) · [modules/finalization/finalization.schema.ts:99](../../../src/modules/finalization/finalization.schema.ts#L99) · [modules/finalization/finalization.resolvers.ts:69](../../../src/modules/finalization/finalization.resolvers.ts#L69) · [modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/finalization/completion-link.test.ts](../../../src/modules/finalization/completion-link.test.ts) · [modules/finalization/finalization.service.test.ts](../../../src/modules/finalization/finalization.service.test.ts) · [modules/finalization/pdf-job-policy.test.ts](../../../src/modules/finalization/pdf-job-policy.test.ts)

<a id="rest-saveenvelopeastemplate"></a>

### API-67 · POST /api/v1/envelopes/:id/save-as-template

**SOURCE_VERIFIED** · Owner bearer. Create reusable working configuration from an owned envelope. [21. Templates and contacts](#21-templates-and-contacts)

Path parameters `id` (UUIDs). Query parameters none. A stable idempotency key is required.

```http
POST /api/v1/envelopes/ca15f911-d016-47da-8a30-000000000001/save-as-template
Authorization: Bearer <creator_access_token>
Content-Type: application/json
Idempotency-Key: <key_for_this_action>
```

```json
{
  "name": "Internship template"
}
```

| Property | Data type | Required | Default | Validation and purpose |
| name | String! | Yes | — | Trimmed nonempty; max 255 for documents/templates and 200 for recipients. |
| description | String | No | — | Trimmed nullable string, max 10,000. |

HTTP 201 with `success`, `message` and `data`. See [Template](#model-template) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Envelope saved as template",
  "data": {
    "id": "ca15f911-d016-47da-8a30-000000000014",
    "name": "Internship template",
    "description": null,
    "subject": "Please sign the internship agreement",
    "message": null,
    "signingMode": "SEQUENTIAL",
    "status": "DRAFT",
    "configurationVersion": 1,
    "structuralVersion": 1,
    "createdAt": "2026-12-08T08:00:00.000Z",
    "updatedAt": "2026-12-08T08:00:00.000Z"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/envelopes/envelope.routes.ts:20](../../../src/modules/envelopes/envelope.routes.ts#L20) · [modules/envelopes/envelope-template.controller.ts:9](../../../src/modules/envelopes/envelope-template.controller.ts#L9) · [modules/templates/template.schema.ts:192](../../../src/modules/templates/template.schema.ts#L192) · [modules/templates/template.resolvers.ts:96](../../../src/modules/templates/template.resolvers.ts#L96) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="rest-mytemplates"></a>

### API-68 · GET /api/v1/templates

**SOURCE_VERIFIED** · Owner bearer. Search and page owner templates. Present valid active templates for instantiation. [21. Templates and contacts](#21-templates-and-contacts)

Path parameters none. Query parameters first (1–100, default 20), after, status, search, sort (NEWEST or OLDEST). 

```http
GET /api/v1/templates?first=20&status=ACTIVE&sort=NEWEST
Authorization: Bearer <creator_access_token>
```

HTTP 200 with `success`, `message` and `data`. See [TemplatePage](#model-templatepage) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Templates retrieved",
  "data": {
    "items": [
      {
        "id": "ca15f911-d016-47da-8a30-000000000014",
        "name": "Internship template",
        "description": null,
        "subject": "Please sign the internship agreement",
        "message": null,
        "signingMode": "SEQUENTIAL",
        "status": "DRAFT",
        "configurationVersion": 1,
        "structuralVersion": 1,
        "createdAt": "2026-12-08T08:00:00.000Z",
        "updatedAt": "2026-12-08T08:00:00.000Z",
        "recipientCount": 2
      }
    ],
    "pageInfo": {
      "hasNextPage": false,
      "endCursor": null
    }
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/templates/template.routes.ts:12](../../../src/modules/templates/template.routes.ts#L12) · [modules/templates/template.controller.ts:9](../../../src/modules/templates/template.controller.ts#L9) · [modules/templates/template.schema.ts:175](../../../src/modules/templates/template.schema.ts#L175) · [modules/templates/template.resolvers.ts:24](../../../src/modules/templates/template.resolvers.ts#L24) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="rest-createtemplate"></a>

### API-69 · POST /api/v1/templates

**SOURCE_VERIFIED** · Owner bearer. Create reusable working configuration with a new key. [21. Templates and contacts](#21-templates-and-contacts)

Path parameters none. Query parameters none. A stable idempotency key is required.

```http
POST /api/v1/templates
Authorization: Bearer <creator_access_token>
Content-Type: application/json
Idempotency-Key: <key_for_this_action>
```

```json
{
  "name": "Internship template",
  "subject": "Please sign the internship agreement"
}
```

| Property | Data type | Required | Default | Validation and purpose |
| name | String! | Yes | — | Trimmed nonempty; max 255 for documents/templates and 200 for recipients. |
| description | String | No | — | Trimmed nullable string, max 10,000. |
| subject | String! | Yes | — | Trimmed 1–255. |
| message | String | No | — | Trimmed nullable string, max 10,000. |
| signingMode | EnvelopeSigningMode | No | "SEQUENTIAL" | SEQUENTIAL or PARALLEL; default SEQUENTIAL for creation. Structural update requires current configuration version. |

HTTP 201 with `success`, `message` and `data`. See [Template](#model-template) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Template created",
  "data": {
    "id": "ca15f911-d016-47da-8a30-000000000014",
    "name": "Internship template",
    "description": null,
    "subject": "Please sign the internship agreement",
    "message": null,
    "signingMode": "SEQUENTIAL",
    "status": "DRAFT",
    "configurationVersion": 1,
    "structuralVersion": 1,
    "createdAt": "2026-12-08T08:00:00.000Z",
    "updatedAt": "2026-12-08T08:00:00.000Z"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/templates/template.routes.ts:13](../../../src/modules/templates/template.routes.ts#L13) · [modules/templates/template.controller.ts:25](../../../src/modules/templates/template.controller.ts#L25) · [modules/templates/template.schema.ts:186](../../../src/modules/templates/template.schema.ts#L186) · [modules/templates/template.resolvers.ts:46](../../../src/modules/templates/template.resolvers.ts#L46) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="rest-templatepreparation"></a>

### API-70 · GET /api/v1/templates/:id/preparation

**SOURCE_VERIFIED** · Owner bearer. Load template metadata, source, placeholders and working fields as one configuration. [21. Templates and contacts](#21-templates-and-contacts)

Path parameters `id` (UUIDs). Query parameters none. 

```http
GET /api/v1/templates/ca15f911-d016-47da-8a30-000000000020/preparation
Authorization: Bearer <creator_access_token>
```

HTTP 200 with `success`, `message` and `data`. See [TemplatePreparation](#model-templatepreparation) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Template preparation retrieved",
  "data": {
    "template": {
      "id": "ca15f911-d016-47da-8a30-000000000020",
      "name": "Internship Agreement",
      "description": null,
      "subject": "Please review the internship agreement",
      "message": null,
      "signingMode": "SEQUENTIAL",
      "status": "ACTIVE",
      "configurationVersion": 3,
      "structuralVersion": 3,
      "createdAt": "2026-12-11T09:00:00.000Z",
      "updatedAt": "2026-12-11T09:00:00.000Z"
    },
    "document": {
      "id": "ca15f911-d016-47da-8a30-000000000024",
      "sourceAssetId": "ca15f911-d016-47da-8a30-000000000003",
      "name": "Internship Agreement.pdf",
      "pageCount": 2
    },
    "recipients": [
      {
        "id": "ca15f911-d016-47da-8a30-000000000022",
        "roleName": "Intern",
        "role": "SIGNER",
        "signingOrder": 1,
        "colorIndex": 0,
        "defaultName": null,
        "defaultEmail": null,
        "createdAt": "2026-12-11T09:00:00.000Z",
        "updatedAt": "2026-12-11T09:00:00.000Z"
      }
    ],
    "fields": []
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/templates/template.routes.ts:14](../../../src/modules/templates/template.routes.ts#L14) · [modules/templates/template.schema.ts:174](../../../src/modules/templates/template.schema.ts#L174) · [modules/templates/template.resolvers.ts:22](../../../src/modules/templates/template.resolvers.ts#L22) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="rest-attachtemplatedocument"></a>

### API-71 · PUT /api/v1/templates/:id/document

**SOURCE_VERIFIED** · Owner bearer. Attach a verified source to an editable template. Clear previous template fields before replacing its source. [21. Templates and contacts](#21-templates-and-contacts)

Path parameters `id` (UUIDs). Query parameters none. 

```http
PUT /api/v1/templates/ca15f911-d016-47da-8a30-000000000020/document
Authorization: Bearer <creator_access_token>
Content-Type: application/json
```

```json
{
  "sourceAssetId": "ca15f911-d016-47da-8a30-000000000003"
}
```

| Field | Type | Required | Nullable | Default | Validation |
| --- | --- | --- | --- | --- | --- |
| sourceAssetId | UUID | Yes | No | — | Owned verified SOURCE_PDF |

HTTP 200 with `success`, `message` and `data`. See [TemplateDocument](#model-templatedocument) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Template document attached",
  "data": {
    "id": "ca15f911-d016-47da-8a30-000000000024",
    "sourceAssetId": "ca15f911-d016-47da-8a30-000000000003",
    "name": "Internship Agreement.pdf",
    "pageCount": 2
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/templates/template.routes.ts:18](../../../src/modules/templates/template.routes.ts#L18) · [modules/templates/template.schema.ts:180](../../../src/modules/templates/template.schema.ts#L180) · [modules/templates/template.resolvers.ts:34](../../../src/modules/templates/template.resolvers.ts#L34) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="rest-addtemplaterecipient"></a>

### API-72 · POST /api/v1/templates/:id/recipients

**SOURCE_VERIFIED** · Owner bearer. Create a named placeholder, then refresh preparation. [21. Templates and contacts](#21-templates-and-contacts)

Path parameters `id` (UUIDs). Query parameters none. 

```http
POST /api/v1/templates/ca15f911-d016-47da-8a30-000000000020/recipients
Authorization: Bearer <creator_access_token>
Content-Type: application/json
```

```json
{
  "roleName": "Intern",
  "role": "SIGNER",
  "signingOrder": 1,
  "colorIndex": 0
}
```

| Field | Type in example | Required / nullable | Validation and defaults |
| --- | --- | --- | --- |
| `roleName` | string | See input contract | See [21. Templates and contacts](#21-templates-and-contacts) and the exact paired GraphQL input table. |,| `role` | string | See input contract | See [21. Templates and contacts](#21-templates-and-contacts) and the exact paired GraphQL input table. |,| `signingOrder` | number | See input contract | See [21. Templates and contacts](#21-templates-and-contacts) and the exact paired GraphQL input table. |,| `colorIndex` | number | See input contract | See [21. Templates and contacts](#21-templates-and-contacts) and the exact paired GraphQL input table. |

HTTP 201 with `success`, `message` and `data`. See [TemplateRecipient](#model-templaterecipient) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Placeholder created",
  "data": {
    "id": "ca15f911-d016-47da-8a30-000000000022",
    "roleName": "Intern",
    "role": "SIGNER",
    "signingOrder": 1,
    "colorIndex": 0,
    "defaultName": null,
    "defaultEmail": null,
    "createdAt": "2026-12-11T09:00:00.000Z",
    "updatedAt": "2026-12-11T09:00:00.000Z",
    "templateId": "ca15f911-d016-47da-8a30-000000000020",
    "deletedAt": null
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/templates/template.routes.ts:22](../../../src/modules/templates/template.routes.ts#L22) · [modules/templates/template.schema.ts:181](../../../src/modules/templates/template.schema.ts#L181) · [modules/templates/template.resolvers.ts:36](../../../src/modules/templates/template.resolvers.ts#L36) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="rest-reordertemplaterecipients"></a>

### API-73 · PUT /api/v1/templates/:id/recipients/order

**SOURCE_VERIFIED** · Owner bearer. Persist all required placeholder IDs in order. [21. Templates and contacts](#21-templates-and-contacts)

Path parameters `id` (UUIDs). Query parameters none. 

```http
PUT /api/v1/templates/ca15f911-d016-47da-8a30-000000000020/recipients/order
Authorization: Bearer <creator_access_token>
Content-Type: application/json
```

```json
{
  "recipientIds": [
    "ca15f911-d016-47da-8a30-000000000022"
  ]
}
```

| Field | Type | Required | Nullable | Default | Validation |
| --- | --- | --- | --- | --- | --- |
| recipientIds | UUID[] | Yes | No | — | Every required placeholder once |

HTTP 200 with `success`, `message` and `data`. See [TemplateRecipient](#model-templaterecipient) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Placeholder order saved",
  "data": [
    {
      "id": "ca15f911-d016-47da-8a30-000000000022",
      "roleName": "Intern",
      "role": "SIGNER",
      "signingOrder": 1,
      "colorIndex": 0,
      "defaultName": null,
      "defaultEmail": null,
      "createdAt": "2026-12-11T09:00:00.000Z",
      "updatedAt": "2026-12-11T09:00:00.000Z",
      "templateId": "ca15f911-d016-47da-8a30-000000000020",
      "deletedAt": null
    }
  ]
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/templates/template.routes.ts:26](../../../src/modules/templates/template.routes.ts#L26) · [modules/templates/template.schema.ts:184](../../../src/modules/templates/template.schema.ts#L184) · [modules/templates/template.resolvers.ts:42](../../../src/modules/templates/template.resolvers.ts#L42) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="rest-updatetemplaterecipient"></a>

### API-74 · PATCH /api/v1/templates/:id/recipients/:recipientId

**SOURCE_VERIFIED** · Owner bearer. Patch a placeholder and refresh preparation. [21. Templates and contacts](#21-templates-and-contacts)

Path parameters `id`, `recipientId` (UUIDs). Query parameters none. 

```http
PATCH /api/v1/templates/ca15f911-d016-47da-8a30-000000000020/recipients/ca15f911-d016-47da-8a30-000000000022
Authorization: Bearer <creator_access_token>
Content-Type: application/json
```

```json
{
  "roleName": "Intern",
  "defaultName": "Amina Noor"
}
```

| Field | Type in example | Required / nullable | Validation and defaults |
| --- | --- | --- | --- |
| `roleName` | string | See input contract | See [21. Templates and contacts](#21-templates-and-contacts) and the exact paired GraphQL input table. |,| `defaultName` | string | See input contract | See [21. Templates and contacts](#21-templates-and-contacts) and the exact paired GraphQL input table. |

HTTP 200 with `success`, `message` and `data`. See [TemplateRecipient](#model-templaterecipient) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Placeholder updated",
  "data": {
    "id": "ca15f911-d016-47da-8a30-000000000022",
    "roleName": "Intern",
    "role": "SIGNER",
    "signingOrder": 1,
    "colorIndex": 0,
    "defaultName": "Amina Noor",
    "defaultEmail": null,
    "createdAt": "2026-12-11T09:00:00.000Z",
    "updatedAt": "2026-12-11T09:00:00.000Z",
    "templateId": "ca15f911-d016-47da-8a30-000000000020",
    "deletedAt": null
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/templates/template.routes.ts:30](../../../src/modules/templates/template.routes.ts#L30) · [modules/templates/template.schema.ts:182](../../../src/modules/templates/template.schema.ts#L182) · [modules/templates/template.resolvers.ts:38](../../../src/modules/templates/template.resolvers.ts#L38) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="rest-removetemplaterecipient"></a>

### API-75 · DELETE /api/v1/templates/:id/recipients/:recipientId

**SOURCE_VERIFIED** · Owner bearer. Confirm reassignment or clearing of template fields before removing the placeholder. [21. Templates and contacts](#21-templates-and-contacts)

Path parameters `id`, `recipientId` (UUIDs). Query parameters none. 

```http
DELETE /api/v1/templates/ca15f911-d016-47da-8a30-000000000020/recipients/ca15f911-d016-47da-8a30-000000000022
Authorization: Bearer <creator_access_token>
Content-Type: application/json
```

```json
{
  "clearAssignedFields": true
}
```

| Field | Type in example | Required / nullable | Validation and defaults |
| --- | --- | --- | --- |
| `clearAssignedFields` | boolean | See input contract | Explicit confirmation for removal/reassignment that clears working field assignments. |

HTTP 204. The response has no body. 

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/templates/template.routes.ts:34](../../../src/modules/templates/template.routes.ts#L34) · [modules/templates/template.schema.ts:183](../../../src/modules/templates/template.schema.ts#L183) · [modules/templates/template.resolvers.ts:40](../../../src/modules/templates/template.resolvers.ts#L40) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="rest-savetemplatefields"></a>

### API-76 · POST /api/v1/templates/:id/fields/batch

**SOURCE_VERIFIED** · Owner bearer. Persist template geometry atomically using its structural version and a stable action key. [21. Templates and contacts](#21-templates-and-contacts)

Path parameters `id` (UUIDs). Query parameters none. A stable idempotency key is required.

```http
POST /api/v1/templates/ca15f911-d016-47da-8a30-000000000020/fields/batch
Authorization: Bearer <creator_access_token>
Content-Type: application/json
Idempotency-Key: <key_for_this_action>
```

```json
{
  "expectedStructuralVersion": 2,
  "operations": [
    {
      "operation": "CREATE",
      "clientId": "ca15f911-d016-47da-8a30-000000000090",
      "field": {
        "recipientId": "ca15f911-d016-47da-8a30-000000000022",
        "type": "SIGNATURE",
        "label": "Intern signature",
        "pageNumber": 1,
        "x": 0.12,
        "y": 0.67,
        "width": 0.25,
        "height": 0.06,
        "required": true,
        "readOnly": false,
        "valueSource": "MANUAL"
      }
    }
  ]
}
```

| Field | Type in example | Required / nullable | Validation and defaults |
| --- | --- | --- | --- |
| `expectedStructuralVersion` | number | See input contract | Current structural version from envelope, template or the previous batch. |,| `operations` | array | See input contract | See [21. Templates and contacts](#21-templates-and-contacts) and the exact paired GraphQL input table. |

HTTP 200 with `success`, `message` and `data`. See [TemplateFieldBatchResult](#model-templatefieldbatchresult) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Template fields saved",
  "data": {
    "configurationVersion": 4,
    "structuralVersion": 3,
    "fields": [
      {
        "recipientId": "ca15f911-d016-47da-8a30-000000000011",
        "type": "SIGNATURE",
        "label": "Intern signature",
        "pageNumber": 1,
        "x": 0.12,
        "y": 0.67,
        "width": 0.25,
        "height": 0.06,
        "required": true,
        "readOnly": false,
        "valueSource": "MANUAL",
        "id": "ca15f911-d016-47da-8a30-000000000023",
        "templateId": "ca15f911-d016-47da-8a30-000000000020",
        "templateDocumentId": "ca15f911-d016-47da-8a30-000000000024",
        "configuration": null,
        "placeholder": null,
        "radioGroupId": null,
        "createdAt": "2026-12-11T09:00:00.000Z",
        "updatedAt": "2026-12-11T09:00:00.000Z"
      }
    ]
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/templates/template.routes.ts:38](../../../src/modules/templates/template.routes.ts#L38) · [modules/templates/template.schema.ts:185](../../../src/modules/templates/template.schema.ts#L185) · [modules/templates/template.resolvers.ts:44](../../../src/modules/templates/template.resolvers.ts#L44) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="rest-template"></a>

### API-77 · GET /api/v1/templates/:id

**SOURCE_VERIFIED** · Owner bearer. Load one template metadata record as owner. [21. Templates and contacts](#21-templates-and-contacts)

Path parameters `id` (UUIDs). Query parameters none. 

```http
GET /api/v1/templates/ca15f911-d016-47da-8a30-000000000020
Authorization: Bearer <creator_access_token>
```

HTTP 200 with `success`, `message` and `data`. See [Template](#model-template) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Template retrieved",
  "data": {
    "id": "ca15f911-d016-47da-8a30-000000000014",
    "name": "Internship template",
    "description": null,
    "subject": "Please sign the internship agreement",
    "message": null,
    "signingMode": "SEQUENTIAL",
    "status": "DRAFT",
    "configurationVersion": 1,
    "structuralVersion": 1,
    "createdAt": "2026-12-08T08:00:00.000Z",
    "updatedAt": "2026-12-08T08:00:00.000Z"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/templates/template.routes.ts:42](../../../src/modules/templates/template.routes.ts#L42) · [modules/templates/template.controller.ts:20](../../../src/modules/templates/template.controller.ts#L20) · [modules/templates/template.schema.ts:138](../../../src/modules/templates/template.schema.ts#L138) · [modules/templates/template.resolvers.ts:28](../../../src/modules/templates/template.resolvers.ts#L28) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="rest-updatetemplate"></a>

### API-78 · PATCH /api/v1/templates/:id

**SOURCE_VERIFIED** · Owner bearer. Patch a template and refresh validation or list as needed. [21. Templates and contacts](#21-templates-and-contacts)

Path parameters `id` (UUIDs). Query parameters none. 

```http
PATCH /api/v1/templates/ca15f911-d016-47da-8a30-000000000020
Authorization: Bearer <creator_access_token>
Content-Type: application/json
```

```json
{
  "description": "Internship program"
}
```

| Property | Data type | Required | Default | Validation and purpose |
| name | String | No | — | Trimmed nonempty; max 255 for documents/templates and 200 for recipients. |
| description | String | No | — | Trimmed nullable string, max 10,000. |
| subject | String | No | — | Trimmed 1–255. |
| message | String | No | — | Trimmed nullable string, max 10,000. |
| signingMode | EnvelopeSigningMode | No | — | SEQUENTIAL or PARALLEL; default SEQUENTIAL for creation. Structural update requires current configuration version. |
| status | TemplateStatus | No | — | Declared lifecycle enum. |
| expectedConfigurationVersion | Int | No | — | Positive integer matching the latest configuration version. |

HTTP 200 with `success`, `message` and `data`. See [Template](#model-template) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Template updated",
  "data": {
    "id": "ca15f911-d016-47da-8a30-000000000014",
    "name": "Internship template",
    "description": null,
    "subject": "Please sign the internship agreement",
    "message": null,
    "signingMode": "SEQUENTIAL",
    "status": "DRAFT",
    "configurationVersion": 1,
    "structuralVersion": 1,
    "createdAt": "2026-12-08T08:00:00.000Z",
    "updatedAt": "2026-12-08T08:00:00.000Z"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/templates/template.routes.ts:43](../../../src/modules/templates/template.routes.ts#L43) · [modules/templates/template.controller.ts:35](../../../src/modules/templates/template.controller.ts#L35) · [modules/templates/template.schema.ts:187](../../../src/modules/templates/template.schema.ts#L187) · [modules/templates/template.resolvers.ts:55](../../../src/modules/templates/template.resolvers.ts#L55) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="rest-deletetemplate"></a>

### API-79 · DELETE /api/v1/templates/:id

**SOURCE_VERIFIED** · Owner bearer. Confirm template removal. Existing instantiated envelopes remain independent. [21. Templates and contacts](#21-templates-and-contacts)

Path parameters `id` (UUIDs). Query parameters none. 

```http
DELETE /api/v1/templates/ca15f911-d016-47da-8a30-000000000020
Authorization: Bearer <creator_access_token>
```

HTTP 204. The response has no body. 

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/templates/template.routes.ts:44](../../../src/modules/templates/template.routes.ts#L44) · [modules/templates/template.controller.ts:45](../../../src/modules/templates/template.controller.ts#L45) · [modules/templates/template.schema.ts:188](../../../src/modules/templates/template.schema.ts#L188) · [modules/templates/template.resolvers.ts:64](../../../src/modules/templates/template.resolvers.ts#L64) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="rest-duplicatetemplate"></a>

### API-80 · POST /api/v1/templates/:id/duplicate

**SOURCE_VERIFIED** · Owner bearer. Create a new reusable template from an existing one. [21. Templates and contacts](#21-templates-and-contacts)

Path parameters `id` (UUIDs). Query parameters none. A stable idempotency key is required.

```http
POST /api/v1/templates/ca15f911-d016-47da-8a30-000000000020/duplicate
Authorization: Bearer <creator_access_token>
Content-Type: application/json
Idempotency-Key: <key_for_this_action>
```

```json
{
  "name": "Internship template copy"
}
```

| Property | Data type | Required | Default | Validation and purpose |
| name | String | No | — | Trimmed nonempty; max 255 for documents/templates and 200 for recipients. |

HTTP 201 with `success`, `message` and `data`. See [Template](#model-template) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Template duplicated",
  "data": {
    "id": "ca15f911-d016-47da-8a30-000000000014",
    "name": "Internship template",
    "description": null,
    "subject": "Please sign the internship agreement",
    "message": null,
    "signingMode": "SEQUENTIAL",
    "status": "DRAFT",
    "configurationVersion": 1,
    "structuralVersion": 1,
    "createdAt": "2026-12-08T08:00:00.000Z",
    "updatedAt": "2026-12-08T08:00:00.000Z"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/templates/template.routes.ts:45](../../../src/modules/templates/template.routes.ts#L45) · [modules/templates/template.controller.ts:50](../../../src/modules/templates/template.controller.ts#L50) · [modules/templates/template.schema.ts:189](../../../src/modules/templates/template.schema.ts#L189) · [modules/templates/template.resolvers.ts:73](../../../src/modules/templates/template.resolvers.ts#L73) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="rest-validatetemplate"></a>

### API-81 · POST /api/v1/templates/:id/validate

**SOURCE_VERIFIED** · Owner bearer. Validate document and placeholders before activation or envelope instantiation. [21. Templates and contacts](#21-templates-and-contacts)

Path parameters `id` (UUIDs). Query parameters none. 

```http
POST /api/v1/templates/ca15f911-d016-47da-8a30-000000000020/validate
Authorization: Bearer <creator_access_token>
```

HTTP 200 with `success`, `message` and `data`. See [TemplateValidationResult](#model-templatevalidationresult) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Template validation completed",
  "data": {
    "valid": true,
    "configurationVersion": 1,
    "structuralVersion": 1,
    "errors": [],
    "warnings": []
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/templates/template.routes.ts:46](../../../src/modules/templates/template.routes.ts#L46) · [modules/templates/template.controller.ts:61](../../../src/modules/templates/template.controller.ts#L61) · [modules/templates/template.schema.ts:190](../../../src/modules/templates/template.schema.ts#L190) · [modules/templates/template.resolvers.ts:83](../../../src/modules/templates/template.resolvers.ts#L83) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="rest-createenvelopefromtemplate"></a>

### API-82 · POST /api/v1/templates/:id/envelopes

**SOURCE_VERIFIED** · Owner bearer. Map placeholders and create a separate envelope draft. [21. Templates and contacts](#21-templates-and-contacts)

Path parameters `id` (UUIDs). Query parameters none. A stable idempotency key is required.

Owned active, valid template with a verified source and a matching version.

```http
POST /api/v1/templates/ca15f911-d016-47da-8a30-000000000020/envelopes
Authorization: Bearer <creator_access_token>
Content-Type: application/json
Idempotency-Key: <key_for_this_action>
```

```json
{
  "expectedConfigurationVersion": 3,
  "title": "Internship Agreement"
}
```

| Property | Data type | Required | Default | Validation and purpose |
| expectedConfigurationVersion | Int! | Yes | — | Positive integer matching the latest configuration version. |
| title | String! | Yes | — | Trimmed 1–255. |
| subject | String | No | — | Trimmed 1–255. |
| message | String | No | — | Trimmed nullable string, max 10,000. |
| recipientAssignments | [TemplateRecipientAssignmentInput!] | No | [] | See the exact input definition and service scope. |

HTTP 201 with `success`, `message` and `data`. See [EnvelopeFromTemplateResult](#model-envelopefromtemplateresult) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Envelope created from template",
  "data": {
    "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
    "configurationVersion": 1
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/templates/template.routes.ts:47](../../../src/modules/templates/template.routes.ts#L47) · [modules/templates/template.controller.ts:66](../../../src/modules/templates/template.controller.ts#L66) · [modules/templates/template.schema.ts:191](../../../src/modules/templates/template.schema.ts#L191) · [modules/templates/template.resolvers.ts:87](../../../src/modules/templates/template.resolvers.ts#L87) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="rest-mycontacts"></a>

### API-83 · GET /api/v1/contacts

**SOURCE_VERIFIED** · Owner bearer. Search or browse the owner contact directory and page with its opaque cursor. [21. Templates and contacts](#21-templates-and-contacts)

Path parameters none. Query parameters first (1–50, default 20), after, search, sort (NAME or RECENT). 

```http
GET /api/v1/contacts?first=20&search=Amina&sort=NAME
Authorization: Bearer <creator_access_token>
```

| Field | Type | Required | Nullable | Default | Validation |
| --- | --- | --- | --- | --- | --- |
| first | Integer | No | No | 20 | 1–50 |
| after | String | No | No | — | Opaque cursor, max 1,024 |
| search | String | No | No | — | Trimmed, max 100 |
| sort | Enum | No | No | NAME | NAME or RECENT |

HTTP 200 with `success`, `message` and `data`. See [ContactPage](#model-contactpage) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Contacts retrieved",
  "data": {
    "items": [
      {
        "id": "ca15f911-d016-47da-8a30-000000000021",
        "firstName": "Amina",
        "lastName": "Noor",
        "email": "amina.noor@example.test",
        "phone": null,
        "company": "Example Studio",
        "jobTitle": null,
        "notes": null,
        "createdAt": "2026-12-11T09:00:00.000Z",
        "updatedAt": "2026-12-11T09:00:00.000Z"
      }
    ],
    "pageInfo": {
      "hasNextPage": false,
      "endCursor": null
    }
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/contacts/contact.routes.ts:8](../../../src/modules/contacts/contact.routes.ts#L8) · [modules/contacts/contact.graphql.ts:40](../../../src/modules/contacts/contact.graphql.ts#L40) · [modules/contacts/contact.service.ts](../../../src/modules/contacts/contact.service.ts) · [modules/contacts/contact.service.ts:5](../../../src/modules/contacts/contact.service.ts#L5) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/contacts/contact.service.test.ts](../../../src/modules/contacts/contact.service.test.ts)

<a id="rest-contact"></a>

### API-84 · GET /api/v1/contacts/:id

**SOURCE_VERIFIED** · Owner bearer. Read one contact for an edit form. [21. Templates and contacts](#21-templates-and-contacts)

Path parameters `id` (UUIDs). Query parameters none. 

```http
GET /api/v1/contacts/ca15f911-d016-47da-8a30-000000000021
Authorization: Bearer <creator_access_token>
```

HTTP 200 with `success`, `message` and `data`. See [Contact](#model-contact) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Contact retrieved",
  "data": {
    "id": "ca15f911-d016-47da-8a30-000000000021",
    "firstName": "Amina",
    "lastName": "Noor",
    "email": "amina.noor@example.test",
    "phone": null,
    "company": "Example Studio",
    "jobTitle": null,
    "notes": null,
    "createdAt": "2026-12-11T09:00:00.000Z",
    "updatedAt": "2026-12-11T09:00:00.000Z"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/contacts/contact.routes.ts:11](../../../src/modules/contacts/contact.routes.ts#L11) · [modules/contacts/contact.graphql.ts:41](../../../src/modules/contacts/contact.graphql.ts#L41) · [modules/contacts/contact.service.ts](../../../src/modules/contacts/contact.service.ts) · [modules/contacts/contact.service.ts:5](../../../src/modules/contacts/contact.service.ts#L5) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/contacts/contact.service.test.ts](../../../src/modules/contacts/contact.service.test.ts)

<a id="rest-createcontact"></a>

### API-85 · POST /api/v1/contacts

**SOURCE_VERIFIED** · Owner bearer. Save a contact and invalidate search results. [21. Templates and contacts](#21-templates-and-contacts)

Path parameters none. Query parameters none. 

```http
POST /api/v1/contacts
Authorization: Bearer <creator_access_token>
Content-Type: application/json
```

```json
{
  "firstName": "Amina",
  "lastName": "Noor",
  "email": "amina.noor@example.test",
  "company": "Example Studio"
}
```

| Field | Type in example | Required / nullable | Validation and defaults |
| --- | --- | --- | --- |
| `firstName` | string | See input contract | See [21. Templates and contacts](#21-templates-and-contacts) and the exact paired GraphQL input table. |,| `lastName` | string | See input contract | See [21. Templates and contacts](#21-templates-and-contacts) and the exact paired GraphQL input table. |,| `email` | string | See input contract | Trimmed valid email where required by service. Check endpoint rules for limits and normalization. |,| `company` | string | See input contract | See [21. Templates and contacts](#21-templates-and-contacts) and the exact paired GraphQL input table. |

HTTP 201 with `success`, `message` and `data`. See [Contact](#model-contact) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Contact created",
  "data": {
    "id": "ca15f911-d016-47da-8a30-000000000021",
    "firstName": "Amina",
    "lastName": "Noor",
    "email": "amina.noor@example.test",
    "phone": null,
    "company": "Example Studio",
    "jobTitle": null,
    "notes": null,
    "createdAt": "2026-12-11T09:00:00.000Z",
    "updatedAt": "2026-12-11T09:00:00.000Z"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/contacts/contact.routes.ts:14](../../../src/modules/contacts/contact.routes.ts#L14) · [modules/contacts/contact.graphql.ts:44](../../../src/modules/contacts/contact.graphql.ts#L44) · [modules/contacts/contact.service.ts](../../../src/modules/contacts/contact.service.ts) · [modules/contacts/contact.service.ts:5](../../../src/modules/contacts/contact.service.ts#L5) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/contacts/contact.service.test.ts](../../../src/modules/contacts/contact.service.test.ts)

<a id="rest-updatecontact"></a>

### API-86 · PATCH /api/v1/contacts/:id

**SOURCE_VERIFIED** · Owner bearer. Patch a contact and update search/detail caches. [21. Templates and contacts](#21-templates-and-contacts)

Path parameters `id` (UUIDs). Query parameters none. 

```http
PATCH /api/v1/contacts/ca15f911-d016-47da-8a30-000000000021
Authorization: Bearer <creator_access_token>
Content-Type: application/json
```

```json
{
  "jobTitle": "Intern"
}
```

| Field | Type in example | Required / nullable | Validation and defaults |
| --- | --- | --- | --- |
| `jobTitle` | string | See input contract | See [21. Templates and contacts](#21-templates-and-contacts) and the exact paired GraphQL input table. |

HTTP 200 with `success`, `message` and `data`. See [Contact](#model-contact) for the paired GraphQL view. REST may carry extra fields shown in the example.

```json
{
  "success": true,
  "message": "Contact updated",
  "data": {
    "id": "ca15f911-d016-47da-8a30-000000000021",
    "firstName": "Amina",
    "lastName": "Noor",
    "email": "amina.noor@example.test",
    "phone": null,
    "company": "Example Studio",
    "jobTitle": "Intern",
    "notes": null,
    "createdAt": "2026-12-11T09:00:00.000Z",
    "updatedAt": "2026-12-11T09:00:00.000Z"
  }
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/contacts/contact.routes.ts:17](../../../src/modules/contacts/contact.routes.ts#L17) · [modules/contacts/contact.graphql.ts:45](../../../src/modules/contacts/contact.graphql.ts#L45) · [modules/contacts/contact.service.ts](../../../src/modules/contacts/contact.service.ts) · [modules/contacts/contact.service.ts:5](../../../src/modules/contacts/contact.service.ts#L5) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/contacts/contact.service.test.ts](../../../src/modules/contacts/contact.service.test.ts)

<a id="rest-deletecontact"></a>

### API-87 · DELETE /api/v1/contacts/:id

**SOURCE_VERIFIED** · Owner bearer. Confirm removal from the directory and invalidate search. [21. Templates and contacts](#21-templates-and-contacts)

Path parameters `id` (UUIDs). Query parameters none. 

```http
DELETE /api/v1/contacts/ca15f911-d016-47da-8a30-000000000021
Authorization: Bearer <creator_access_token>
```

HTTP 204. The response has no body. 

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/contacts/contact.routes.ts:20](../../../src/modules/contacts/contact.routes.ts#L20) · [modules/contacts/contact.graphql.ts:46](../../../src/modules/contacts/contact.graphql.ts#L46) · [modules/contacts/contact.service.ts](../../../src/modules/contacts/contact.service.ts) · [modules/contacts/contact.service.ts:5](../../../src/modules/contacts/contact.service.ts#L5) · [common/utils/api-response.ts](../../../src/common/utils/api-response.ts) · [common/middleware/auth.middleware.ts](../../../src/common/middleware/auth.middleware.ts) · [modules/contacts/contact.service.test.ts](../../../src/modules/contacts/contact.service.test.ts)

## Appendix B. GraphQL contracts

Execute each selected operation using a JSON POST with the listed variables. Examples use local source SDL and synthetic data. The output example includes all fields selected by its operation. Resolver errors use the extension code and status independent of the HTTP transport. The per-operation errors are representative; see §27 for the shared handling rules.

<a id="gql-health"></a>

### API-01 · query health

**SOURCE_VERIFIED** · Public. Check the selected backend origin without opening a session. [4. Connectivity](#4-connectivity)

Result [`Health!`](#model-health). REST counterpart [in Appendix A](#rest-health).

No GraphQL arguments.

```graphql
query Health {
  health {
    success
    message
    uptime
    timestamp
  }
}
```

```json
{}
```

```json
{
  "data": {
    "health": {
      "success": true,
      "message": "Zep Docx server is running successfully",
      "uptime": 120,
      "timestamp": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

[modules/health/health.schema.ts:10](../../../src/modules/health/health.schema.ts#L10) · [modules/health/health.resolver.ts:5](../../../src/modules/health/health.resolver.ts#L5) · [modules/health/health.service.ts](../../../src/modules/health/health.service.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts)

<a id="gql-login"></a>

### API-02 · mutation login

**SOURCE_VERIFIED** · Password or OTP challenge. Start the OTP challenge flow and use the returned challenge ID with verification. [5. Authentication](#5-authentication)

Result [`AuthChallengePayload!`](#model-authchallengepayload). GraphQL only in the client-facing registry.

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `input` | [`LoginInput!`](#model-logininput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation Login($input: LoginInput!) {
  login(input: $input) {
    challengeId
    emailDeliveryStatus
  }
}
```

```json
{
  "input": {
    "email": "creator@example.test",
    "password": "example-placeholder-password"
  }
}
```

```json
{
  "data": {
    "login": {
      "challengeId": "ca15f911-d016-47da-8a30-000000000091",
      "emailDeliveryStatus": "QUEUED"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Validation failed",
      "path": [
        "login"
      ],
      "extensions": {
        "code": "BAD_USER_INPUT",
        "statusCode": 400
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |

modules/auth/auth.schema.ts:73 (historical path: `../../src/modules/auth/auth.schema.ts`) · modules/auth/auth.resolver.ts:25 (historical path: `../../src/modules/auth/auth.resolver.ts`) · modules/auth/account-recovery.service.ts (historical path: `../../src/modules/auth/account-recovery.service.ts`) · modules/auth/auth.service.ts (historical path: `../../src/modules/auth/auth.service.ts`) · modules/auth/auth.validation.ts (historical path: `../../src/modules/auth/auth.validation.ts`) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · modules/auth/account-recovery.service.test.ts (historical path: `../../src/modules/auth/account-recovery.service.test.ts`) · modules/auth/auth.service.otp.test.ts (historical path: `../../src/modules/auth/auth.service.otp.test.ts`) · modules/auth/auth.service.rate-limit.test.ts (historical path: `../../src/modules/auth/auth.service.rate-limit.test.ts`) · modules/auth/auth.validation.test.ts (historical path: `../../src/modules/auth/auth.validation.test.ts`)

<a id="gql-signin"></a>

### API-03 · mutation signIn

**SOURCE_VERIFIED** · Password or OTP challenge. Start a password-based session and retain the returned in-memory access token. [5. Authentication](#5-authentication)

Result [`PasswordSignInResult!`](#model-passwordsigninresult). GraphQL only in the client-facing registry.

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `input` | [`LoginInput!`](#model-logininput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation SignIn($input: LoginInput!) {
  signIn(input: $input) {
    session {
      accessToken
      user {
        id
        email
        firstName
        lastName
        avatarUrl
        role
        status
        emailVerifiedAt
        lastLoginAt
        createdAt
        updatedAt
      }
      emailDeliveryStatus
    }
    challenge {
      challengeId
      emailDeliveryStatus
    }
    emailVerified
  }
}
```

```json
{
  "input": {
    "email": "creator@example.test",
    "password": "example-placeholder-password"
  }
}
```

```json
{
  "data": {
    "signIn": {
      "session": {
        "accessToken": "EXAMPLE_ACCESS_TOKEN",
        "user": {
          "id": "ca15f911-d016-47da-8a30-000000000002",
          "email": "creator@example.test",
          "firstName": "Nadia",
          "lastName": "Saleem",
          "avatarUrl": null,
          "role": "USER",
          "status": "ACTIVE",
          "emailVerifiedAt": "2026-12-11T09:00:00.000Z",
          "lastLoginAt": "2026-12-11T09:00:00.000Z",
          "createdAt": "2026-12-11T09:00:00.000Z",
          "updatedAt": "2026-12-11T09:00:00.000Z"
        },
        "emailDeliveryStatus": "NOT_SENT"
      },
      "challenge": null,
      "emailVerified": true
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Validation failed",
      "path": [
        "signIn"
      ],
      "extensions": {
        "code": "BAD_USER_INPUT",
        "statusCode": 400
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |

modules/auth/auth.schema.ts:74 (historical path: `../../src/modules/auth/auth.schema.ts`) · modules/auth/auth.resolver.ts:29 (historical path: `../../src/modules/auth/auth.resolver.ts`) · modules/auth/account-recovery.service.ts (historical path: `../../src/modules/auth/account-recovery.service.ts`) · modules/auth/auth.service.ts (historical path: `../../src/modules/auth/auth.service.ts`) · modules/auth/auth.validation.ts (historical path: `../../src/modules/auth/auth.validation.ts`) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · modules/auth/account-recovery.service.test.ts (historical path: `../../src/modules/auth/account-recovery.service.test.ts`) · modules/auth/auth.service.otp.test.ts (historical path: `../../src/modules/auth/auth.service.otp.test.ts`) · modules/auth/auth.service.rate-limit.test.ts (historical path: `../../src/modules/auth/auth.service.rate-limit.test.ts`) · modules/auth/auth.validation.test.ts (historical path: `../../src/modules/auth/auth.validation.test.ts`)

<a id="gql-verifyauthotp"></a>

### API-04 · mutation verifyAuthOtp

**SOURCE_VERIFIED** · Password or OTP challenge. Verify the challenge and recover the user session. [5. Authentication](#5-authentication)

Result [`AuthPayload!`](#model-authpayload). GraphQL only in the client-facing registry.

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `challengeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `code` | `String!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation VerifyAuthOtp($challengeId: ID!, $code: String!) {
  verifyAuthOtp(challengeId: $challengeId, code: $code) {
    accessToken
    user {
      id
      email
      firstName
      lastName
      avatarUrl
      role
      status
      emailVerifiedAt
      lastLoginAt
      createdAt
      updatedAt
    }
    emailDeliveryStatus
  }
}
```

```json
{
  "challengeId": "ca15f911-d016-47da-8a30-000000000091",
  "code": "000000"
}
```

```json
{
  "data": {
    "verifyAuthOtp": {
      "accessToken": "EXAMPLE_ACCESS_TOKEN",
      "user": {
        "id": "ca15f911-d016-47da-8a30-000000000002",
        "email": "creator@example.test",
        "firstName": "Nadia",
        "lastName": "Saleem",
        "avatarUrl": null,
        "role": "USER",
        "status": "ACTIVE",
        "emailVerifiedAt": "2026-12-11T09:00:00.000Z",
        "lastLoginAt": "2026-12-11T09:00:00.000Z",
        "createdAt": "2026-12-11T09:00:00.000Z",
        "updatedAt": "2026-12-11T09:00:00.000Z"
      },
      "emailDeliveryStatus": "NOT_SENT"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Validation failed",
      "path": [
        "verifyAuthOtp"
      ],
      "extensions": {
        "code": "BAD_USER_INPUT",
        "statusCode": 400
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |

modules/auth/auth.schema.ts:75 (historical path: `../../src/modules/auth/auth.schema.ts`) · modules/auth/auth.resolver.ts:32 (historical path: `../../src/modules/auth/auth.resolver.ts`) · modules/auth/account-recovery.service.ts (historical path: `../../src/modules/auth/account-recovery.service.ts`) · modules/auth/auth.service.ts (historical path: `../../src/modules/auth/auth.service.ts`) · modules/auth/auth.validation.ts (historical path: `../../src/modules/auth/auth.validation.ts`) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · modules/auth/account-recovery.service.test.ts (historical path: `../../src/modules/auth/account-recovery.service.test.ts`) · modules/auth/auth.service.otp.test.ts (historical path: `../../src/modules/auth/auth.service.otp.test.ts`) · modules/auth/auth.service.rate-limit.test.ts (historical path: `../../src/modules/auth/auth.service.rate-limit.test.ts`) · modules/auth/auth.validation.test.ts (historical path: `../../src/modules/auth/auth.validation.test.ts`)

<a id="gql-refreshtoken"></a>

### API-05 · mutation refreshToken

**SOURCE_VERIFIED** · HttpOnly refresh cookie. Rotate the HttpOnly refresh session using a single in-flight refresh. [5. Authentication](#5-authentication)

Result [`AuthPayload!`](#model-authpayload). GraphQL only in the client-facing registry.

No GraphQL arguments.

```graphql
mutation RefreshToken {
  refreshToken {
    accessToken
    user {
      id
      email
      firstName
      lastName
      avatarUrl
      role
      status
      emailVerifiedAt
      lastLoginAt
      createdAt
      updatedAt
    }
    emailDeliveryStatus
  }
}
```

```json
{}
```

```json
{
  "data": {
    "refreshToken": {
      "accessToken": "<access-token>",
      "user": {
        "id": "ca15f911-d016-47da-8a30-000000000002",
        "email": "maya.chen@example.test",
        "firstName": "Maya",
        "lastName": "Chen",
        "avatarUrl": null,
        "role": "USER",
        "status": "ACTIVE",
        "emailVerifiedAt": "2026-12-08T08:00:00.000Z",
        "lastLoginAt": "2026-12-08T08:00:00.000Z",
        "createdAt": "2026-12-08T08:00:00.000Z",
        "updatedAt": "2026-12-08T08:00:00.000Z"
      },
      "emailDeliveryStatus": "NOT_SENT"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "refreshToken"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

See §27 for shared transport and network errors.

modules/auth/auth.schema.ts:77 (historical path: `../../src/modules/auth/auth.schema.ts`) · modules/auth/auth.resolver.ts:40 (historical path: `../../src/modules/auth/auth.resolver.ts`) · modules/auth/account-recovery.service.ts (historical path: `../../src/modules/auth/account-recovery.service.ts`) · modules/auth/auth.service.ts (historical path: `../../src/modules/auth/auth.service.ts`) · modules/auth/auth.validation.ts (historical path: `../../src/modules/auth/auth.validation.ts`) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · modules/auth/account-recovery.service.test.ts (historical path: `../../src/modules/auth/account-recovery.service.test.ts`) · modules/auth/auth.service.otp.test.ts (historical path: `../../src/modules/auth/auth.service.otp.test.ts`) · modules/auth/auth.service.rate-limit.test.ts (historical path: `../../src/modules/auth/auth.service.rate-limit.test.ts`) · modules/auth/auth.validation.test.ts (historical path: `../../src/modules/auth/auth.validation.test.ts`)

<a id="gql-logout"></a>

### API-06 · mutation logout

**SOURCE_VERIFIED** · Platform bearer. Revoke the current platform session and clear cached identity data. [5. Authentication](#5-authentication)

Result `Boolean!`. GraphQL only in the client-facing registry.

No GraphQL arguments.

```graphql
mutation Logout {
  logout
}
```

```json
{}
```

```json
{
  "data": {
    "logout": true
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "logout"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |

modules/auth/auth.schema.ts:86 (historical path: `../../src/modules/auth/auth.schema.ts`) · modules/auth/auth.resolver.ts:88 (historical path: `../../src/modules/auth/auth.resolver.ts`) · modules/auth/account-recovery.service.ts (historical path: `../../src/modules/auth/account-recovery.service.ts`) · modules/auth/auth.service.ts (historical path: `../../src/modules/auth/auth.service.ts`) · modules/auth/auth.validation.ts (historical path: `../../src/modules/auth/auth.validation.ts`) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · modules/auth/account-recovery.service.test.ts (historical path: `../../src/modules/auth/account-recovery.service.test.ts`) · modules/auth/auth.service.otp.test.ts (historical path: `../../src/modules/auth/auth.service.otp.test.ts`) · modules/auth/auth.service.rate-limit.test.ts (historical path: `../../src/modules/auth/auth.service.rate-limit.test.ts`) · modules/auth/auth.validation.test.ts (historical path: `../../src/modules/auth/auth.validation.test.ts`)

<a id="gql-me"></a>

### API-07 · query me

**SOURCE_VERIFIED** · Platform bearer. Restore profile and active session display after authentication. [5. Authentication](#5-authentication)

Result [`User!`](#model-user). GraphQL only in the client-facing registry.

No GraphQL arguments.

```graphql
query Me {
  me {
    id
    email
    firstName
    lastName
    avatarUrl
    role
    status
    emailVerifiedAt
    lastLoginAt
    createdAt
    updatedAt
  }
}
```

```json
{}
```

```json
{
  "data": {
    "me": {
      "id": "ca15f911-d016-47da-8a30-000000000002",
      "email": "maya.chen@example.test",
      "firstName": "Maya",
      "lastName": "Chen",
      "avatarUrl": null,
      "role": "USER",
      "status": "ACTIVE",
      "emailVerifiedAt": "2026-12-08T08:00:00.000Z",
      "lastLoginAt": "2026-12-08T08:00:00.000Z",
      "createdAt": "2026-12-08T08:00:00.000Z",
      "updatedAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "me"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |

[modules/users/user.schema.ts:50](../../../src/modules/users/user.schema.ts#L50) · [modules/users/user.resolver.ts:22](../../../src/modules/users/user.resolver.ts#L22) · [modules/users/user.service.ts](../../../src/modules/users/user.service.ts) · [modules/users/user.validation.ts](../../../src/modules/users/user.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts)

<a id="gql-createenvelope"></a>

### API-08 · mutation createEnvelope

**SOURCE_VERIFIED** · Owner bearer. Start a new owner draft. Retain its ID and versions and invalidate list/dashboard caches. [9. Envelopes](#9-envelopes)

Use the owned working configuration. Required ownership, resource and version checks apply.

Result [`Envelope!`](#model-envelope). REST counterpart [in Appendix A](#rest-createenvelope).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `input` | [`CreateEnvelopeInput!`](#model-createenvelopeinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `idempotencyKey` | `String!` | Yes | No | — | Stable key for one logical action. See §9. |

```graphql
mutation CreateEnvelope($input: CreateEnvelopeInput!, $idempotencyKey: String!) {
  createEnvelope(input: $input, idempotencyKey: $idempotencyKey) {
    id
    creatorId
    title
    subject
    message
    status
    signingMode
    configurationVersion
    structuralVersion
    issuedConfigurationVersion
    currentRevisionId
    workingConfigurationDiffersFromIssuedRevision
    expiresAt
    sentAt
    completedAt
    voidedAt
    createdAt
    updatedAt
  }
}
```

```json
{
  "input": {
    "title": "Internship Agreement",
    "subject": "Please sign the internship agreement",
    "message": "Maya and Eli, please review and sign the attached agreement.",
    "signingMode": "SEQUENTIAL"
  },
  "idempotencyKey": "example-action-key-1"
}
```

```json
{
  "data": {
    "createEnvelope": {
      "id": "ca15f911-d016-47da-8a30-000000000001",
      "creatorId": "ca15f911-d016-47da-8a30-000000000002",
      "title": "Internship Agreement",
      "subject": "Please sign the internship agreement",
      "message": "Maya and Eli, please review and sign the attached agreement.",
      "status": "DRAFT",
      "signingMode": "SEQUENTIAL",
      "configurationVersion": 1,
      "structuralVersion": 1,
      "issuedConfigurationVersion": null,
      "currentRevisionId": null,
      "workingConfigurationDiffersFromIssuedRevision": false,
      "expiresAt": null,
      "sentAt": null,
      "completedAt": null,
      "voidedAt": null,
      "createdAt": "2026-12-08T08:00:00.000Z",
      "updatedAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "createEnvelope"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/envelopes/envelope.schema.ts:118](../../../src/modules/envelopes/envelope.schema.ts#L118) · [modules/envelopes/envelope.resolvers.ts:45](../../../src/modules/envelopes/envelope.resolvers.ts#L45) · [modules/envelopes/envelope-dashboard.service.ts](../../../src/modules/envelopes/envelope-dashboard.service.ts) · [modules/envelopes/envelope.mapper.ts](../../../src/modules/envelopes/envelope.mapper.ts) · [modules/envelopes/envelope.service.ts](../../../src/modules/envelopes/envelope.service.ts) · [modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/envelopes/envelope-dashboard.service.test.ts](../../../src/modules/envelopes/envelope-dashboard.service.test.ts) · [modules/envelopes/envelope.service.test.ts](../../../src/modules/envelopes/envelope.service.test.ts) · [modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts)

<a id="gql-myenvelopes"></a>

### API-09 · query myEnvelopes

**SOURCE_VERIFIED** · Owner bearer. Load a filtered page. Retain the cursor per filter and request the next page only when available. [9. Envelopes](#9-envelopes)

Result [`EnvelopePage!`](#model-envelopepage). REST counterpart [in Appendix A](#rest-myenvelopes).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `first` | `Int` | No | Yes in SDL | `20` | Requested page size. Use the endpoint-specific bounds. |
| `after` | `String` | No | Yes in SDL | — | Opaque server cursor for the same filters and ordering. |
| `status` | [`EnvelopeStatus`](#model-envelopestatus) | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `statuses` | [`[EnvelopeStatus!]`](#model-envelopestatus) | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `search` | `String` | No | Yes in SDL | — | Search term for the server filter. Reset the cursor when it changes. |
| `sort` | [`EnvelopeSort`](#model-envelopesort) | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `createdFrom` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `createdBefore` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `includeTotal` | `Boolean` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |

```graphql
query MyEnvelopes($first: Int, $includeTotal: Boolean) {
  myEnvelopes(first: $first, includeTotal: $includeTotal) {
    items {
      id
      creatorId
      title
      subject
      message
      status
      signingMode
      configurationVersion
      structuralVersion
      issuedConfigurationVersion
      currentRevisionId
      workingConfigurationDiffersFromIssuedRevision
      expiresAt
      sentAt
      completedAt
      voidedAt
      createdAt
      updatedAt
    }
    pageInfo {
      hasNextPage
      endCursor
    }
    totalCount
  }
}
```

```json
{
  "first": 20,
  "includeTotal": true
}
```

```json
{
  "data": {
    "myEnvelopes": {
      "items": [
        {
          "id": "ca15f911-d016-47da-8a30-000000000001",
          "creatorId": "ca15f911-d016-47da-8a30-000000000002",
          "title": "Internship Agreement",
          "subject": "Please sign the internship agreement",
          "message": "Maya and Eli, please review and sign the attached agreement.",
          "status": "DRAFT",
          "signingMode": "SEQUENTIAL",
          "configurationVersion": 1,
          "structuralVersion": 1,
          "issuedConfigurationVersion": null,
          "currentRevisionId": null,
          "workingConfigurationDiffersFromIssuedRevision": false,
          "expiresAt": null,
          "sentAt": null,
          "completedAt": null,
          "voidedAt": null,
          "createdAt": "2026-12-08T08:00:00.000Z",
          "updatedAt": "2026-12-08T08:00:00.000Z"
        }
      ],
      "pageInfo": {
        "hasNextPage": false,
        "endCursor": null
      },
      "totalCount": null
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "myEnvelopes"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/envelopes/envelope.schema.ts:103](../../../src/modules/envelopes/envelope.schema.ts#L103) · [modules/envelopes/envelope.resolvers.ts:27](../../../src/modules/envelopes/envelope.resolvers.ts#L27) · [modules/envelopes/envelope-dashboard.service.ts](../../../src/modules/envelopes/envelope-dashboard.service.ts) · [modules/envelopes/envelope.mapper.ts](../../../src/modules/envelopes/envelope.mapper.ts) · [modules/envelopes/envelope.service.ts](../../../src/modules/envelopes/envelope.service.ts) · [modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/envelopes/envelope-dashboard.service.test.ts](../../../src/modules/envelopes/envelope-dashboard.service.test.ts) · [modules/envelopes/envelope.service.test.ts](../../../src/modules/envelopes/envelope.service.test.ts) · [modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts)

<a id="gql-envelope"></a>

### API-10 · query envelope

**SOURCE_VERIFIED** · Owner bearer. Open or resume an existing envelope. Read its current revision ID and versions before any dependent write. [9. Envelopes](#9-envelopes)

Result [`Envelope!`](#model-envelope). REST counterpart [in Appendix A](#rest-envelope).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `id` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
query Envelope($id: ID!) {
  envelope(id: $id) {
    id
    creatorId
    title
    subject
    message
    status
    signingMode
    configurationVersion
    structuralVersion
    issuedConfigurationVersion
    currentRevisionId
    workingConfigurationDiffersFromIssuedRevision
    expiresAt
    sentAt
    completedAt
    voidedAt
    createdAt
    updatedAt
  }
}
```

```json
{
  "id": "ca15f911-d016-47da-8a30-000000000001"
}
```

```json
{
  "data": {
    "envelope": {
      "id": "ca15f911-d016-47da-8a30-000000000001",
      "creatorId": "ca15f911-d016-47da-8a30-000000000002",
      "title": "Internship Agreement",
      "subject": "Please sign the internship agreement",
      "message": "Maya and Eli, please review and sign the attached agreement.",
      "status": "SENT",
      "signingMode": "SEQUENTIAL",
      "configurationVersion": 9,
      "structuralVersion": 1,
      "issuedConfigurationVersion": 9,
      "currentRevisionId": "ca15f911-d016-47da-8a30-000000000009",
      "workingConfigurationDiffersFromIssuedRevision": false,
      "expiresAt": null,
      "sentAt": "2026-12-08T08:00:00.000Z",
      "completedAt": null,
      "voidedAt": null,
      "createdAt": "2026-12-08T08:00:00.000Z",
      "updatedAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "envelope"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/envelopes/envelope.schema.ts:114](../../../src/modules/envelopes/envelope.schema.ts#L114) · [modules/envelopes/envelope.resolvers.ts:35](../../../src/modules/envelopes/envelope.resolvers.ts#L35) · [modules/envelopes/envelope-dashboard.service.ts](../../../src/modules/envelopes/envelope-dashboard.service.ts) · [modules/envelopes/envelope.mapper.ts](../../../src/modules/envelopes/envelope.mapper.ts) · [modules/envelopes/envelope.service.ts](../../../src/modules/envelopes/envelope.service.ts) · [modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/envelopes/envelope-dashboard.service.test.ts](../../../src/modules/envelopes/envelope-dashboard.service.test.ts) · [modules/envelopes/envelope.service.test.ts](../../../src/modules/envelopes/envelope.service.test.ts) · [modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts)

<a id="gql-updateenvelope"></a>

### API-11 · mutation updateEnvelope

**SOURCE_VERIFIED** · Owner bearer. Submit a nonempty envelope settings patch. Reload detail and validate before issuing. [9. Envelopes](#9-envelopes)

Use the owned working configuration. Required ownership, resource and version checks apply.

Result [`Envelope!`](#model-envelope). REST counterpart [in Appendix A](#rest-updateenvelope).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `id` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `input` | [`UpdateEnvelopeInput!`](#model-updateenvelopeinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation UpdateEnvelope($id: ID!, $input: UpdateEnvelopeInput!) {
  updateEnvelope(id: $id, input: $input) {
    id
    creatorId
    title
    subject
    message
    status
    signingMode
    configurationVersion
    structuralVersion
    issuedConfigurationVersion
    currentRevisionId
    workingConfigurationDiffersFromIssuedRevision
    expiresAt
    sentAt
    completedAt
    voidedAt
    createdAt
    updatedAt
  }
}
```

```json
{
  "id": "ca15f911-d016-47da-8a30-000000000001",
  "input": {
    "expectedConfigurationVersion": 3,
    "expiresAt": "2027-01-15T17:00:00+05:00",
    "message": "Maya and Eli, please review and sign the attached agreement."
  }
}
```

```json
{
  "data": {
    "updateEnvelope": {
      "id": "ca15f911-d016-47da-8a30-000000000001",
      "creatorId": "ca15f911-d016-47da-8a30-000000000002",
      "title": "Internship Agreement",
      "subject": "Please sign the internship agreement",
      "message": "Maya and Eli, please review and sign the attached agreement.",
      "status": "DRAFT",
      "signingMode": "SEQUENTIAL",
      "configurationVersion": 1,
      "structuralVersion": 1,
      "issuedConfigurationVersion": null,
      "currentRevisionId": null,
      "workingConfigurationDiffersFromIssuedRevision": false,
      "expiresAt": null,
      "sentAt": null,
      "completedAt": null,
      "voidedAt": null,
      "createdAt": "2026-12-08T08:00:00.000Z",
      "updatedAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "updateEnvelope"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/envelopes/envelope.schema.ts:122](../../../src/modules/envelopes/envelope.schema.ts#L122) · [modules/envelopes/envelope.resolvers.ts:58](../../../src/modules/envelopes/envelope.resolvers.ts#L58) · [modules/envelopes/envelope-dashboard.service.ts](../../../src/modules/envelopes/envelope-dashboard.service.ts) · [modules/envelopes/envelope.mapper.ts](../../../src/modules/envelopes/envelope.mapper.ts) · [modules/envelopes/envelope.service.ts](../../../src/modules/envelopes/envelope.service.ts) · [modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/envelopes/envelope-dashboard.service.test.ts](../../../src/modules/envelopes/envelope-dashboard.service.test.ts) · [modules/envelopes/envelope.service.test.ts](../../../src/modules/envelopes/envelope.service.test.ts) · [modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts)

<a id="gql-deleteenvelope"></a>

### API-12 · mutation deleteEnvelope

**SOURCE_VERIFIED** · Owner bearer. Confirm removal in the draft UI. Invalidate lists, clear detail and return to documents after success. [9. Envelopes](#9-envelopes)

Draft only in the reference UI. The owner service itself has no status guard.

Result `Boolean!`. REST counterpart [in Appendix A](#rest-deleteenvelope).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `id` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation DeleteEnvelope($id: ID!) {
  deleteEnvelope(id: $id)
}
```

```json
{
  "id": "ca15f911-d016-47da-8a30-000000000001"
}
```

```json
{
  "data": {
    "deleteEnvelope": true
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "deleteEnvelope"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/envelopes/envelope.schema.ts:123](../../../src/modules/envelopes/envelope.schema.ts#L123) · [modules/envelopes/envelope.resolvers.ts:71](../../../src/modules/envelopes/envelope.resolvers.ts#L71) · [modules/envelopes/envelope-dashboard.service.ts](../../../src/modules/envelopes/envelope-dashboard.service.ts) · [modules/envelopes/envelope.mapper.ts](../../../src/modules/envelopes/envelope.mapper.ts) · [modules/envelopes/envelope.service.ts](../../../src/modules/envelopes/envelope.service.ts) · [modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/envelopes/envelope-dashboard.service.test.ts](../../../src/modules/envelopes/envelope-dashboard.service.test.ts) · [modules/envelopes/envelope.service.test.ts](../../../src/modules/envelopes/envelope.service.test.ts) · [modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts)

<a id="gql-myenvelopedashboard"></a>

### API-13 · query myEnvelopeDashboard

**SOURCE_VERIFIED** · Owner bearer. Refresh the dashboard aggregates after relevant envelope changes. [9. Envelopes](#9-envelopes)

Result [`EnvelopeDashboard!`](#model-envelopedashboard). GraphQL only in the client-facing registry.

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `range` | [`EnvelopeDashboardRange!`](#model-envelopedashboardrange) | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
query MyEnvelopeDashboard($range: EnvelopeDashboardRange!) {
  myEnvelopeDashboard(range: $range) {
    total
    issued
    completed
    templateCount
    durationSamples
    averageCompletionHours
    statuses {
      status
      count
    }
    days {
      day
      created
      sent
      completed
    }
  }
}
```

```json
{
  "range": {
    "from": "2026-12-01",
    "through": "2026-12-11"
  }
}
```

```json
{
  "data": {
    "myEnvelopeDashboard": {
      "total": 7,
      "issued": 4,
      "completed": 2,
      "templateCount": 1,
      "durationSamples": 2,
      "averageCompletionHours": 9.5,
      "statuses": [
        {
          "status": "DRAFT",
          "count": 3
        },
        {
          "status": "SENT",
          "count": 2
        },
        {
          "status": "COMPLETED",
          "count": 2
        }
      ],
      "days": [
        {
          "day": "2026-12-11",
          "created": 1,
          "sent": 1,
          "completed": 1
        }
      ]
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "myEnvelopeDashboard"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/envelopes/envelope.schema.ts:102](../../../src/modules/envelopes/envelope.schema.ts#L102) · [modules/envelopes/envelope.resolvers.ts:24](../../../src/modules/envelopes/envelope.resolvers.ts#L24) · [modules/envelopes/envelope-dashboard.service.ts](../../../src/modules/envelopes/envelope-dashboard.service.ts) · [modules/envelopes/envelope.mapper.ts](../../../src/modules/envelopes/envelope.mapper.ts) · [modules/envelopes/envelope.service.ts](../../../src/modules/envelopes/envelope.service.ts) · [modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/envelopes/envelope-dashboard.service.test.ts](../../../src/modules/envelopes/envelope-dashboard.service.test.ts) · [modules/envelopes/envelope.service.test.ts](../../../src/modules/envelopes/envelope.service.test.ts) · [modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts)

<a id="gql-requestfileupload"></a>

### API-14 · mutation requestFileUpload

**SOURCE_VERIFIED** · Owner bearer. Authorize direct upload and retain the pending asset ID and the signed PUT grant. [10. Documents](#10-documents)

Result [`FileUploadRequest!`](#model-fileuploadrequest). REST counterpart [in Appendix A](#rest-requestfileupload).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `input` | [`RequestFileUploadInput!`](#model-requestfileuploadinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation RequestFileUpload($input: RequestFileUploadInput!) {
  requestFileUpload(input: $input) {
    asset {
      id
      ownerId
      originalFilename
      mimeType
      sizeBytes
      checksum
      pageCount
      purpose
      status
      verifiedAt
      uploadExpiresAt
      createdAt
    }
    uploadUrl
    method
    requiredHeaders {
      name
      value
    }
    expiresAt
  }
}
```

```json
{
  "input": {
    "filename": "Internship Agreement.pdf",
    "mimeType": "application/pdf",
    "sizeBytes": 32851,
    "purpose": "SOURCE_PDF"
  }
}
```

```json
{
  "data": {
    "requestFileUpload": {
      "asset": {
        "id": "ca15f911-d016-47da-8a30-000000000003",
        "ownerId": "ca15f911-d016-47da-8a30-000000000002",
        "originalFilename": "Internship Agreement.pdf",
        "mimeType": "application/pdf",
        "sizeBytes": "32851",
        "checksum": null,
        "pageCount": null,
        "purpose": "SOURCE_PDF",
        "status": "PENDING",
        "verifiedAt": null,
        "uploadExpiresAt": "2026-12-08T08:00:00.000Z",
        "createdAt": "2026-12-08T08:00:00.000Z"
      },
      "uploadUrl": "https://storage.example.test/presigned-put-placeholder",
      "method": "PUT",
      "requiredHeaders": [
        {
          "name": "Content-Type",
          "value": "application/pdf"
        }
      ],
      "expiresAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "requestFileUpload"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/files/file.schema.ts:59](../../../src/modules/files/file.schema.ts#L59) · [modules/files/file.resolvers.ts:24](../../../src/modules/files/file.resolvers.ts#L24) · [modules/files/file.service.ts](../../../src/modules/files/file.service.ts) · [modules/files/file.validation.ts](../../../src/modules/files/file.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/files/file.service.test.ts](../../../src/modules/files/file.service.test.ts) · [modules/files/file.validation.test.ts](../../../src/modules/files/file.validation.test.ts)

<a id="gql-confirmfileupload"></a>

### API-15 · mutation confirmFileUpload

**SOURCE_VERIFIED** · Owner bearer. Verify a completed upload before attaching the returned READY asset. [10. Documents](#10-documents)

Result [`FileAsset!`](#model-fileasset). REST counterpart [in Appendix A](#rest-confirmfileupload).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `assetId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation ConfirmFileUpload($assetId: ID!) {
  confirmFileUpload(assetId: $assetId) {
    id
    ownerId
    originalFilename
    mimeType
    sizeBytes
    checksum
    pageCount
    purpose
    status
    verifiedAt
    uploadExpiresAt
    createdAt
  }
}
```

```json
{
  "assetId": "ca15f911-d016-47da-8a30-000000000003"
}
```

```json
{
  "data": {
    "confirmFileUpload": {
      "id": "ca15f911-d016-47da-8a30-000000000003",
      "ownerId": "ca15f911-d016-47da-8a30-000000000002",
      "originalFilename": "Internship Agreement.pdf",
      "mimeType": "application/pdf",
      "sizeBytes": "32851",
      "checksum": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "pageCount": 1,
      "purpose": "SOURCE_PDF",
      "status": "READY",
      "verifiedAt": "2026-12-08T08:00:00.000Z",
      "uploadExpiresAt": null,
      "createdAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "confirmFileUpload"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/files/file.schema.ts:60](../../../src/modules/files/file.schema.ts#L60) · [modules/files/file.resolvers.ts:36](../../../src/modules/files/file.resolvers.ts#L36) · [modules/files/file.service.ts](../../../src/modules/files/file.service.ts) · [modules/files/file.validation.ts](../../../src/modules/files/file.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/files/file.service.test.ts](../../../src/modules/files/file.service.test.ts) · [modules/files/file.validation.test.ts](../../../src/modules/files/file.validation.test.ts)

<a id="gql-fileasset"></a>

### API-16 · query fileAsset

**SOURCE_VERIFIED** · Owner bearer. Read asset metadata when recovering about an uncertain upload or confirmation. [10. Documents](#10-documents)

Result [`FileAsset!`](#model-fileasset). REST counterpart [in Appendix A](#rest-fileasset).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `id` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
query FileAsset($id: ID!) {
  fileAsset(id: $id) {
    id
    ownerId
    originalFilename
    mimeType
    sizeBytes
    checksum
    pageCount
    purpose
    status
    verifiedAt
    uploadExpiresAt
    createdAt
  }
}
```

```json
{
  "id": "ca15f911-d016-47da-8a30-000000000003"
}
```

```json
{
  "data": {
    "fileAsset": {
      "id": "ca15f911-d016-47da-8a30-000000000003",
      "ownerId": "ca15f911-d016-47da-8a30-000000000002",
      "originalFilename": "Internship Agreement.pdf",
      "mimeType": "application/pdf",
      "sizeBytes": "32851",
      "checksum": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "pageCount": 1,
      "purpose": "SOURCE_PDF",
      "status": "READY",
      "verifiedAt": "2026-12-08T08:00:00.000Z",
      "uploadExpiresAt": null,
      "createdAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "fileAsset"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/files/file.schema.ts:55](../../../src/modules/files/file.schema.ts#L55) · [modules/files/file.resolvers.ts:14](../../../src/modules/files/file.resolvers.ts#L14) · [modules/files/file.service.ts](../../../src/modules/files/file.service.ts) · [modules/files/file.validation.ts](../../../src/modules/files/file.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/files/file.service.test.ts](../../../src/modules/files/file.service.test.ts) · [modules/files/file.validation.test.ts](../../../src/modules/files/file.validation.test.ts)

<a id="gql-requestfiledownload"></a>

### API-17 · mutation requestFileDownload

**SOURCE_VERIFIED** · Owner bearer. Resolve a fresh temporary download link for the authorized verified asset. [10. Documents](#10-documents)

Result [`FileDownloadRequest!`](#model-filedownloadrequest). REST counterpart [in Appendix A](#rest-requestfiledownload).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `assetId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation RequestFileDownload($assetId: ID!) {
  requestFileDownload(assetId: $assetId) {
    downloadUrl
    expiresAt
  }
}
```

```json
{
  "assetId": "ca15f911-d016-47da-8a30-000000000003"
}
```

```json
{
  "data": {
    "requestFileDownload": {
      "downloadUrl": "https://storage.example.test/signed-download-placeholder",
      "expiresAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "requestFileDownload"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/files/file.schema.ts:61](../../../src/modules/files/file.schema.ts#L61) · [modules/files/file.resolvers.ts:48](../../../src/modules/files/file.resolvers.ts#L48) · [modules/files/file.service.ts](../../../src/modules/files/file.service.ts) · [modules/files/file.validation.ts](../../../src/modules/files/file.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/files/file.service.test.ts](../../../src/modules/files/file.service.test.ts) · [modules/files/file.validation.test.ts](../../../src/modules/files/file.validation.test.ts)

<a id="gql-cancelfileupload"></a>

### API-18 · mutation cancelFileUpload

**SOURCE_VERIFIED** · Owner bearer. Cancel a pending upload after stopping the browser transfer. [10. Documents](#10-documents)

Result `Boolean!`. REST counterpart [in Appendix A](#rest-cancelfileupload).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `assetId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation CancelFileUpload($assetId: ID!) {
  cancelFileUpload(assetId: $assetId)
}
```

```json
{
  "assetId": "ca15f911-d016-47da-8a30-000000000003"
}
```

```json
{
  "data": {
    "cancelFileUpload": true
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "cancelFileUpload"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/files/file.schema.ts:62](../../../src/modules/files/file.schema.ts#L62) · [modules/files/file.resolvers.ts:60](../../../src/modules/files/file.resolvers.ts#L60) · [modules/files/file.service.ts](../../../src/modules/files/file.service.ts) · [modules/files/file.validation.ts](../../../src/modules/files/file.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/files/file.service.test.ts](../../../src/modules/files/file.service.test.ts) · [modules/files/file.validation.test.ts](../../../src/modules/files/file.validation.test.ts)

<a id="gql-adddocument"></a>

### API-19 · mutation addDocument

**SOURCE_VERIFIED** · Owner bearer. Bind an owned, verified PDF to the working envelope and refresh detail. [10. Documents](#10-documents)

Use the owned working configuration. Required ownership, resource and version checks apply.

Result [`DocumentMutationResult!`](#model-documentmutationresult). REST counterpart [in Appendix A](#rest-adddocument).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `input` | [`AddDocumentInput!`](#model-adddocumentinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `idempotencyKey` | `String!` | Yes | No | — | Stable key for one logical action. See §9. |

```graphql
mutation AddDocument($envelopeId: ID!, $input: AddDocumentInput!, $idempotencyKey: String!) {
  addDocument(
    envelopeId: $envelopeId
    input: $input
    idempotencyKey: $idempotencyKey
  ) {
    document {
      id
      envelopeId
      sourceAssetId
      name
      pageCount
      sourceAsset {
        id
        originalFilename
        mimeType
        sizeBytes
        checksum
        verifiedAt
      }
      fields {
        id
        envelopeId
        documentId
        recipientId
        type
        label
        placeholder
        pageNumber
        x
        y
        width
        height
        required
        readOnly
        valueSource
        configuration
        radioGroupId
        createdAt
        updatedAt
      }
      createdAt
      updatedAt
    }
    configurationVersion
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "input": {
    "assetId": "ca15f911-d016-47da-8a30-000000000003",
    "name": "Internship Agreement.pdf"
  },
  "idempotencyKey": "example-action-key-1"
}
```

```json
{
  "data": {
    "addDocument": {
      "document": {
        "id": "ca15f911-d016-47da-8a30-000000000004",
        "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
        "sourceAssetId": "ca15f911-d016-47da-8a30-000000000003",
        "name": "Internship Agreement.pdf",
        "pageCount": 1,
        "sourceAsset": {
          "id": "ca15f911-d016-47da-8a30-000000000003",
          "originalFilename": "Internship Agreement.pdf",
          "mimeType": "application/pdf",
          "sizeBytes": "32851",
          "checksum": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          "verifiedAt": "2026-12-08T08:00:00.000Z"
        },
        "fields": [
          {
            "id": "ca15f911-d016-47da-8a30-000000000007",
            "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
            "documentId": "ca15f911-d016-47da-8a30-000000000004",
            "recipientId": "ca15f911-d016-47da-8a30-000000000005",
            "type": "SIGNATURE",
            "label": "HR signature",
            "placeholder": null,
            "pageNumber": 1,
            "x": 0.1,
            "y": 0.55,
            "width": 0.3,
            "height": 0.08,
            "required": true,
            "readOnly": false,
            "valueSource": "MANUAL",
            "configuration": null,
            "radioGroupId": null,
            "createdAt": "2026-12-08T08:00:00.000Z",
            "updatedAt": "2026-12-08T08:00:00.000Z"
          }
        ],
        "createdAt": "2026-12-08T08:00:00.000Z",
        "updatedAt": "2026-12-08T08:00:00.000Z"
      },
      "configurationVersion": 2
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "addDocument"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/documents/document.schema.ts:52](../../../src/modules/documents/document.schema.ts#L52) · [modules/documents/document.resolvers.ts:24](../../../src/modules/documents/document.resolvers.ts#L24) · [modules/documents/document.mapper.ts](../../../src/modules/documents/document.mapper.ts) · [modules/documents/document.service.ts](../../../src/modules/documents/document.service.ts) · [modules/documents/document.validation.ts](../../../src/modules/documents/document.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/documents/document.service.test.ts](../../../src/modules/documents/document.service.test.ts) · [modules/documents/document.validation.test.ts](../../../src/modules/documents/document.validation.test.ts)

<a id="gql-document"></a>

### API-20 · query document

**SOURCE_VERIFIED** · Owner bearer. Load the current working document metadata when reopening preparation. [10. Documents](#10-documents)

Result [`EnvelopeDocument`](#model-envelopedocument). REST counterpart [in Appendix A](#rest-document).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
query Document($envelopeId: ID!) {
  document(envelopeId: $envelopeId) {
    id
    envelopeId
    sourceAssetId
    name
    pageCount
    sourceAsset {
      id
      originalFilename
      mimeType
      sizeBytes
      checksum
      verifiedAt
    }
    fields {
      id
      envelopeId
      documentId
      recipientId
      type
      label
      placeholder
      pageNumber
      x
      y
      width
      height
      required
      readOnly
      valueSource
      configuration
      radioGroupId
      createdAt
      updatedAt
    }
    createdAt
    updatedAt
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001"
}
```

```json
{
  "data": {
    "document": {
      "id": "ca15f911-d016-47da-8a30-000000000004",
      "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
      "sourceAssetId": "ca15f911-d016-47da-8a30-000000000003",
      "name": "Internship Agreement.pdf",
      "pageCount": 1,
      "sourceAsset": {
        "id": "ca15f911-d016-47da-8a30-000000000003",
        "originalFilename": "Internship Agreement.pdf",
        "mimeType": "application/pdf",
        "sizeBytes": "32851",
        "checksum": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "verifiedAt": "2026-12-08T08:00:00.000Z"
      },
      "fields": [
        {
          "id": "ca15f911-d016-47da-8a30-000000000007",
          "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
          "documentId": "ca15f911-d016-47da-8a30-000000000004",
          "recipientId": "ca15f911-d016-47da-8a30-000000000005",
          "type": "SIGNATURE",
          "label": "HR signature",
          "placeholder": null,
          "pageNumber": 1,
          "x": 0.1,
          "y": 0.55,
          "width": 0.3,
          "height": 0.08,
          "required": true,
          "readOnly": false,
          "valueSource": "MANUAL",
          "configuration": null,
          "radioGroupId": null,
          "createdAt": "2026-12-08T08:00:00.000Z",
          "updatedAt": "2026-12-08T08:00:00.000Z"
        }
      ],
      "createdAt": "2026-12-08T08:00:00.000Z",
      "updatedAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "document"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/documents/document.schema.ts:24](../../../src/modules/documents/document.schema.ts#L24) · [modules/documents/document.resolvers.ts:14](../../../src/modules/documents/document.resolvers.ts#L14) · [modules/documents/document.mapper.ts](../../../src/modules/documents/document.mapper.ts) · [modules/documents/document.service.ts](../../../src/modules/documents/document.service.ts) · [modules/documents/document.validation.ts](../../../src/modules/documents/document.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/documents/document.service.test.ts](../../../src/modules/documents/document.service.test.ts) · [modules/documents/document.validation.test.ts](../../../src/modules/documents/document.validation.test.ts)

<a id="gql-updatedocument"></a>

### API-21 · mutation updateDocument

**SOURCE_VERIFIED** · Owner bearer. Rename the working document and refresh detail. [10. Documents](#10-documents)

Use the owned working configuration. Required ownership, resource and version checks apply.

Result [`DocumentMutationResult!`](#model-documentmutationresult). REST counterpart [in Appendix A](#rest-updatedocument).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `input` | [`UpdateDocumentInput!`](#model-updatedocumentinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation UpdateDocument($envelopeId: ID!, $input: UpdateDocumentInput!) {
  updateDocument(envelopeId: $envelopeId, input: $input) {
    document {
      id
      envelopeId
      sourceAssetId
      name
      pageCount
      sourceAsset {
        id
        originalFilename
        mimeType
        sizeBytes
        checksum
        verifiedAt
      }
      fields {
        id
        envelopeId
        documentId
        recipientId
        type
        label
        placeholder
        pageNumber
        x
        y
        width
        height
        required
        readOnly
        valueSource
        configuration
        radioGroupId
        createdAt
        updatedAt
      }
      createdAt
      updatedAt
    }
    configurationVersion
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "input": {
    "name": "Internship Agreement – reviewed.pdf"
  }
}
```

```json
{
  "data": {
    "updateDocument": {
      "document": {
        "id": "ca15f911-d016-47da-8a30-000000000004",
        "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
        "sourceAssetId": "ca15f911-d016-47da-8a30-000000000003",
        "name": "Internship Agreement.pdf",
        "pageCount": 1,
        "sourceAsset": {
          "id": "ca15f911-d016-47da-8a30-000000000003",
          "originalFilename": "Internship Agreement.pdf",
          "mimeType": "application/pdf",
          "sizeBytes": "32851",
          "checksum": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          "verifiedAt": "2026-12-08T08:00:00.000Z"
        },
        "fields": [
          {
            "id": "ca15f911-d016-47da-8a30-000000000007",
            "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
            "documentId": "ca15f911-d016-47da-8a30-000000000004",
            "recipientId": "ca15f911-d016-47da-8a30-000000000005",
            "type": "SIGNATURE",
            "label": "HR signature",
            "placeholder": null,
            "pageNumber": 1,
            "x": 0.1,
            "y": 0.55,
            "width": 0.3,
            "height": 0.08,
            "required": true,
            "readOnly": false,
            "valueSource": "MANUAL",
            "configuration": null,
            "radioGroupId": null,
            "createdAt": "2026-12-08T08:00:00.000Z",
            "updatedAt": "2026-12-08T08:00:00.000Z"
          }
        ],
        "createdAt": "2026-12-08T08:00:00.000Z",
        "updatedAt": "2026-12-08T08:00:00.000Z"
      },
      "configurationVersion": 2
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "updateDocument"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/documents/document.schema.ts:57](../../../src/modules/documents/document.schema.ts#L57) · [modules/documents/document.resolvers.ts:41](../../../src/modules/documents/document.resolvers.ts#L41) · [modules/documents/document.mapper.ts](../../../src/modules/documents/document.mapper.ts) · [modules/documents/document.service.ts](../../../src/modules/documents/document.service.ts) · [modules/documents/document.validation.ts](../../../src/modules/documents/document.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/documents/document.service.test.ts](../../../src/modules/documents/document.service.test.ts) · [modules/documents/document.validation.test.ts](../../../src/modules/documents/document.validation.test.ts)

<a id="gql-replacedocument"></a>

### API-22 · mutation replaceDocument

**SOURCE_VERIFIED** · Owner bearer. Replace the working source only after verification and explicit field clearing when required. [10. Documents](#10-documents)

Use the owned working configuration. Required ownership, resource and version checks apply.

Result [`DocumentMutationResult!`](#model-documentmutationresult). REST counterpart [in Appendix A](#rest-replacedocument).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `input` | [`ReplaceDocumentInput!`](#model-replacedocumentinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation ReplaceDocument($envelopeId: ID!, $input: ReplaceDocumentInput!) {
  replaceDocument(envelopeId: $envelopeId, input: $input) {
    document {
      id
      envelopeId
      sourceAssetId
      name
      pageCount
      sourceAsset {
        id
        originalFilename
        mimeType
        sizeBytes
        checksum
        verifiedAt
      }
      fields {
        id
        envelopeId
        documentId
        recipientId
        type
        label
        placeholder
        pageNumber
        x
        y
        width
        height
        required
        readOnly
        valueSource
        configuration
        radioGroupId
        createdAt
        updatedAt
      }
      createdAt
      updatedAt
    }
    configurationVersion
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "input": {
    "assetId": "ca15f911-d016-47da-8a30-000000000006",
    "expectedConfigurationVersion": 3,
    "clearExistingFields": false
  }
}
```

```json
{
  "data": {
    "replaceDocument": {
      "document": {
        "id": "ca15f911-d016-47da-8a30-000000000004",
        "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
        "sourceAssetId": "ca15f911-d016-47da-8a30-000000000003",
        "name": "Internship Agreement.pdf",
        "pageCount": 1,
        "sourceAsset": {
          "id": "ca15f911-d016-47da-8a30-000000000003",
          "originalFilename": "Internship Agreement.pdf",
          "mimeType": "application/pdf",
          "sizeBytes": "32851",
          "checksum": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          "verifiedAt": "2026-12-08T08:00:00.000Z"
        },
        "fields": [
          {
            "id": "ca15f911-d016-47da-8a30-000000000007",
            "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
            "documentId": "ca15f911-d016-47da-8a30-000000000004",
            "recipientId": "ca15f911-d016-47da-8a30-000000000005",
            "type": "SIGNATURE",
            "label": "HR signature",
            "placeholder": null,
            "pageNumber": 1,
            "x": 0.1,
            "y": 0.55,
            "width": 0.3,
            "height": 0.08,
            "required": true,
            "readOnly": false,
            "valueSource": "MANUAL",
            "configuration": null,
            "radioGroupId": null,
            "createdAt": "2026-12-08T08:00:00.000Z",
            "updatedAt": "2026-12-08T08:00:00.000Z"
          }
        ],
        "createdAt": "2026-12-08T08:00:00.000Z",
        "updatedAt": "2026-12-08T08:00:00.000Z"
      },
      "configurationVersion": 2
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "replaceDocument"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/documents/document.schema.ts:58](../../../src/modules/documents/document.schema.ts#L58) · [modules/documents/document.resolvers.ts:57](../../../src/modules/documents/document.resolvers.ts#L57) · [modules/documents/document.mapper.ts](../../../src/modules/documents/document.mapper.ts) · [modules/documents/document.service.ts](../../../src/modules/documents/document.service.ts) · [modules/documents/document.validation.ts](../../../src/modules/documents/document.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/documents/document.service.test.ts](../../../src/modules/documents/document.service.test.ts) · [modules/documents/document.validation.test.ts](../../../src/modules/documents/document.validation.test.ts)

<a id="gql-removedocument"></a>

### API-23 · mutation removeDocument

**SOURCE_VERIFIED** · Owner bearer. Remove the working document after confirming required field clearing. [10. Documents](#10-documents)

Use the owned working configuration. Required ownership, resource and version checks apply.

Result [`DocumentMutationResult!`](#model-documentmutationresult). REST counterpart [in Appendix A](#rest-removedocument).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `input` | [`RemoveDocumentInput`](#model-removedocumentinput) | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation RemoveDocument($envelopeId: ID!, $input: RemoveDocumentInput) {
  removeDocument(envelopeId: $envelopeId, input: $input) {
    document {
      id
      envelopeId
      sourceAssetId
      name
      pageCount
      sourceAsset {
        id
        originalFilename
        mimeType
        sizeBytes
        checksum
        verifiedAt
      }
      fields {
        id
        envelopeId
        documentId
        recipientId
        type
        label
        placeholder
        pageNumber
        x
        y
        width
        height
        required
        readOnly
        valueSource
        configuration
        radioGroupId
        createdAt
        updatedAt
      }
      createdAt
      updatedAt
    }
    configurationVersion
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "input": {
    "clearExistingFields": false
  }
}
```

```json
{
  "data": {
    "removeDocument": {
      "document": null,
      "configurationVersion": 10
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "removeDocument"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/documents/document.schema.ts:59](../../../src/modules/documents/document.schema.ts#L59) · [modules/documents/document.resolvers.ts:73](../../../src/modules/documents/document.resolvers.ts#L73) · [modules/documents/document.mapper.ts](../../../src/modules/documents/document.mapper.ts) · [modules/documents/document.service.ts](../../../src/modules/documents/document.service.ts) · [modules/documents/document.validation.ts](../../../src/modules/documents/document.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/documents/document.service.test.ts](../../../src/modules/documents/document.service.test.ts) · [modules/documents/document.validation.test.ts](../../../src/modules/documents/document.validation.test.ts)

<a id="gql-addrecipient"></a>

### API-24 · mutation addRecipient

**SOURCE_VERIFIED** · Owner bearer. Create a working recipient before assigning fields. Reload settings, recipients and versions. [11. Recipients](#11-recipients)

Use the owned working configuration. Required ownership, resource and version checks apply.

Result [`RecipientMutationResult!`](#model-recipientmutationresult). REST counterpart [in Appendix A](#rest-addrecipient).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `input` | [`AddRecipientInput!`](#model-addrecipientinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `idempotencyKey` | `String!` | Yes | No | — | Stable key for one logical action. See §9. |

```graphql
mutation AddRecipient($envelopeId: ID!, $input: AddRecipientInput!, $idempotencyKey: String!) {
  addRecipient(
    envelopeId: $envelopeId
    input: $input
    idempotencyKey: $idempotencyKey
  ) {
    recipient {
      id
      envelopeId
      name
      email
      phone
      company
      jobTitle
      role
      signingOrder
      status
      viewedAt
      signedAt
      declinedAt
      createdAt
      updatedAt
    }
    configurationVersion
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "input": {
    "name": "Maya Chen",
    "email": "amina.noor@example.test",
    "role": "SIGNER"
  },
  "idempotencyKey": "example-action-key-1"
}
```

```json
{
  "data": {
    "addRecipient": {
      "recipient": {
        "id": "ca15f911-d016-47da-8a30-000000000005",
        "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
        "name": "Maya Chen",
        "email": "maya.chen@example.test",
        "phone": null,
        "company": null,
        "jobTitle": null,
        "role": "SIGNER",
        "signingOrder": 1,
        "status": "PENDING",
        "viewedAt": null,
        "signedAt": null,
        "declinedAt": null,
        "createdAt": "2026-12-08T08:00:00.000Z",
        "updatedAt": "2026-12-08T08:00:00.000Z"
      },
      "configurationVersion": 3
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "addRecipient"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/recipients/recipient.schema.ts:85](../../../src/modules/recipients/recipient.schema.ts#L85) · [modules/recipients/recipient.resolvers.ts:37](../../../src/modules/recipients/recipient.resolvers.ts#L37) · [modules/recipients/recipient.mapper.ts](../../../src/modules/recipients/recipient.mapper.ts) · [modules/recipients/recipient.service.ts](../../../src/modules/recipients/recipient.service.ts) · [modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts)

<a id="gql-recipients"></a>

### API-25 · query recipients

**SOURCE_VERIFIED** · Owner bearer. undefined [11. Recipients](#11-recipients)

Result [`[EnvelopeRecipient!]!`](#model-enveloperecipient). REST counterpart [in Appendix A](#rest-recipients).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
query Recipients($envelopeId: ID!) {
  recipients(envelopeId: $envelopeId) {
    id
    envelopeId
    name
    email
    phone
    company
    jobTitle
    role
    signingOrder
    status
    viewedAt
    signedAt
    declinedAt
    createdAt
    updatedAt
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001"
}
```

```json
{
  "data": {
    "recipients": [
      {
        "id": "ca15f911-d016-47da-8a30-000000000005",
        "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
        "name": "Maya Chen",
        "email": "maya.chen@example.test",
        "phone": null,
        "company": null,
        "jobTitle": null,
        "role": "SIGNER",
        "signingOrder": 1,
        "status": "PENDING",
        "viewedAt": null,
        "signedAt": null,
        "declinedAt": null,
        "createdAt": "2026-12-08T08:00:00.000Z",
        "updatedAt": "2026-12-08T08:00:00.000Z"
      }
    ]
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "recipients"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/recipients/recipient.schema.ts:44](../../../src/modules/recipients/recipient.schema.ts#L44) · [modules/recipients/recipient.resolvers.ts:15](../../../src/modules/recipients/recipient.resolvers.ts#L15) · [modules/recipients/recipient.mapper.ts](../../../src/modules/recipients/recipient.mapper.ts) · [modules/recipients/recipient.service.ts](../../../src/modules/recipients/recipient.service.ts) · [modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts)

<a id="gql-updatesigningorder"></a>

### API-26 · mutation updateSigningOrder

**SOURCE_VERIFIED** · Owner bearer. Persist the full sequential order or parallel mode using the current version. [11. Recipients](#11-recipients)

Use the owned working configuration. Required ownership, resource and version checks apply.

Result [`SigningOrderResult!`](#model-signingorderresult). REST counterpart [in Appendix A](#rest-updatesigningorder).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `input` | [`UpdateSigningOrderInput!`](#model-updatesigningorderinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation UpdateSigningOrder($envelopeId: ID!, $input: UpdateSigningOrderInput!) {
  updateSigningOrder(envelopeId: $envelopeId, input: $input) {
    signingMode
    configurationVersion
    recipients {
      id
      envelopeId
      name
      email
      phone
      company
      jobTitle
      role
      signingOrder
      status
      viewedAt
      signedAt
      declinedAt
      createdAt
      updatedAt
    }
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "input": {
    "signingMode": "SEQUENTIAL",
    "recipientIds": [
      "ca15f911-d016-47da-8a30-000000000011",
      "ca15f911-d016-47da-8a30-000000000012"
    ],
    "expectedConfigurationVersion": 3
  }
}
```

```json
{
  "data": {
    "updateSigningOrder": {
      "signingMode": "SEQUENTIAL",
      "configurationVersion": 5,
      "recipients": [
        {
          "id": "ca15f911-d016-47da-8a30-000000000005",
          "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
          "name": "Maya Chen",
          "email": "maya.chen@example.test",
          "phone": null,
          "company": null,
          "jobTitle": null,
          "role": "SIGNER",
          "signingOrder": 1,
          "status": "PENDING",
          "viewedAt": null,
          "signedAt": null,
          "declinedAt": null,
          "createdAt": "2026-12-08T08:00:00.000Z",
          "updatedAt": "2026-12-08T08:00:00.000Z"
        },
        {
          "id": "ca15f911-d016-47da-8a30-000000000006",
          "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
          "name": "Eli Morgan",
          "email": "eli.morgan@example.test",
          "phone": null,
          "company": null,
          "jobTitle": null,
          "role": "SIGNER",
          "signingOrder": 2,
          "status": "PENDING",
          "viewedAt": null,
          "signedAt": null,
          "declinedAt": null,
          "createdAt": "2026-12-08T08:00:00.000Z",
          "updatedAt": "2026-12-08T08:00:00.000Z"
        }
      ]
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "updateSigningOrder"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/recipients/recipient.schema.ts:100](../../../src/modules/recipients/recipient.schema.ts#L100) · [modules/recipients/recipient.resolvers.ts:88](../../../src/modules/recipients/recipient.resolvers.ts#L88) · [modules/recipients/recipient.mapper.ts](../../../src/modules/recipients/recipient.mapper.ts) · [modules/recipients/recipient.service.ts](../../../src/modules/recipients/recipient.service.ts) · [modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts)

<a id="gql-recipient"></a>

### API-27 · query recipient

**SOURCE_VERIFIED** · Owner bearer. undefined [11. Recipients](#11-recipients)

Result [`EnvelopeRecipient!`](#model-enveloperecipient). REST counterpart [in Appendix A](#rest-recipient).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `recipientId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
query Recipient($envelopeId: ID!, $recipientId: ID!) {
  recipient(envelopeId: $envelopeId, recipientId: $recipientId) {
    id
    envelopeId
    name
    email
    phone
    company
    jobTitle
    role
    signingOrder
    status
    viewedAt
    signedAt
    declinedAt
    createdAt
    updatedAt
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "recipientId": "ca15f911-d016-47da-8a30-000000000011"
}
```

```json
{
  "data": {
    "recipient": {
      "id": "ca15f911-d016-47da-8a30-000000000005",
      "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
      "name": "Maya Chen",
      "email": "maya.chen@example.test",
      "phone": null,
      "company": null,
      "jobTitle": null,
      "role": "SIGNER",
      "signingOrder": 1,
      "status": "PENDING",
      "viewedAt": null,
      "signedAt": null,
      "declinedAt": null,
      "createdAt": "2026-12-08T08:00:00.000Z",
      "updatedAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "recipient"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/recipients/recipient.schema.ts:37](../../../src/modules/recipients/recipient.schema.ts#L37) · [modules/recipients/recipient.resolvers.ts:23](../../../src/modules/recipients/recipient.resolvers.ts#L23) · [modules/recipients/recipient.mapper.ts](../../../src/modules/recipients/recipient.mapper.ts) · [modules/recipients/recipient.service.ts](../../../src/modules/recipients/recipient.service.ts) · [modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts)

<a id="gql-updaterecipient"></a>

### API-28 · mutation updateRecipient

**SOURCE_VERIFIED** · Owner bearer. Apply a working recipient patch and any required clear-fields confirmation. [11. Recipients](#11-recipients)

Use the owned working configuration. Required ownership, resource and version checks apply.

Result [`RecipientMutationResult!`](#model-recipientmutationresult). REST counterpart [in Appendix A](#rest-updaterecipient).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `recipientId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `input` | [`UpdateRecipientInput!`](#model-updaterecipientinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation UpdateRecipient($envelopeId: ID!, $recipientId: ID!, $input: UpdateRecipientInput!) {
  updateRecipient(
    envelopeId: $envelopeId
    recipientId: $recipientId
    input: $input
  ) {
    recipient {
      id
      envelopeId
      name
      email
      phone
      company
      jobTitle
      role
      signingOrder
      status
      viewedAt
      signedAt
      declinedAt
      createdAt
      updatedAt
    }
    configurationVersion
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "recipientId": "ca15f911-d016-47da-8a30-000000000011",
  "input": {
    "jobTitle": "HR Manager"
  }
}
```

```json
{
  "data": {
    "updateRecipient": {
      "recipient": {
        "id": "ca15f911-d016-47da-8a30-000000000005",
        "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
        "name": "Maya Chen",
        "email": "maya.chen@example.test",
        "phone": null,
        "company": null,
        "jobTitle": null,
        "role": "SIGNER",
        "signingOrder": 1,
        "status": "PENDING",
        "viewedAt": null,
        "signedAt": null,
        "declinedAt": null,
        "createdAt": "2026-12-08T08:00:00.000Z",
        "updatedAt": "2026-12-08T08:00:00.000Z"
      },
      "configurationVersion": 3
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "updateRecipient"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/recipients/recipient.schema.ts:90](../../../src/modules/recipients/recipient.schema.ts#L90) · [modules/recipients/recipient.resolvers.ts:54](../../../src/modules/recipients/recipient.resolvers.ts#L54) · [modules/recipients/recipient.mapper.ts](../../../src/modules/recipients/recipient.mapper.ts) · [modules/recipients/recipient.service.ts](../../../src/modules/recipients/recipient.service.ts) · [modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts)

<a id="gql-removerecipient"></a>

### API-29 · mutation removeRecipient

**SOURCE_VERIFIED** · Owner bearer. Confirm removal and explicitly clear or reassign working fields first. [11. Recipients](#11-recipients)

Use the owned working configuration. Required ownership, resource and version checks apply.

Result [`RecipientMutationResult!`](#model-recipientmutationresult). REST counterpart [in Appendix A](#rest-removerecipient).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `recipientId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `input` | [`RemoveRecipientInput`](#model-removerecipientinput) | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation RemoveRecipient($envelopeId: ID!, $recipientId: ID!, $input: RemoveRecipientInput) {
  removeRecipient(
    envelopeId: $envelopeId
    recipientId: $recipientId
    input: $input
  ) {
    recipient {
      id
      envelopeId
      name
      email
      phone
      company
      jobTitle
      role
      signingOrder
      status
      viewedAt
      signedAt
      declinedAt
      createdAt
      updatedAt
    }
    configurationVersion
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "recipientId": "ca15f911-d016-47da-8a30-000000000011",
  "input": {
    "clearAssignedFields": false
  }
}
```

```json
{
  "data": {
    "removeRecipient": {
      "recipient": null,
      "configurationVersion": 10
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "removeRecipient"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/recipients/recipient.schema.ts:95](../../../src/modules/recipients/recipient.schema.ts#L95) · [modules/recipients/recipient.resolvers.ts:71](../../../src/modules/recipients/recipient.resolvers.ts#L71) · [modules/recipients/recipient.mapper.ts](../../../src/modules/recipients/recipient.mapper.ts) · [modules/recipients/recipient.service.ts](../../../src/modules/recipients/recipient.service.ts) · [modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts)

<a id="gql-fields"></a>

### API-30 · query fields

**SOURCE_VERIFIED** · Owner bearer. Load canonical current working fields when opening or rebasing preparation. [13. Fields](#13-fields)

Result [`[DocumentField!]!`](#model-documentfield). REST counterpart [in Appendix A](#rest-fields).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
query Fields($envelopeId: ID!) {
  fields(envelopeId: $envelopeId) {
    id
    envelopeId
    documentId
    recipientId
    type
    label
    placeholder
    pageNumber
    x
    y
    width
    height
    required
    readOnly
    valueSource
    configuration
    radioGroupId
    createdAt
    updatedAt
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001"
}
```

```json
{
  "data": {
    "fields": [
      {
        "id": "ca15f911-d016-47da-8a30-000000000007",
        "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
        "documentId": "ca15f911-d016-47da-8a30-000000000004",
        "recipientId": "ca15f911-d016-47da-8a30-000000000005",
        "type": "SIGNATURE",
        "label": "HR signature",
        "placeholder": null,
        "pageNumber": 1,
        "x": 0.1,
        "y": 0.55,
        "width": 0.3,
        "height": 0.08,
        "required": true,
        "readOnly": false,
        "valueSource": "MANUAL",
        "configuration": null,
        "radioGroupId": null,
        "createdAt": "2026-12-08T08:00:00.000Z",
        "updatedAt": "2026-12-08T08:00:00.000Z"
      }
    ]
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "fields"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/fields/field.schema.ts:49](../../../src/modules/fields/field.schema.ts#L49) · [modules/fields/field.resolvers.ts:23](../../../src/modules/fields/field.resolvers.ts#L23) · [modules/fields/field.mapper.ts](../../../src/modules/fields/field.mapper.ts) · [modules/fields/field.service.ts](../../../src/modules/fields/field.service.ts) · [modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/fields/field.service.test.ts](../../../src/modules/fields/field.service.test.ts) · [modules/fields/field.validation.test.ts](../../../src/modules/fields/field.validation.test.ts)

<a id="gql-addfield"></a>

### API-31 · mutation addField

**SOURCE_VERIFIED** · Owner bearer. Create one working field after attaching a PDF and adding its recipient. [13. Fields](#13-fields)

Use the owned working configuration. Required ownership, resource and version checks apply.

Result [`FieldMutationResult!`](#model-fieldmutationresult). REST counterpart [in Appendix A](#rest-addfield).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `input` | [`DocumentFieldInput!`](#model-documentfieldinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `idempotencyKey` | `String!` | Yes | No | — | Stable key for one logical action. See §9. |

```graphql
mutation AddField($envelopeId: ID!, $input: DocumentFieldInput!, $idempotencyKey: String!) {
  addField(
    envelopeId: $envelopeId
    input: $input
    idempotencyKey: $idempotencyKey
  ) {
    fields {
      id
      envelopeId
      documentId
      recipientId
      type
      label
      placeholder
      pageNumber
      x
      y
      width
      height
      required
      readOnly
      valueSource
      configuration
      radioGroupId
      createdAt
      updatedAt
    }
    structuralVersion
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "input": {
    "recipientId": "ca15f911-d016-47da-8a30-000000000011",
    "type": "SIGNATURE",
    "label": "HR signature",
    "pageNumber": 1,
    "x": 0.1,
    "y": 0.55,
    "width": 0.3,
    "height": 0.08,
    "required": true
  },
  "idempotencyKey": "example-action-key-1"
}
```

```json
{
  "data": {
    "addField": {
      "fields": [
        {
          "id": "ca15f911-d016-47da-8a30-000000000007",
          "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
          "documentId": "ca15f911-d016-47da-8a30-000000000004",
          "recipientId": "ca15f911-d016-47da-8a30-000000000005",
          "type": "SIGNATURE",
          "label": "HR signature",
          "placeholder": null,
          "pageNumber": 1,
          "x": 0.1,
          "y": 0.55,
          "width": 0.3,
          "height": 0.08,
          "required": true,
          "readOnly": false,
          "valueSource": "MANUAL",
          "configuration": null,
          "radioGroupId": null,
          "createdAt": "2026-12-08T08:00:00.000Z",
          "updatedAt": "2026-12-08T08:00:00.000Z"
        }
      ],
      "structuralVersion": 2
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "addField"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/fields/field.schema.ts:98](../../../src/modules/fields/field.schema.ts#L98) · [modules/fields/field.resolvers.ts:41](../../../src/modules/fields/field.resolvers.ts#L41) · [modules/fields/field.mapper.ts](../../../src/modules/fields/field.mapper.ts) · [modules/fields/field.service.ts](../../../src/modules/fields/field.service.ts) · [modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/fields/field.service.test.ts](../../../src/modules/fields/field.service.test.ts) · [modules/fields/field.validation.test.ts](../../../src/modules/fields/field.validation.test.ts)

<a id="gql-savefields"></a>

### API-32 · mutation saveFields

**SOURCE_VERIFIED** · Owner bearer. Atomically drain a frozen optimistic batch with a stable key and expected structural version. [13. Fields](#13-fields)

Use the owned working configuration. Required ownership, resource and version checks apply.

Result [`FieldMutationResult!`](#model-fieldmutationresult). REST counterpart [in Appendix A](#rest-savefields).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `input` | [`SaveDocumentFieldsInput!`](#model-savedocumentfieldsinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `idempotencyKey` | `String!` | Yes | No | — | Stable key for one logical action. See §9. |

```graphql
mutation SaveFields($envelopeId: ID!, $input: SaveDocumentFieldsInput!, $idempotencyKey: String!) {
  saveFields(
    envelopeId: $envelopeId
    input: $input
    idempotencyKey: $idempotencyKey
  ) {
    fields {
      id
      envelopeId
      documentId
      recipientId
      type
      label
      placeholder
      pageNumber
      x
      y
      width
      height
      required
      readOnly
      valueSource
      configuration
      radioGroupId
      createdAt
      updatedAt
    }
    structuralVersion
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "input": {
    "expectedStructuralVersion": 3,
    "operations": [
      {
        "operation": "UPDATE",
        "field": {
          "recipientId": "ca15f911-d016-47da-8a30-000000000011",
          "type": "SIGNATURE",
          "label": "HR signature",
          "pageNumber": 1,
          "x": 0.1,
          "y": 0.57,
          "width": 0.3,
          "height": 0.08,
          "required": true,
          "id": "ca15f911-d016-47da-8a30-000000000041"
        }
      },
      {
        "operation": "UPDATE",
        "field": {
          "recipientId": "ca15f911-d016-47da-8a30-000000000012",
          "type": "SIGNATURE",
          "label": "Intern signature",
          "pageNumber": 1,
          "x": 0.1,
          "y": 0.74,
          "width": 0.3,
          "height": 0.08,
          "required": true,
          "id": "ca15f911-d016-47da-8a30-000000000042"
        }
      },
      {
        "operation": "CREATE",
        "field": {
          "recipientId": "ca15f911-d016-47da-8a30-000000000012",
          "type": "FULL_NAME",
          "label": "Intern full name",
          "pageNumber": 1,
          "x": 0.1,
          "y": 0.34,
          "width": 0.3,
          "height": 0.08,
          "required": true
        }
      },
      {
        "operation": "CREATE",
        "field": {
          "recipientId": "ca15f911-d016-47da-8a30-000000000012",
          "type": "DATE_SIGNED",
          "label": "Intern signing date",
          "pageNumber": 1,
          "x": 0.1,
          "y": 0.84,
          "width": 0.3,
          "height": 0.08,
          "required": true,
          "readOnly": true,
          "valueSource": "SYSTEM"
        }
      }
    ]
  },
  "idempotencyKey": "example-action-key-1"
}
```

```json
{
  "data": {
    "saveFields": {
      "fields": [
        {
          "id": "ca15f911-d016-47da-8a30-000000000007",
          "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
          "documentId": "ca15f911-d016-47da-8a30-000000000004",
          "recipientId": "ca15f911-d016-47da-8a30-000000000005",
          "type": "SIGNATURE",
          "label": "HR signature",
          "placeholder": null,
          "pageNumber": 1,
          "x": 0.1,
          "y": 0.57,
          "width": 0.3,
          "height": 0.08,
          "required": true,
          "readOnly": false,
          "valueSource": "MANUAL",
          "configuration": null,
          "radioGroupId": null,
          "createdAt": "2026-12-08T08:00:00.000Z",
          "updatedAt": "2026-12-08T08:00:00.000Z"
        },
        {
          "id": "ca15f911-d016-47da-8a30-000000000008",
          "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
          "documentId": "ca15f911-d016-47da-8a30-000000000004",
          "recipientId": "ca15f911-d016-47da-8a30-000000000006",
          "type": "SIGNATURE",
          "label": "Intern signature",
          "placeholder": null,
          "pageNumber": 1,
          "x": 0.1,
          "y": 0.74,
          "width": 0.3,
          "height": 0.08,
          "required": true,
          "readOnly": false,
          "valueSource": "MANUAL",
          "configuration": null,
          "radioGroupId": null,
          "createdAt": "2026-12-08T08:00:00.000Z",
          "updatedAt": "2026-12-08T08:00:00.000Z"
        },
        {
          "id": "ca15f911-d016-47da-8a30-000000000017",
          "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
          "documentId": "ca15f911-d016-47da-8a30-000000000004",
          "recipientId": "ca15f911-d016-47da-8a30-000000000006",
          "type": "FULL_NAME",
          "label": "Intern full name",
          "placeholder": null,
          "pageNumber": 1,
          "x": 0.1,
          "y": 0.34,
          "width": 0.3,
          "height": 0.08,
          "required": true,
          "readOnly": false,
          "valueSource": "MANUAL",
          "configuration": null,
          "radioGroupId": null,
          "createdAt": "2026-12-08T08:00:00.000Z",
          "updatedAt": "2026-12-08T08:00:00.000Z"
        },
        {
          "id": "ca15f911-d016-47da-8a30-000000000018",
          "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
          "documentId": "ca15f911-d016-47da-8a30-000000000004",
          "recipientId": "ca15f911-d016-47da-8a30-000000000006",
          "type": "DATE_SIGNED",
          "label": "Intern signing date",
          "placeholder": null,
          "pageNumber": 1,
          "x": 0.1,
          "y": 0.84,
          "width": 0.3,
          "height": 0.08,
          "required": true,
          "readOnly": true,
          "valueSource": "SYSTEM",
          "configuration": null,
          "radioGroupId": null,
          "createdAt": "2026-12-08T08:00:00.000Z",
          "updatedAt": "2026-12-08T08:00:00.000Z"
        }
      ],
      "structuralVersion": 4
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "saveFields"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/fields/field.schema.ts:101](../../../src/modules/fields/field.schema.ts#L101) · [modules/fields/field.resolvers.ts:85](../../../src/modules/fields/field.resolvers.ts#L85) · [modules/fields/field.mapper.ts](../../../src/modules/fields/field.mapper.ts) · [modules/fields/field.service.ts](../../../src/modules/fields/field.service.ts) · [modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/fields/field.service.test.ts](../../../src/modules/fields/field.service.test.ts) · [modules/fields/field.validation.test.ts](../../../src/modules/fields/field.validation.test.ts)

<a id="gql-field"></a>

### API-33 · query field

**SOURCE_VERIFIED** · Owner bearer. Load an individual working field by ID for property inspection. [13. Fields](#13-fields)

Result [`DocumentField!`](#model-documentfield). REST counterpart [in Appendix A](#rest-field).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `fieldId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
query Field($envelopeId: ID!, $fieldId: ID!) {
  field(envelopeId: $envelopeId, fieldId: $fieldId) {
    id
    envelopeId
    documentId
    recipientId
    type
    label
    placeholder
    pageNumber
    x
    y
    width
    height
    required
    readOnly
    valueSource
    configuration
    radioGroupId
    createdAt
    updatedAt
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "fieldId": "ca15f911-d016-47da-8a30-000000000041"
}
```

```json
{
  "data": {
    "field": {
      "id": "ca15f911-d016-47da-8a30-000000000007",
      "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
      "documentId": "ca15f911-d016-47da-8a30-000000000004",
      "recipientId": "ca15f911-d016-47da-8a30-000000000005",
      "type": "SIGNATURE",
      "label": "HR signature",
      "placeholder": null,
      "pageNumber": 1,
      "x": 0.1,
      "y": 0.55,
      "width": 0.3,
      "height": 0.08,
      "required": true,
      "readOnly": false,
      "valueSource": "MANUAL",
      "configuration": null,
      "radioGroupId": null,
      "createdAt": "2026-12-08T08:00:00.000Z",
      "updatedAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "field"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/fields/field.schema.ts:94](../../../src/modules/fields/field.schema.ts#L94) · [modules/fields/field.resolvers.ts:31](../../../src/modules/fields/field.resolvers.ts#L31) · [modules/fields/field.mapper.ts](../../../src/modules/fields/field.mapper.ts) · [modules/fields/field.service.ts](../../../src/modules/fields/field.service.ts) · [modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/fields/field.service.test.ts](../../../src/modules/fields/field.service.test.ts) · [modules/fields/field.validation.test.ts](../../../src/modules/fields/field.validation.test.ts)

<a id="gql-updatefield"></a>

### API-34 · mutation updateField

**SOURCE_VERIFIED** · Owner bearer. Patch a working field after checking its current document and assignment. [13. Fields](#13-fields)

Use the owned working configuration. Required ownership, resource and version checks apply.

Result [`FieldMutationResult!`](#model-fieldmutationresult). REST counterpart [in Appendix A](#rest-updatefield).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `fieldId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `input` | [`UpdateDocumentFieldInput!`](#model-updatedocumentfieldinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation UpdateField($envelopeId: ID!, $fieldId: ID!, $input: UpdateDocumentFieldInput!) {
  updateField(envelopeId: $envelopeId, fieldId: $fieldId, input: $input) {
    fields {
      id
      envelopeId
      documentId
      recipientId
      type
      label
      placeholder
      pageNumber
      x
      y
      width
      height
      required
      readOnly
      valueSource
      configuration
      radioGroupId
      createdAt
      updatedAt
    }
    structuralVersion
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "fieldId": "ca15f911-d016-47da-8a30-000000000041",
  "input": {
    "y": 0.57
  }
}
```

```json
{
  "data": {
    "updateField": {
      "fields": [
        {
          "id": "ca15f911-d016-47da-8a30-000000000007",
          "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
          "documentId": "ca15f911-d016-47da-8a30-000000000004",
          "recipientId": "ca15f911-d016-47da-8a30-000000000005",
          "type": "SIGNATURE",
          "label": "HR signature",
          "placeholder": null,
          "pageNumber": 1,
          "x": 0.1,
          "y": 0.55,
          "width": 0.3,
          "height": 0.08,
          "required": true,
          "readOnly": false,
          "valueSource": "MANUAL",
          "configuration": null,
          "radioGroupId": null,
          "createdAt": "2026-12-08T08:00:00.000Z",
          "updatedAt": "2026-12-08T08:00:00.000Z"
        },
        {
          "id": "ca15f911-d016-47da-8a30-000000000008",
          "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
          "documentId": "ca15f911-d016-47da-8a30-000000000004",
          "recipientId": "ca15f911-d016-47da-8a30-000000000006",
          "type": "SIGNATURE",
          "label": "Intern signature",
          "placeholder": null,
          "pageNumber": 1,
          "x": 0.1,
          "y": 0.72,
          "width": 0.3,
          "height": 0.08,
          "required": true,
          "readOnly": false,
          "valueSource": "MANUAL",
          "configuration": null,
          "radioGroupId": null,
          "createdAt": "2026-12-08T08:00:00.000Z",
          "updatedAt": "2026-12-08T08:00:00.000Z"
        }
      ],
      "structuralVersion": 4
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "updateField"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/fields/field.schema.ts:99](../../../src/modules/fields/field.schema.ts#L99) · [modules/fields/field.resolvers.ts:56](../../../src/modules/fields/field.resolvers.ts#L56) · [modules/fields/field.mapper.ts](../../../src/modules/fields/field.mapper.ts) · [modules/fields/field.service.ts](../../../src/modules/fields/field.service.ts) · [modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/fields/field.service.test.ts](../../../src/modules/fields/field.service.test.ts) · [modules/fields/field.validation.test.ts](../../../src/modules/fields/field.validation.test.ts)

<a id="gql-removefield"></a>

### API-35 · mutation removeField

**SOURCE_VERIFIED** · Owner bearer. Delete one working field and reconcile source detail. [13. Fields](#13-fields)

Use the owned working configuration. Required ownership, resource and version checks apply.

Result [`FieldMutationResult!`](#model-fieldmutationresult). REST counterpart [in Appendix A](#rest-removefield).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `fieldId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation RemoveField($envelopeId: ID!, $fieldId: ID!) {
  removeField(envelopeId: $envelopeId, fieldId: $fieldId) {
    fields {
      id
      envelopeId
      documentId
      recipientId
      type
      label
      placeholder
      pageNumber
      x
      y
      width
      height
      required
      readOnly
      valueSource
      configuration
      radioGroupId
      createdAt
      updatedAt
    }
    structuralVersion
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "fieldId": "ca15f911-d016-47da-8a30-000000000041"
}
```

```json
{
  "data": {
    "removeField": {
      "fields": [
        {
          "id": "ca15f911-d016-47da-8a30-000000000008",
          "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
          "documentId": "ca15f911-d016-47da-8a30-000000000004",
          "recipientId": "ca15f911-d016-47da-8a30-000000000006",
          "type": "SIGNATURE",
          "label": "Intern signature",
          "placeholder": null,
          "pageNumber": 1,
          "x": 0.1,
          "y": 0.72,
          "width": 0.3,
          "height": 0.08,
          "required": true,
          "readOnly": false,
          "valueSource": "MANUAL",
          "configuration": null,
          "radioGroupId": null,
          "createdAt": "2026-12-08T08:00:00.000Z",
          "updatedAt": "2026-12-08T08:00:00.000Z"
        }
      ],
      "structuralVersion": 5
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "removeField"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/fields/field.schema.ts:100](../../../src/modules/fields/field.schema.ts#L100) · [modules/fields/field.resolvers.ts:71](../../../src/modules/fields/field.resolvers.ts#L71) · [modules/fields/field.mapper.ts](../../../src/modules/fields/field.mapper.ts) · [modules/fields/field.service.ts](../../../src/modules/fields/field.service.ts) · [modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/fields/field.service.test.ts](../../../src/modules/fields/field.service.test.ts) · [modules/fields/field.validation.test.ts](../../../src/modules/fields/field.validation.test.ts)

<a id="gql-validateenvelope"></a>

### API-36 · mutation validateEnvelope

**SOURCE_VERIFIED** · Owner bearer. Validate the latest working envelope after flushing edits. Show issue codes and affected field or recipient. [17. Revisions](#17-revisions)

Result [`EnvelopeValidationResult!`](#model-envelopevalidationresult). REST counterpart [in Appendix A](#rest-validateenvelope).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation ValidateEnvelope($envelopeId: ID!) {
  validateEnvelope(envelopeId: $envelopeId) {
    valid
    configurationVersion
    structuralVersion
    errors {
      code
      message
      recipientId
      fieldId
    }
    warnings {
      code
      message
      recipientId
      fieldId
    }
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001"
}
```

```json
{
  "data": {
    "validateEnvelope": {
      "valid": true,
      "configurationVersion": 9,
      "structuralVersion": 4,
      "errors": [],
      "warnings": []
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "validateEnvelope"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/revisions/revision.schema.ts:179](../../../src/modules/revisions/revision.schema.ts#L179) · [modules/revisions/revision.resolvers.ts:51](../../../src/modules/revisions/revision.resolvers.ts#L51) · [modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) · [modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts)

<a id="gql-sendenvelope"></a>

### API-37 · mutation sendEnvelope

**SOURCE_VERIFIED** · Owner bearer. Issue a valid first revision and reflect queued invitations. Refetch revisions and activity. [17. Revisions](#17-revisions)

First issuance only, with no current revision. Service guard admits DRAFT or a legacy SENT without an issued revision.

Result [`EnvelopeIssuanceResult!`](#model-envelopeissuanceresult). REST counterpart [in Appendix A](#rest-sendenvelope).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `input` | [`SendEnvelopeInput!`](#model-sendenvelopeinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `idempotencyKey` | `String!` | Yes | No | — | Stable key for one logical action. See §9. |

```graphql
mutation SendEnvelope($envelopeId: ID!, $input: SendEnvelopeInput!, $idempotencyKey: String!) {
  sendEnvelope(
    envelopeId: $envelopeId
    input: $input
    idempotencyKey: $idempotencyKey
  ) {
    success
    envelopeId
    revisionId
    revisionNumber
    status
    configurationVersion
    invitationStatus
    eligibleRecipientCount
    issuedAt
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "input": {
    "expectedConfigurationVersion": 3
  },
  "idempotencyKey": "example-action-key-1"
}
```

```json
{
  "data": {
    "sendEnvelope": {
      "success": true,
      "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
      "revisionId": "ca15f911-d016-47da-8a30-000000000009",
      "revisionNumber": 1,
      "status": "SENT",
      "configurationVersion": 9,
      "invitationStatus": "QUEUED",
      "eligibleRecipientCount": 1,
      "issuedAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "sendEnvelope"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |
| Configuration or required values invalid | 422 | BAD_USER_INPUT | Render the corresponding validation issues. |

[modules/revisions/revision.schema.ts:180](../../../src/modules/revisions/revision.schema.ts#L180) · [modules/revisions/revision.resolvers.ts:59](../../../src/modules/revisions/revision.resolvers.ts#L59) · [modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) · [modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts)

<a id="gql-reissueenvelope"></a>

### API-38 · mutation reissueEnvelope

**SOURCE_VERIFIED** · Owner bearer. After material edits, confirm issuance of a new revision and refresh current IDs and activity. [17. Revisions](#17-revisions)

Current issued revision, valid material change, matching configuration version and confirmation. The reference UI hides it for terminal states.

Result [`EnvelopeIssuanceResult!`](#model-envelopeissuanceresult). REST counterpart [in Appendix A](#rest-reissueenvelope).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `input` | [`ReissueEnvelopeInput!`](#model-reissueenvelopeinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `idempotencyKey` | `String!` | Yes | No | — | Stable key for one logical action. See §9. |

```graphql
mutation ReissueEnvelope($envelopeId: ID!, $input: ReissueEnvelopeInput!, $idempotencyKey: String!) {
  reissueEnvelope(
    envelopeId: $envelopeId
    input: $input
    idempotencyKey: $idempotencyKey
  ) {
    success
    envelopeId
    revisionId
    revisionNumber
    status
    configurationVersion
    invitationStatus
    eligibleRecipientCount
    issuedAt
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "input": {
    "expectedConfigurationVersion": 3,
    "expectedCurrentRevisionId": "ca15f911-d016-47da-8a30-000000000005",
    "reason": "Corrected agreement terms",
    "confirmReissue": true
  },
  "idempotencyKey": "example-action-key-1"
}
```

```json
{
  "data": {
    "reissueEnvelope": {
      "success": true,
      "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
      "revisionId": "ca15f911-d016-47da-8a30-000000000009",
      "revisionNumber": 1,
      "status": "SENT",
      "configurationVersion": 9,
      "invitationStatus": "QUEUED",
      "eligibleRecipientCount": 1,
      "issuedAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "reissueEnvelope"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |
| Configuration or required values invalid | 422 | BAD_USER_INPUT | Render the corresponding validation issues. |

[modules/revisions/revision.schema.ts:181](../../../src/modules/revisions/revision.schema.ts#L181) · [modules/revisions/revision.resolvers.ts:72](../../../src/modules/revisions/revision.resolvers.ts#L72) · [modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) · [modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts)

<a id="gql-enveloperevisions"></a>

### API-39 · query envelopeRevisions

**SOURCE_VERIFIED** · Owner bearer. Page through the immutable issued revisions for the owner. [17. Revisions](#17-revisions)

Result [`EnvelopeRevisionPage!`](#model-enveloperevisionpage). REST counterpart [in Appendix A](#rest-enveloperevisions).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `first` | `Int` | No | Yes in SDL | `20` | Requested page size. Use the endpoint-specific bounds. |
| `after` | `String` | No | Yes in SDL | — | Opaque server cursor for the same filters and ordering. |

```graphql
query EnvelopeRevisions($envelopeId: ID!, $first: Int) {
  envelopeRevisions(envelopeId: $envelopeId, first: $first) {
    items {
      id
      revisionNumber
      configurationVersion
      issuedAt
      contentHash
      snapshotHash
      createdById
      workflowStatus
      isCurrent
    }
    pageInfo {
      hasNextPage
      endCursor
    }
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "first": 20
}
```

```json
{
  "data": {
    "envelopeRevisions": {
      "items": [
        {
          "id": "ca15f911-d016-47da-8a30-000000000009",
          "revisionNumber": 1,
          "configurationVersion": 9,
          "issuedAt": "2026-12-08T08:00:00.000Z",
          "contentHash": "2db2ef5bee230739f96329c75352217e3170acaad4c2dade128f21e688db55df",
          "snapshotHash": "82086d27e9fdd6b9869117f764722c3bedac2f55fea9abb9ee104524d38d5242",
          "createdById": "ca15f911-d016-47da-8a30-000000000002",
          "workflowStatus": "IN_PROGRESS",
          "isCurrent": true
        }
      ],
      "pageInfo": {
        "hasNextPage": false,
        "endCursor": null
      }
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "envelopeRevisions"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/revisions/revision.schema.ts:173](../../../src/modules/revisions/revision.schema.ts#L173) · [modules/revisions/revision.resolvers.ts:17](../../../src/modules/revisions/revision.resolvers.ts#L17) · [modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) · [modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts)

<a id="gql-enveloperevision"></a>

### API-40 · query envelopeRevision

**SOURCE_VERIFIED** · Owner bearer. Load one issued snapshot, recipient states and invitation delivery states. [17. Revisions](#17-revisions)

Result [`EnvelopeRevisionDetail!`](#model-enveloperevisiondetail). REST counterpart [in Appendix A](#rest-enveloperevision).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `revisionId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
query EnvelopeRevision($envelopeId: ID!, $revisionId: ID!) {
  envelopeRevision(envelopeId: $envelopeId, revisionId: $revisionId) {
    id
    envelopeId
    revisionNumber
    configurationVersion
    issuedAt
    reason
    contentHash
    snapshotHash
    snapshot
    workflowStatus
    recipients {
      id
      recipientId
      name
      email
      role
      signingOrder
      status
      invitationEmailStatus
      invitationEmailAcceptedAt
      invitationEmailRetryAt
      invitedAt
      viewedAt
      completedAt
      declinedAt
    }
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "revisionId": "ca15f911-d016-47da-8a30-000000000005"
}
```

```json
{
  "data": {
    "envelopeRevision": {
      "id": "ca15f911-d016-47da-8a30-000000000009",
      "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
      "revisionNumber": 1,
      "configurationVersion": 9,
      "issuedAt": "2026-12-08T08:00:00.000Z",
      "reason": null,
      "contentHash": "2db2ef5bee230739f96329c75352217e3170acaad4c2dade128f21e688db55df",
      "snapshotHash": "82086d27e9fdd6b9869117f764722c3bedac2f55fea9abb9ee104524d38d5242",
      "snapshot": {
        "schemaVersion": 1,
        "revisionNumber": 1,
        "configurationVersion": 9,
        "contentHash": "2db2ef5bee230739f96329c75352217e3170acaad4c2dade128f21e688db55df",
        "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
        "title": "Internship Agreement",
        "subject": "Please sign the internship agreement",
        "message": "Maya and Eli, please review and sign the attached agreement.",
        "signingMode": "SEQUENTIAL",
        "expiresAt": null,
        "document": {
          "id": "ca15f911-d016-47da-8a30-000000000004",
          "assetId": "ca15f911-d016-47da-8a30-000000000003",
          "name": "Internship Agreement.pdf",
          "storageKey": "fixtures/internship-agreement.pdf",
          "checksum": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          "pageCount": 1
        },
        "recipients": [
          {
            "id": "ca15f911-d016-47da-8a30-000000000005",
            "name": "Maya Chen",
            "email": "maya.chen@example.test",
            "role": "SIGNER",
            "signingOrder": 1
          },
          {
            "id": "ca15f911-d016-47da-8a30-000000000006",
            "name": "Eli Morgan",
            "email": "eli.morgan@example.test",
            "role": "SIGNER",
            "signingOrder": 2
          }
        ],
        "fields": [
          {
            "id": "ca15f911-d016-47da-8a30-000000000007",
            "recipientId": "ca15f911-d016-47da-8a30-000000000005",
            "type": "SIGNATURE",
            "label": "HR signature",
            "placeholder": null,
            "pageNumber": 1,
            "x": 0.1,
            "y": 0.57,
            "width": 0.3,
            "height": 0.08,
            "required": true,
            "readOnly": false,
            "valueSource": "MANUAL",
            "configuration": null,
            "radioGroupId": null
          },
          {
            "id": "ca15f911-d016-47da-8a30-000000000008",
            "recipientId": "ca15f911-d016-47da-8a30-000000000006",
            "type": "SIGNATURE",
            "label": "Intern signature",
            "placeholder": null,
            "pageNumber": 1,
            "x": 0.1,
            "y": 0.74,
            "width": 0.3,
            "height": 0.08,
            "required": true,
            "readOnly": false,
            "valueSource": "MANUAL",
            "configuration": null,
            "radioGroupId": null
          },
          {
            "id": "ca15f911-d016-47da-8a30-000000000017",
            "recipientId": "ca15f911-d016-47da-8a30-000000000006",
            "type": "FULL_NAME",
            "label": "Intern full name",
            "placeholder": null,
            "pageNumber": 1,
            "x": 0.1,
            "y": 0.34,
            "width": 0.3,
            "height": 0.08,
            "required": true,
            "readOnly": false,
            "valueSource": "MANUAL",
            "configuration": null,
            "radioGroupId": null
          },
          {
            "id": "ca15f911-d016-47da-8a30-000000000018",
            "recipientId": "ca15f911-d016-47da-8a30-000000000006",
            "type": "DATE_SIGNED",
            "label": "Intern signing date",
            "placeholder": null,
            "pageNumber": 1,
            "x": 0.1,
            "y": 0.84,
            "width": 0.3,
            "height": 0.08,
            "required": true,
            "readOnly": true,
            "valueSource": "SYSTEM",
            "configuration": null,
            "radioGroupId": null
          }
        ]
      },
      "workflowStatus": "IN_PROGRESS",
      "recipients": [
        {
          "id": "ca15f911-d016-47da-8a30-000000000010",
          "recipientId": "ca15f911-d016-47da-8a30-000000000005",
          "name": "Maya Chen",
          "email": "maya.chen@example.test",
          "role": "SIGNER",
          "signingOrder": 1,
          "status": "ELIGIBLE",
          "invitationEmailStatus": "QUEUED",
          "invitationEmailAcceptedAt": null,
          "invitationEmailRetryAt": null,
          "invitedAt": null,
          "viewedAt": null,
          "completedAt": null,
          "declinedAt": null
        },
        {
          "id": "ca15f911-d016-47da-8a30-000000000011",
          "recipientId": "ca15f911-d016-47da-8a30-000000000006",
          "name": "Eli Morgan",
          "email": "eli.morgan@example.test",
          "role": "SIGNER",
          "signingOrder": 2,
          "status": "WAITING",
          "invitationEmailStatus": "WAITING",
          "invitationEmailAcceptedAt": null,
          "invitationEmailRetryAt": null,
          "invitedAt": null,
          "viewedAt": null,
          "completedAt": null,
          "declinedAt": null
        }
      ]
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "envelopeRevision"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/revisions/revision.schema.ts:174](../../../src/modules/revisions/revision.schema.ts#L174) · [modules/revisions/revision.resolvers.ts:25](../../../src/modules/revisions/revision.resolvers.ts#L25) · [modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) · [modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts)

<a id="gql-resendinvitation"></a>

### API-41 · mutation resendInvitation

**SOURCE_VERIFIED** · Owner bearer. Queue an eligible recipient replacement invitation, subject to cooldown and hourly restrictions. [17. Revisions](#17-revisions)

Current unexpired eligible non-CC revision recipient, with cooldown and hourly quota.

Result [`EnvelopeIssuanceResult!`](#model-envelopeissuanceresult). REST counterpart [in Appendix A](#rest-resendinvitation).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `recipientId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `idempotencyKey` | `String!` | Yes | No | — | Stable key for one logical action. See §9. |

```graphql
mutation ResendInvitation($envelopeId: ID!, $recipientId: ID!, $idempotencyKey: String!) {
  resendInvitation(
    envelopeId: $envelopeId
    recipientId: $recipientId
    idempotencyKey: $idempotencyKey
  ) {
    success
    envelopeId
    revisionId
    revisionNumber
    status
    configurationVersion
    invitationStatus
    eligibleRecipientCount
    issuedAt
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "recipientId": "ca15f911-d016-47da-8a30-000000000011",
  "idempotencyKey": "example-action-key-1"
}
```

```json
{
  "data": {
    "resendInvitation": {
      "success": true,
      "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
      "revisionId": "ca15f911-d016-47da-8a30-000000000009",
      "revisionNumber": 1,
      "status": "SENT",
      "configurationVersion": 9,
      "invitationStatus": "QUEUED",
      "eligibleRecipientCount": 1,
      "issuedAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "resendInvitation"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |
| Resend restriction | 429 | TOO_MANY_REQUESTS | Wait for eligibility or cooldown. |

[modules/revisions/revision.schema.ts:182](../../../src/modules/revisions/revision.schema.ts#L182) · [modules/revisions/revision.resolvers.ts:85](../../../src/modules/revisions/revision.resolvers.ts#L85) · [modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) · [modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts)

<a id="gql-voidenvelope"></a>

### API-42 · mutation voidEnvelope

**SOURCE_VERIFIED** · Owner bearer. Confirm voiding an issued revision using its current ID. Refresh revision and invalidate active UI. [17. Revisions](#17-revisions)

Current issued revision. Service blocks COMPLETED and VOIDED.

Result [`EnvelopeIssuanceResult!`](#model-envelopeissuanceresult). REST counterpart [in Appendix A](#rest-voidenvelope).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `input` | [`VoidEnvelopeInput!`](#model-voidenvelopeinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `idempotencyKey` | `String!` | Yes | No | — | Stable key for one logical action. See §9. |

```graphql
mutation VoidEnvelope($envelopeId: ID!, $input: VoidEnvelopeInput!, $idempotencyKey: String!) {
  voidEnvelope(
    envelopeId: $envelopeId
    input: $input
    idempotencyKey: $idempotencyKey
  ) {
    success
    envelopeId
    revisionId
    revisionNumber
    status
    configurationVersion
    invitationStatus
    eligibleRecipientCount
    issuedAt
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "input": {
    "expectedCurrentRevisionId": "ca15f911-d016-47da-8a30-000000000005",
    "reason": "Test agreement withdrawn"
  },
  "idempotencyKey": "example-action-key-1"
}
```

```json
{
  "data": {
    "voidEnvelope": {
      "success": true,
      "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
      "revisionId": "ca15f911-d016-47da-8a30-000000000009",
      "revisionNumber": 1,
      "status": "VOIDED",
      "configurationVersion": 9,
      "invitationStatus": "QUEUED",
      "eligibleRecipientCount": 0,
      "issuedAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "voidEnvelope"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/revisions/revision.schema.ts:183](../../../src/modules/revisions/revision.schema.ts#L183) · [modules/revisions/revision.resolvers.ts:99](../../../src/modules/revisions/revision.resolvers.ts#L99) · [modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) · [modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts)

<a id="gql-creatorsigningpreview"></a>

### API-43 · query creatorSigningPreview

**SOURCE_VERIFIED** · Owner bearer. Read issued geometry and submitted evidence for a live or historical creator preview. [17. Revisions](#17-revisions)

Result [`CreatorSigningPreview!`](#model-creatorsigningpreview). GraphQL only in the client-facing registry.

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `revisionId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
query CreatorSigningPreview($envelopeId: ID!, $revisionId: ID!) {
  creatorSigningPreview(envelopeId: $envelopeId, revisionId: $revisionId) {
    revisionId
    revisionNumber
    sourceAssetId
    envelopeStatus
    recipients {
      recipientId
      name
      role
      status
      completedAt
    }
    fields {
      fieldId
      recipientId
      type
      label
      pageNumber
      x
      y
      width
      height
      required
      configuration
      radioGroupId
      value
      submittedAt
      signatureMethod
      signatureText
      signatureStyleId
      signaturePreviewUrl
    }
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "revisionId": "ca15f911-d016-47da-8a30-000000000005"
}
```

```json
{
  "data": {
    "creatorSigningPreview": {
      "revisionId": "ca15f911-d016-47da-8a30-000000000009",
      "revisionNumber": 1,
      "sourceAssetId": "ca15f911-d016-47da-8a30-000000000003",
      "envelopeStatus": "SENT",
      "recipients": [],
      "fields": []
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "creatorSigningPreview"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/revisions/revision.schema.ts:175](../../../src/modules/revisions/revision.schema.ts#L175) · [modules/revisions/revision.resolvers.ts:37](../../../src/modules/revisions/revision.resolvers.ts#L37) · [modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) · [modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts)

<a id="gql-envelopeactivity"></a>

### API-44 · query envelopeActivity

**SOURCE_VERIFIED** · Owner bearer. Load and paginate owner audit events. Preserve the same filters when using a returned cursor. [9. Envelopes](#9-envelopes)

Result [`EnvelopeActivityPage!`](#model-envelopeactivitypage). GraphQL only in the client-facing registry.

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `first` | `Int` | No | Yes in SDL | `20` | Requested page size. Use the endpoint-specific bounds. |
| `after` | `String` | No | Yes in SDL | — | Opaque server cursor for the same filters and ordering. |
| `filter` | [`EnvelopeActivityFilter`](#model-envelopeactivityfilter) | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |

```graphql
query EnvelopeActivity($envelopeId: ID!, $first: Int, $filter: EnvelopeActivityFilter) {
  envelopeActivity(envelopeId: $envelopeId, first: $first, filter: $filter) {
    items {
      id
      envelopeId
      eventType
      actorType
      actorName
      createdAt
      revisionId
      revisionNumber
      recipientId
      recipientName
      entityType
      entityId
      metadata
      ipAddress
      userAgent
    }
    pageInfo {
      hasNextPage
      endCursor
    }
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "first": 20,
  "filter": {
    "order": "NEWEST_FIRST"
  }
}
```

```json
{
  "data": {
    "envelopeActivity": {
      "items": [],
      "pageInfo": {
        "hasNextPage": false,
        "endCursor": null
      }
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "envelopeActivity"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/activity/activity.schema.ts:45](../../../src/modules/activity/activity.schema.ts#L45) · [modules/activity/activity.resolvers.ts:14](../../../src/modules/activity/activity.resolvers.ts#L14) · [modules/activity/activity.service.ts](../../../src/modules/activity/activity.service.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/activity/activity.service.test.ts](../../../src/modules/activity/activity.service.test.ts)

<a id="gql-exchangesigninginvitation"></a>

### API-45 · mutation exchangeSigningInvitation

**SOURCE_VERIFIED** · Invitation token. Exchange the recipient invitation token and retain the returned revision-scoped credential. [18. Signing](#18-signing)

Valid current invitation for an eligible required recipient with an open agreement.

Result [`SigningExchangeResult!`](#model-signingexchangeresult). REST counterpart [in Appendix A](#rest-exchangesigninginvitation).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `input` | [`ExchangeSigningInvitationInput!`](#model-exchangesigninginvitationinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation ExchangeSigningInvitation($input: ExchangeSigningInvitationInput!) {
  exchangeSigningInvitation(input: $input) {
    signingCredential
    credentialExpiresAt
    revisionId
    revisionRecipientId
  }
}
```

```json
{
  "input": {
    "invitationToken": "EXAMPLE_INVITATION_TOKEN_32_CHARS"
  }
}
```

```json
{
  "data": {
    "exchangeSigningInvitation": {
      "signingCredential": "<restricted-signing-credential>",
      "credentialExpiresAt": "2026-12-08T08:00:00.000Z",
      "revisionId": "ca15f911-d016-47da-8a30-000000000009",
      "revisionRecipientId": "ca15f911-d016-47da-8a30-000000000010"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Validation failed",
      "path": [
        "exchangeSigningInvitation"
      ],
      "extensions": {
        "code": "BAD_USER_INPUT",
        "statusCode": 400
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid or expired signing session or invitation | 401/410 | UNAUTHENTICATED / CONFLICT | Recover by reopening the authorized invitation or request a new link. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/signing/signing.schema.ts:219](../../../src/modules/signing/signing.schema.ts#L219) · [modules/signing/signing.resolvers.ts:26](../../../src/modules/signing/signing.resolvers.ts#L26) · [modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts)

<a id="gql-signingcontext"></a>

### API-46 · query signingContext

**SOURCE_VERIFIED** · Signing credential. Load open signing context, consent policy, role, readiness and permissions. [18. Signing](#18-signing)

Use an active, current revision session with the indicated role and permission.

Result [`SigningContextView!`](#model-signingcontextview). REST counterpart [in Appendix A](#rest-signingcontext).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `signingCredential` | `String!` | Yes | No | — | Recipient-scoped session credential from invitation exchange. |

```graphql
query SigningContext($signingCredential: String!) {
  signingContext(signingCredential: $signingCredential) {
    revisionId
    revisionNumber
    title
    senderName
    recipient {
      name
      email
      role
      status
    }
    document {
      name
      pageCount
    }
    consentRequired
    consentAccepted
    consentPolicyVersion
    consentText
    permissions {
      canView
      canEditDraftFields
      canSubmit
      canDecline
      canApprove
    }
    progress {
      requiredFields
      completedRequiredFields
    }
  }
}
```

```json
{
  "signingCredential": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
}
```

```json
{
  "data": {
    "signingContext": {
      "revisionId": "ca15f911-d016-47da-8a30-000000000009",
      "revisionNumber": 1,
      "title": "Internship Agreement",
      "senderName": "Maya Chen",
      "recipient": {
        "name": "Maya Chen",
        "email": "maya.chen@example.test",
        "role": "SIGNER",
        "status": "VIEWED"
      },
      "document": {
        "name": "Internship Agreement.pdf",
        "pageCount": 1
      },
      "consentRequired": true,
      "consentAccepted": false,
      "consentPolicyVersion": "1",
      "consentText": "<electronic consent text>",
      "permissions": {
        "canView": true,
        "canEditDraftFields": true,
        "canSubmit": true,
        "canDecline": true,
        "canApprove": false
      },
      "progress": {
        "requiredFields": 1,
        "completedRequiredFields": 0
      }
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Signing session is invalid",
      "path": [
        "signingContext"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid or expired signing session or invitation | 401/410 | UNAUTHENTICATED / CONFLICT | Recover by reopening the authorized invitation or request a new link. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |

[modules/signing/signing.schema.ts:212](../../../src/modules/signing/signing.schema.ts#L212) · [modules/signing/signing.resolvers.ts:12](../../../src/modules/signing/signing.resolvers.ts#L12) · [modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts)

<a id="gql-signingfields"></a>

### API-47 · query signingFields

**SOURCE_VERIFIED** · Signing credential. Load fields and permitted shared submitted evidence for the active revision. [18. Signing](#18-signing)

Use an active, current revision session with the indicated role and permission.

Result [`[SigningFieldView!]!`](#model-signingfieldview). REST counterpart [in Appendix A](#rest-signingfields).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `signingCredential` | `String!` | Yes | No | — | Recipient-scoped session credential from invitation exchange. |

```graphql
query SigningFields($signingCredential: String!) {
  signingFields(signingCredential: $signingCredential) {
    fieldId
    recipientId
    assignedToViewer
    type
    label
    placeholder
    pageNumber
    x
    y
    width
    height
    required
    readOnly
    valueSource
    configuration
    radioGroupId
    value
    status
    signatureArtifactId
    signatureMethod
    signatureText
    signatureStyleId
    signaturePreviewUrl
  }
}
```

```json
{
  "signingCredential": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
}
```

```json
{
  "data": {
    "signingFields": [
      {
        "fieldId": "ca15f911-d016-47da-8a30-000000000007",
        "recipientId": "ca15f911-d016-47da-8a30-000000000005",
        "assignedToViewer": true,
        "type": "SIGNATURE",
        "label": "HR signature",
        "placeholder": null,
        "pageNumber": 1,
        "x": 0.1,
        "y": 0.55,
        "width": 0.3,
        "height": 0.08,
        "required": true,
        "readOnly": false,
        "valueSource": "MANUAL",
        "configuration": null,
        "radioGroupId": null,
        "value": null,
        "status": "DRAFT",
        "signatureArtifactId": null,
        "signatureMethod": null,
        "signatureText": null,
        "signatureStyleId": null,
        "signaturePreviewUrl": null
      }
    ]
  }
}
```

```json
{
  "errors": [
    {
      "message": "Signing session is invalid",
      "path": [
        "signingFields"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid or expired signing session or invitation | 401/410 | UNAUTHENTICATED / CONFLICT | Recover by reopening the authorized invitation or request a new link. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |

[modules/signing/signing.schema.ts:213](../../../src/modules/signing/signing.schema.ts#L213) · [modules/signing/signing.resolvers.ts:15](../../../src/modules/signing/signing.resolvers.ts#L15) · [modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts)

<a id="gql-acceptelectronicconsent"></a>

### API-48 · mutation acceptElectronicConsent

**SOURCE_VERIFIED** · Signing credential. Record explicit consent against the server-provided policy before signing. [18. Signing](#18-signing)

Use an active, current revision session with the indicated role and permission.

Result [`ConsentAcceptanceView!`](#model-consentacceptanceview). REST counterpart [in Appendix A](#rest-acceptelectronicconsent).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `input` | [`AcceptElectronicConsentInput!`](#model-acceptelectronicconsentinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `idempotencyKey` | `String` | No | Yes in SDL | — | Stable key for one logical action. See §9. |

```graphql
mutation AcceptElectronicConsent($input: AcceptElectronicConsentInput!) {
  acceptElectronicConsent(input: $input) {
    accepted
    policyVersion
    acceptedAt
    idempotentReplay
  }
}
```

```json
{
  "input": {
    "signingCredential": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "confirmElectronicConsent": true
  }
}
```

```json
{
  "data": {
    "acceptElectronicConsent": {
      "accepted": true,
      "policyVersion": "1",
      "acceptedAt": "2026-12-08T08:00:00.000Z",
      "idempotentReplay": false
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Signing session is invalid",
      "path": [
        "acceptElectronicConsent"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid or expired signing session or invitation | 401/410 | UNAUTHENTICATED / CONFLICT | Recover by reopening the authorized invitation or request a new link. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/signing/signing.schema.ts:220](../../../src/modules/signing/signing.schema.ts#L220) · [modules/signing/signing.resolvers.ts:29](../../../src/modules/signing/signing.resolvers.ts#L29) · [modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts)

<a id="gql-createsignature"></a>

### API-49 · mutation createSignature

**SOURCE_VERIFIED** · Signing credential. Adopt field-appropriate typed or verified image evidence, then save its artifact ID as a draft value. [18. Signing](#18-signing)

Use an active, current revision session with the indicated role and permission.

Result [`SignatureArtifactView!`](#model-signatureartifactview). REST counterpart [in Appendix A](#rest-createsignature).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `input` | [`CreateSignatureArtifactInput!`](#model-createsignatureartifactinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `idempotencyKey` | `String!` | Yes | No | — | Stable key for one logical action. See §9. |

```graphql
mutation CreateSignature($input: CreateSignatureArtifactInput!, $idempotencyKey: String!) {
  createSignature(input: $input, idempotencyKey: $idempotencyKey) {
    artifactId
    checksum
    method
  }
}
```

```json
{
  "input": {
    "signingCredential": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "fieldId": "ca15f911-d016-47da-8a30-000000000041",
    "method": "TYPED",
    "adoptedText": "Maya Chen",
    "styleId": "SCRIPT_2",
    "assetId": "ca15f911-d016-47da-8a30-000000000073"
  },
  "idempotencyKey": "example-action-key-1"
}
```

```json
{
  "data": {
    "createSignature": {
      "artifactId": "ca15f911-d016-47da-8a30-000000000013",
      "checksum": "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
      "method": "TYPED"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Signing session is invalid",
      "path": [
        "createSignature"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid or expired signing session or invitation | 401/410 | UNAUTHENTICATED / CONFLICT | Recover by reopening the authorized invitation or request a new link. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/signing/signing.schema.ts:223](../../../src/modules/signing/signing.schema.ts#L223) · [modules/signing/signing.resolvers.ts:38](../../../src/modules/signing/signing.resolvers.ts#L38) · [modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts)

<a id="gql-savesigningfields"></a>

### API-50 · mutation saveSigningFields

**SOURCE_VERIFIED** · Signing credential. Persist recipient draft values with a stable key. Reconcile returned values and counts. [18. Signing](#18-signing)

Use an active, current revision session with the indicated role and permission.

Result [`[SigningFieldSaveView!]!`](#model-signingfieldsaveview). REST counterpart [in Appendix A](#rest-savesigningfields).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `input` | [`SaveSigningFieldsInput!`](#model-savesigningfieldsinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `idempotencyKey` | `String!` | Yes | No | — | Stable key for one logical action. See §9. |

```graphql
mutation SaveSigningFields($input: SaveSigningFieldsInput!, $idempotencyKey: String!) {
  saveSigningFields(input: $input, idempotencyKey: $idempotencyKey) {
    fieldId
    value
    status
  }
}
```

```json
{
  "input": {
    "signingCredential": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "updates": [
      {
        "fieldId": "ca15f911-d016-47da-8a30-000000000041",
        "signatureArtifactId": "ca15f911-d016-47da-8a30-000000000071"
      }
    ]
  },
  "idempotencyKey": "example-action-key-1"
}
```

```json
{
  "data": {
    "saveSigningFields": [
      {
        "fieldId": "ca15f911-d016-47da-8a30-000000000007",
        "value": null,
        "status": "DRAFT"
      }
    ]
  }
}
```

```json
{
  "errors": [
    {
      "message": "Signing session is invalid",
      "path": [
        "saveSigningFields"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid or expired signing session or invitation | 401/410 | UNAUTHENTICATED / CONFLICT | Recover by reopening the authorized invitation or request a new link. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/signing/signing.schema.ts:224](../../../src/modules/signing/signing.schema.ts#L224) · [modules/signing/signing.resolvers.ts:41](../../../src/modules/signing/signing.resolvers.ts#L41) · [modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts)

<a id="gql-validatesigningsubmission"></a>

### API-51 · query validateSigningSubmission

**SOURCE_VERIFIED** · Signing credential. Validate required recipient values after flushing the recipient draft queue. [18. Signing](#18-signing)

Use an active, current revision session with the indicated role and permission.

Result [`SigningValidationView!`](#model-signingvalidationview). REST counterpart [in Appendix A](#rest-validatesigningsubmission).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `signingCredential` | `String!` | Yes | No | — | Recipient-scoped session credential from invitation exchange. |

```graphql
query ValidateSigningSubmission($signingCredential: String!) {
  validateSigningSubmission(signingCredential: $signingCredential) {
    valid
    requiredFieldCount
    completedRequiredFieldCount
    errors {
      code
      fieldId
      pageNumber
      message
    }
  }
}
```

```json
{
  "signingCredential": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
}
```

```json
{
  "data": {
    "validateSigningSubmission": {
      "valid": true,
      "requiredFieldCount": 1,
      "completedRequiredFieldCount": 1,
      "errors": []
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Signing session is invalid",
      "path": [
        "validateSigningSubmission"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid or expired signing session or invitation | 401/410 | UNAUTHENTICATED / CONFLICT | Recover by reopening the authorized invitation or request a new link. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |

[modules/signing/signing.schema.ts:215](../../../src/modules/signing/signing.schema.ts#L215) · [modules/signing/signing.resolvers.ts:21](../../../src/modules/signing/signing.resolvers.ts#L21) · [modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts)

<a id="gql-submitsignature"></a>

### API-52 · mutation submitSignature

**SOURCE_VERIFIED** · Signing credential. Commit signer evidence with explicit intent and transition to waiting or finalization. [18. Signing](#18-signing)

Use an active, current revision session with the indicated role and permission.

Result [`SigningSubmissionView!`](#model-signingsubmissionview). REST counterpart [in Appendix A](#rest-submitsignature).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `input` | [`SubmitSignatureInput!`](#model-submitsignatureinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `idempotencyKey` | `String!` | Yes | No | — | Stable key for one logical action. See §9. |

```graphql
mutation SubmitSignature($input: SubmitSignatureInput!, $idempotencyKey: String!) {
  submitSignature(input: $input, idempotencyKey: $idempotencyKey) {
    envelopeId
    revisionId
    status
    completedAt
    completionAccessToken
  }
}
```

```json
{
  "input": {
    "signingCredential": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "revisionId": "ca15f911-d016-47da-8a30-000000000005",
    "confirmSigningIntent": true
  },
  "idempotencyKey": "example-action-key-1"
}
```

```json
{
  "data": {
    "submitSignature": {
      "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
      "revisionId": "ca15f911-d016-47da-8a30-000000000009",
      "status": "AWAITING_OTHER_RECIPIENTS",
      "completedAt": "2026-12-08T08:00:00.000Z",
      "completionAccessToken": "<completion-access-token>"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Signing session is invalid",
      "path": [
        "submitSignature"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid or expired signing session or invitation | 401/410 | UNAUTHENTICATED / CONFLICT | Recover by reopening the authorized invitation or request a new link. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |
| Required values missing or consent not accepted | 400 or 403 | BAD_USER_INPUT | Open affected controls or the consent dialog. |

[modules/signing/signing.schema.ts:225](../../../src/modules/signing/signing.schema.ts#L225) · [modules/signing/signing.resolvers.ts:44](../../../src/modules/signing/signing.resolvers.ts#L44) · [modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts)

<a id="gql-approveenvelope"></a>

### API-53 · mutation approveEnvelope

**SOURCE_VERIFIED** · Signing credential. Commit approver completion using explicit approval and a stable key. [18. Signing](#18-signing)

Use an active, current revision session with the indicated role and permission.

Result [`ApprovalView!`](#model-approvalview). REST counterpart [in Appendix A](#rest-approveenvelope).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `input` | [`ApproveEnvelopeInput!`](#model-approveenvelopeinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `idempotencyKey` | `String!` | Yes | No | — | Stable key for one logical action. See §9. |

```graphql
mutation ApproveEnvelope($input: ApproveEnvelopeInput!, $idempotencyKey: String!) {
  approveEnvelope(input: $input, idempotencyKey: $idempotencyKey) {
    envelopeId
    revisionId
    approvedAt
    status
    completionAccessToken
  }
}
```

```json
{
  "input": {
    "signingCredential": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "revisionId": "ca15f911-d016-47da-8a30-000000000005",
    "confirmApproval": true
  },
  "idempotencyKey": "example-action-key-1"
}
```

```json
{
  "data": {
    "approveEnvelope": {
      "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
      "revisionId": "ca15f911-d016-47da-8a30-000000000009",
      "approvedAt": "2026-12-08T08:00:00.000Z",
      "status": "FINALIZATION_READY",
      "completionAccessToken": "<completion-access-token>"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Signing session is invalid",
      "path": [
        "approveEnvelope"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid or expired signing session or invitation | 401/410 | UNAUTHENTICATED / CONFLICT | Recover by reopening the authorized invitation or request a new link. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |
| Required values missing or consent not accepted | 400 or 403 | BAD_USER_INPUT | Open affected controls or the consent dialog. |

[modules/signing/signing.schema.ts:226](../../../src/modules/signing/signing.schema.ts#L226) · [modules/signing/signing.resolvers.ts:47](../../../src/modules/signing/signing.resolvers.ts#L47) · [modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts)

<a id="gql-declineenvelope"></a>

### API-54 · mutation declineEnvelope

**SOURCE_VERIFIED** · Signing credential. Show confirmation, decline the issued revision and close the editing UI. [18. Signing](#18-signing)

Use an active, current revision session with the indicated role and permission.

Result `JSON!`. REST counterpart [in Appendix A](#rest-declineenvelope).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `input` | [`DeclineEnvelopeInput!`](#model-declineenvelopeinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `idempotencyKey` | `String!` | Yes | No | — | Stable key for one logical action. See §9. |

```graphql
mutation DeclineEnvelope($input: DeclineEnvelopeInput!, $idempotencyKey: String!) {
  declineEnvelope(input: $input, idempotencyKey: $idempotencyKey)
}
```

```json
{
  "input": {
    "signingCredential": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "revisionId": "ca15f911-d016-47da-8a30-000000000005",
    "confirmDecline": true,
    "reason": "Terms require correction"
  },
  "idempotencyKey": "example-action-key-1"
}
```

```json
{
  "data": {
    "declineEnvelope": {
      "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
      "revisionId": "ca15f911-d016-47da-8a30-000000000009",
      "declinedAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Signing session is invalid",
      "path": [
        "declineEnvelope"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid or expired signing session or invitation | 401/410 | UNAUTHENTICATED / CONFLICT | Recover by reopening the authorized invitation or request a new link. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/signing/signing.schema.ts:227](../../../src/modules/signing/signing.schema.ts#L227) · [modules/signing/signing.resolvers.ts:50](../../../src/modules/signing/signing.resolvers.ts#L50) · [modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts)

<a id="gql-endsigningsession"></a>

### API-55 · mutation endSigningSession

**SOURCE_VERIFIED** · Signing credential. Stop the session and clear the local signing credential. [18. Signing](#18-signing)

Use an active, current revision session with the indicated role and permission.

Result `JSON!`. REST counterpart [in Appendix A](#rest-endsigningsession).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `signingCredential` | `String!` | Yes | No | — | Recipient-scoped session credential from invitation exchange. |

```graphql
mutation EndSigningSession($signingCredential: String!) {
  endSigningSession(signingCredential: $signingCredential)
}
```

```json
{
  "signingCredential": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
}
```

```json
{
  "data": {
    "endSigningSession": {
      "ended": true
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Signing session is invalid",
      "path": [
        "endSigningSession"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid or expired signing session or invitation | 401/410 | UNAUTHENTICATED / CONFLICT | Recover by reopening the authorized invitation or request a new link. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/signing/signing.schema.ts:228](../../../src/modules/signing/signing.schema.ts#L228) · [modules/signing/signing.resolvers.ts:53](../../../src/modules/signing/signing.resolvers.ts#L53) · [modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts)

<a id="gql-signingdocumentdownloadurl"></a>

### API-56 · query signingDocumentDownloadUrl

**SOURCE_VERIFIED** · Signing credential. Obtain a temporary URL for the issued source using an open signing session. [18. Signing](#18-signing)

Use an active, current revision session with the indicated role and permission.

Result [`SigningDocumentDownloadView!`](#model-signingdocumentdownloadview). GraphQL only in the client-facing registry.

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `signingCredential` | `String!` | Yes | No | — | Recipient-scoped session credential from invitation exchange. |

```graphql
query SigningDocumentDownloadUrl($signingCredential: String!) {
  signingDocumentDownloadUrl(signingCredential: $signingCredential) {
    downloadUrl
    expiresAt
  }
}
```

```json
{
  "signingCredential": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
}
```

```json
{
  "data": {
    "signingDocumentDownloadUrl": {
      "downloadUrl": "https://storage.example.test/signed-download-placeholder",
      "expiresAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Signing session is invalid",
      "path": [
        "signingDocumentDownloadUrl"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid or expired signing session or invitation | 401/410 | UNAUTHENTICATED / CONFLICT | Recover by reopening the authorized invitation or request a new link. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |

[modules/signing/signing.schema.ts:214](../../../src/modules/signing/signing.schema.ts#L214) · [modules/signing/signing.resolvers.ts:18](../../../src/modules/signing/signing.resolvers.ts#L18) · [modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts)

<a id="gql-requestsigningassetupload"></a>

### API-57 · mutation requestSigningAssetUpload

**SOURCE_VERIFIED** · Signing credential. Request a field-scoped PNG grant before uploading drawn, uploaded or rasterized typed evidence. [18. Signing](#18-signing)

Use an active, current revision session with the indicated role and permission.

Result [`SigningAssetUploadResult!`](#model-signingassetuploadresult). GraphQL only in the client-facing registry.

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `input` | [`RequestSigningAssetUploadInput!`](#model-requestsigningassetuploadinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation RequestSigningAssetUpload($input: RequestSigningAssetUploadInput!) {
  requestSigningAssetUpload(input: $input) {
    assetId
    uploadUrl
    method
    requiredHeaders {
      name
      value
    }
    expiresAt
    maxSizeBytes
  }
}
```

```json
{
  "input": {
    "signingCredential": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "fieldId": "ca15f911-d016-47da-8a30-000000000041",
    "sizeBytes": 124800
  }
}
```

```json
{
  "data": {
    "requestSigningAssetUpload": {
      "assetId": "ca15f911-d016-47da-8a30-000000000003",
      "uploadUrl": "https://storage.example.test/example-object",
      "method": "Example",
      "requiredHeaders": [
        {
          "name": "Amina Noor",
          "value": "Amina Noor"
        }
      ],
      "expiresAt": "2026-12-11T09:00:00.000Z",
      "maxSizeBytes": 1
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Signing session is invalid",
      "path": [
        "requestSigningAssetUpload"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid or expired signing session or invitation | 401/410 | UNAUTHENTICATED / CONFLICT | Recover by reopening the authorized invitation or request a new link. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/signing/signing.schema.ts:221](../../../src/modules/signing/signing.schema.ts#L221) · [modules/signing/signing.resolvers.ts:32](../../../src/modules/signing/signing.resolvers.ts#L32) · [modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts)

<a id="gql-confirmsigningassetupload"></a>

### API-58 · mutation confirmSigningAssetUpload

**SOURCE_VERIFIED** · Signing credential. Verify the uploaded PNG for the assigned field and use its READY asset ID. [18. Signing](#18-signing)

Use an active, current revision session with the indicated role and permission.

Result [`VerifiedSigningAssetView!`](#model-verifiedsigningassetview). GraphQL only in the client-facing registry.

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `input` | [`ConfirmSigningAssetUploadInput!`](#model-confirmsigningassetuploadinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation ConfirmSigningAssetUpload($input: ConfirmSigningAssetUploadInput!) {
  confirmSigningAssetUpload(input: $input) {
    assetId
    checksum
    mimeType
    sizeBytes
  }
}
```

```json
{
  "input": {
    "signingCredential": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "fieldId": "ca15f911-d016-47da-8a30-000000000041",
    "assetId": "ca15f911-d016-47da-8a30-000000000073"
  }
}
```

```json
{
  "data": {
    "confirmSigningAssetUpload": {
      "assetId": "ca15f911-d016-47da-8a30-000000000016",
      "checksum": "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
      "mimeType": "image/png",
      "sizeBytes": 2384
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Signing session is invalid",
      "path": [
        "confirmSigningAssetUpload"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Invalid or expired signing session or invitation | 401/410 | UNAUTHENTICATED / CONFLICT | Recover by reopening the authorized invitation or request a new link. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/signing/signing.schema.ts:222](../../../src/modules/signing/signing.schema.ts#L222) · [modules/signing/signing.resolvers.ts:35](../../../src/modules/signing/signing.resolvers.ts#L35) · [modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts)

<a id="gql-finalizationstatus"></a>

### API-59 · query finalizationStatus

**SOURCE_VERIFIED** · Owner bearer. Load and poll revision finalization while pending or processing. [19. Finalization](#19-finalization)

An owned issued revision. Job and artifact flags can be pending, unavailable or failed.

Result [`FinalizationStatusView!`](#model-finalizationstatusview). REST counterpart [in Appendix A](#rest-finalizationstatus).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `revisionId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
query FinalizationStatus($envelopeId: ID!, $revisionId: ID!) {
  finalizationStatus(envelopeId: $envelopeId, revisionId: $revisionId) {
    revisionId
    signingStatus
    finalizationStatus
    requiredRecipientCount
    completedRecipientCount
    signedDocumentAvailable
    auditCertificateAvailable
    progressPercent
    processingStage
    processingMessage
    attemptCount
    startedAt
    updatedAt
    canRetry
    errorCode
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "revisionId": "ca15f911-d016-47da-8a30-000000000005"
}
```

```json
{
  "data": {
    "finalizationStatus": {
      "revisionId": "ca15f911-d016-47da-8a30-000000000009",
      "signingStatus": "COMPLETED",
      "finalizationStatus": "COMPLETED",
      "requiredRecipientCount": 2,
      "completedRecipientCount": 2,
      "signedDocumentAvailable": true,
      "auditCertificateAvailable": true,
      "progressPercent": 100,
      "processingStage": "PUBLISHED",
      "processingMessage": "Your completed documents are ready.",
      "attemptCount": 1,
      "startedAt": "2026-12-08T08:00:00.000Z",
      "updatedAt": "2026-12-08T08:00:00.000Z",
      "canRetry": false,
      "errorCode": null
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "finalizationStatus"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/finalization/finalization.schema.ts:19](../../../src/modules/finalization/finalization.schema.ts#L19) · [modules/finalization/finalization.resolvers.ts:17](../../../src/modules/finalization/finalization.resolvers.ts#L17) · [modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/finalization/completion-link.test.ts](../../../src/modules/finalization/completion-link.test.ts) · [modules/finalization/finalization.service.test.ts](../../../src/modules/finalization/finalization.service.test.ts) · [modules/finalization/pdf-job-policy.test.ts](../../../src/modules/finalization/pdf-job-policy.test.ts)

<a id="gql-envelopeartifacts"></a>

### API-60 · query envelopeArtifacts

**SOURCE_VERIFIED** · Owner bearer. Load the authoritative published artifact metadata for the requested revision. [19. Finalization](#19-finalization)

An owned issued revision. Only currently available publication records are returned.

Result [`[FinalizationArtifactView!]!`](#model-finalizationartifactview). REST counterpart [in Appendix A](#rest-envelopeartifacts).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `revisionId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
query EnvelopeArtifacts($envelopeId: ID!, $revisionId: ID!) {
  envelopeArtifacts(envelopeId: $envelopeId, revisionId: $revisionId) {
    artifactType
    filename
    mimeType
    sizeBytes
    pageCount
    checksumSha256
    renderingVersion
    publishedAt
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "revisionId": "ca15f911-d016-47da-8a30-000000000005"
}
```

```json
{
  "data": {
    "envelopeArtifacts": [
      {
        "artifactType": "SIGNED_PDF",
        "filename": "Internship Agreement-signed.pdf",
        "mimeType": "application/pdf",
        "sizeBytes": "40625",
        "pageCount": 1,
        "checksumSha256": "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
        "renderingVersion": 1,
        "publishedAt": "2026-12-08T08:00:00.000Z"
      }
    ]
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "envelopeArtifacts"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/finalization/finalization.schema.ts:90](../../../src/modules/finalization/finalization.schema.ts#L90) · [modules/finalization/finalization.resolvers.ts:21](../../../src/modules/finalization/finalization.resolvers.ts#L21) · [modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/finalization/completion-link.test.ts](../../../src/modules/finalization/completion-link.test.ts) · [modules/finalization/finalization.service.test.ts](../../../src/modules/finalization/finalization.service.test.ts) · [modules/finalization/pdf-job-policy.test.ts](../../../src/modules/finalization/pdf-job-policy.test.ts)

<a id="gql-signeddocumentdownloadurl"></a>

### API-61 · query signedDocumentDownloadUrl

**SOURCE_VERIFIED** · Owner bearer. Request a fresh signed PDF link once publication is available. [19. Finalization](#19-finalization)

Owned issued revision and published SIGNED_PDF.

Result [`ArtifactDownloadView!`](#model-artifactdownloadview). REST counterpart [in Appendix A](#rest-signeddocumentdownloadurl).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `revisionId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `attachment` | `Boolean` | No | Yes in SDL | `false` | Use the operation’s workflow section for service-level rules. |

```graphql
query SignedDocumentDownloadUrl($envelopeId: ID!, $revisionId: ID!, $attachment: Boolean) {
  signedDocumentDownloadUrl(
    envelopeId: $envelopeId
    revisionId: $revisionId
    attachment: $attachment
  ) {
    url
    filename
    mimeType
    expiresAt
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "revisionId": "ca15f911-d016-47da-8a30-000000000005",
  "attachment": false
}
```

```json
{
  "data": {
    "signedDocumentDownloadUrl": {
      "url": "https://storage.example.test/signed-download-placeholder",
      "filename": "Internship Agreement-signed.pdf",
      "mimeType": "application/pdf",
      "expiresAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "signedDocumentDownloadUrl"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/finalization/finalization.schema.ts:91](../../../src/modules/finalization/finalization.schema.ts#L91) · [modules/finalization/finalization.resolvers.ts:25](../../../src/modules/finalization/finalization.resolvers.ts#L25) · [modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/finalization/completion-link.test.ts](../../../src/modules/finalization/completion-link.test.ts) · [modules/finalization/finalization.service.test.ts](../../../src/modules/finalization/finalization.service.test.ts) · [modules/finalization/pdf-job-policy.test.ts](../../../src/modules/finalization/pdf-job-policy.test.ts)

<a id="gql-auditcertificatedownloadurl"></a>

### API-62 · query auditCertificateDownloadUrl

**SOURCE_VERIFIED** · Owner bearer. Request a fresh certificate link once publication is available. [19. Finalization](#19-finalization)

Owned issued revision and published AUDIT_CERTIFICATE.

Result [`ArtifactDownloadView!`](#model-artifactdownloadview). REST counterpart [in Appendix A](#rest-auditcertificatedownloadurl).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `revisionId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `attachment` | `Boolean` | No | Yes in SDL | `false` | Use the operation’s workflow section for service-level rules. |

```graphql
query AuditCertificateDownloadUrl($envelopeId: ID!, $revisionId: ID!, $attachment: Boolean) {
  auditCertificateDownloadUrl(
    envelopeId: $envelopeId
    revisionId: $revisionId
    attachment: $attachment
  ) {
    url
    filename
    mimeType
    expiresAt
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "revisionId": "ca15f911-d016-47da-8a30-000000000005",
  "attachment": false
}
```

```json
{
  "data": {
    "auditCertificateDownloadUrl": {
      "url": "https://storage.example.test/signed-download-placeholder",
      "filename": "Internship Agreement-signed.pdf",
      "mimeType": "application/pdf",
      "expiresAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "auditCertificateDownloadUrl"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/finalization/finalization.schema.ts:92](../../../src/modules/finalization/finalization.schema.ts#L92) · [modules/finalization/finalization.resolvers.ts:35](../../../src/modules/finalization/finalization.resolvers.ts#L35) · [modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/finalization/completion-link.test.ts](../../../src/modules/finalization/completion-link.test.ts) · [modules/finalization/finalization.service.test.ts](../../../src/modules/finalization/finalization.service.test.ts) · [modules/finalization/pdf-job-policy.test.ts](../../../src/modules/finalization/pdf-job-policy.test.ts)

<a id="gql-retryfinalization"></a>

### API-63 · mutation retryFinalization

**SOURCE_VERIFIED** · Owner bearer. Retry as owner only when the status response shows recovery is supported. [19. Finalization](#19-finalization)

Owned issued revision, every required recipient complete and no active processing or existing valid publication.

Result [`RetryFinalizationView!`](#model-retryfinalizationview). REST counterpart [in Appendix A](#rest-retryfinalization).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `revisionId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `idempotencyKey` | `String!` | Yes | No | — | Stable key for one logical action. See §9. |

```graphql
mutation RetryFinalization($envelopeId: ID!, $revisionId: ID!, $idempotencyKey: String!) {
  retryFinalization(
    envelopeId: $envelopeId
    revisionId: $revisionId
    idempotencyKey: $idempotencyKey
  ) {
    revisionId
    status
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "revisionId": "ca15f911-d016-47da-8a30-000000000005",
  "idempotencyKey": "example-action-key-1"
}
```

```json
{
  "data": {
    "retryFinalization": {
      "revisionId": "ca15f911-d016-47da-8a30-000000000009",
      "status": "PENDING"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "retryFinalization"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/finalization/finalization.schema.ts:99](../../../src/modules/finalization/finalization.schema.ts#L99) · [modules/finalization/finalization.resolvers.ts:69](../../../src/modules/finalization/finalization.resolvers.ts#L69) · [modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/finalization/completion-link.test.ts](../../../src/modules/finalization/completion-link.test.ts) · [modules/finalization/finalization.service.test.ts](../../../src/modules/finalization/finalization.service.test.ts) · [modules/finalization/pdf-job-policy.test.ts](../../../src/modules/finalization/pdf-job-policy.test.ts)

<a id="gql-verifydocumentintegrity"></a>

### API-64 · query verifyDocumentIntegrity

**SOURCE_VERIFIED** · Owner bearer. Compare a known SHA-256 with the selected artifact’s published checksum. [19. Finalization](#19-finalization)

Result [`IntegrityView!`](#model-integrityview). GraphQL only in the client-facing registry.

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `revisionId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `artifactType` | [`FinalizationArtifactType!`](#model-finalizationartifacttype) | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `sha256` | `String!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
query VerifyDocumentIntegrity($envelopeId: ID!, $revisionId: ID!, $artifactType: FinalizationArtifactType!, $sha256: String!) {
  verifyDocumentIntegrity(
    envelopeId: $envelopeId
    revisionId: $revisionId
    artifactType: $artifactType
    sha256: $sha256
  ) {
    matches
    algorithm
    artifactType
    revisionNumber
  }
}
```

```json
{
  "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
  "revisionId": "ca15f911-d016-47da-8a30-000000000005",
  "artifactType": "SIGNED_PDF",
  "sha256": "0000000000000000000000000000000000000000000000000000000000000000"
}
```

```json
{
  "data": {
    "verifyDocumentIntegrity": {
      "matches": true,
      "algorithm": "SHA-256",
      "artifactType": "SIGNED_PDF",
      "revisionNumber": 1
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "verifyDocumentIntegrity"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/finalization/finalization.schema.ts:93](../../../src/modules/finalization/finalization.schema.ts#L93) · [modules/finalization/finalization.resolvers.ts:45](../../../src/modules/finalization/finalization.resolvers.ts#L45) · [modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/finalization/completion-link.test.ts](../../../src/modules/finalization/completion-link.test.ts) · [modules/finalization/finalization.service.test.ts](../../../src/modules/finalization/finalization.service.test.ts) · [modules/finalization/pdf-job-policy.test.ts](../../../src/modules/finalization/pdf-job-policy.test.ts)

<a id="gql-completionlinkinfo"></a>

### API-65 · query completionLinkInfo

**SOURCE_VERIFIED** · Completion token. Use the scoped completion link to resume status and artifact availability. [19. Finalization](#19-finalization)

Valid scoped completion link. Publication can still be in progress.

Result [`CompletionLinkInfoView!`](#model-completionlinkinfoview). GraphQL only in the client-facing registry.

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `accessToken` | `String!` | Yes | No | — | For completion operations, the scoped completion token. For regular authentication, read §5. |

```graphql
query CompletionLinkInfo($accessToken: String!) {
  completionLinkInfo(accessToken: $accessToken) {
    title
    revisionNumber
    canDownloadAuditCertificate
    signedDocumentAvailable
    auditCertificateAvailable
    finalizationStatus
    requiredRecipientCount
    completedRecipientCount
    progressPercent
    processingStage
    processingMessage
    attemptCount
    startedAt
    updatedAt
  }
}
```

```json
{
  "accessToken": "EXAMPLE_COMPLETION_TOKEN"
}
```

```json
{
  "data": {
    "completionLinkInfo": {
      "title": "Internship Agreement",
      "revisionNumber": 1,
      "canDownloadAuditCertificate": true,
      "signedDocumentAvailable": true,
      "auditCertificateAvailable": true,
      "finalizationStatus": "COMPLETED",
      "requiredRecipientCount": 2,
      "completedRecipientCount": 2,
      "progressPercent": 100,
      "processingStage": "PUBLISHED",
      "processingMessage": "Your completed documents are ready.",
      "attemptCount": 1,
      "startedAt": "2026-12-08T08:00:00.000Z",
      "updatedAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Validation failed",
      "path": [
        "completionLinkInfo"
      ],
      "extensions": {
        "code": "BAD_USER_INPUT",
        "statusCode": 400
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Completion scope or artifact denied | 403/404 | FORBIDDEN / NOT_FOUND | Show unavailable and keep tokens private. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/finalization/finalization.schema.ts:94](../../../src/modules/finalization/finalization.schema.ts#L94) · [modules/finalization/finalization.resolvers.ts:55](../../../src/modules/finalization/finalization.resolvers.ts#L55) · [modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/finalization/completion-link.test.ts](../../../src/modules/finalization/completion-link.test.ts) · [modules/finalization/finalization.service.test.ts](../../../src/modules/finalization/finalization.service.test.ts) · [modules/finalization/pdf-job-policy.test.ts](../../../src/modules/finalization/pdf-job-policy.test.ts)

<a id="gql-completionartifactdownloadurl"></a>

### API-66 · query completionArtifactDownloadUrl

**SOURCE_VERIFIED** · Completion token. Request a published document using the completion token and its artifact scope. [19. Finalization](#19-finalization)

Valid scoped completion link and requested published artifact.

Result [`ArtifactDownloadView!`](#model-artifactdownloadview). GraphQL only in the client-facing registry.

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `accessToken` | `String!` | Yes | No | — | For completion operations, the scoped completion token. For regular authentication, read §5. |
| `artifactType` | [`FinalizationArtifactType!`](#model-finalizationartifacttype) | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `attachment` | `Boolean` | No | Yes in SDL | `true` | Use the operation’s workflow section for service-level rules. |

```graphql
query CompletionArtifactDownloadUrl($accessToken: String!, $artifactType: FinalizationArtifactType!, $attachment: Boolean) {
  completionArtifactDownloadUrl(
    accessToken: $accessToken
    artifactType: $artifactType
    attachment: $attachment
  ) {
    url
    filename
    mimeType
    expiresAt
  }
}
```

```json
{
  "accessToken": "EXAMPLE_COMPLETION_TOKEN",
  "artifactType": "SIGNED_PDF",
  "attachment": false
}
```

```json
{
  "data": {
    "completionArtifactDownloadUrl": {
      "url": "https://storage.example.test/signed-download-placeholder",
      "filename": "Internship Agreement-signed.pdf",
      "mimeType": "application/pdf",
      "expiresAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Validation failed",
      "path": [
        "completionArtifactDownloadUrl"
      ],
      "extensions": {
        "code": "BAD_USER_INPUT",
        "statusCode": 400
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Completion scope or artifact denied | 403/404 | FORBIDDEN / NOT_FOUND | Show unavailable and keep tokens private. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/finalization/finalization.schema.ts:95](../../../src/modules/finalization/finalization.schema.ts#L95) · [modules/finalization/finalization.resolvers.ts:59](../../../src/modules/finalization/finalization.resolvers.ts#L59) · [modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/finalization/completion-link.test.ts](../../../src/modules/finalization/completion-link.test.ts) · [modules/finalization/finalization.service.test.ts](../../../src/modules/finalization/finalization.service.test.ts) · [modules/finalization/pdf-job-policy.test.ts](../../../src/modules/finalization/pdf-job-policy.test.ts)

<a id="gql-saveenvelopeastemplate"></a>

### API-67 · mutation saveEnvelopeAsTemplate

**SOURCE_VERIFIED** · Owner bearer. Create reusable working configuration from an owned envelope. [21. Templates and contacts](#21-templates-and-contacts)

Result [`Template!`](#model-template). REST counterpart [in Appendix A](#rest-saveenvelopeastemplate).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `input` | [`SaveEnvelopeAsTemplateInput!`](#model-saveenvelopeastemplateinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `idempotencyKey` | `String!` | Yes | No | — | Stable key for one logical action. See §9. |

```graphql
mutation SaveEnvelopeAsTemplate($input: SaveEnvelopeAsTemplateInput!, $idempotencyKey: String!) {
  saveEnvelopeAsTemplate(input: $input, idempotencyKey: $idempotencyKey) {
    id
    name
    description
    subject
    message
    signingMode
    status
    configurationVersion
    structuralVersion
    createdAt
    updatedAt
  }
}
```

```json
{
  "input": {
    "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
    "name": "Internship template"
  },
  "idempotencyKey": "example-action-key-1"
}
```

```json
{
  "data": {
    "saveEnvelopeAsTemplate": {
      "id": "ca15f911-d016-47da-8a30-000000000014",
      "name": "Internship template",
      "description": null,
      "subject": "Please sign the internship agreement",
      "message": null,
      "signingMode": "SEQUENTIAL",
      "status": "DRAFT",
      "configurationVersion": 1,
      "structuralVersion": 1,
      "createdAt": "2026-12-08T08:00:00.000Z",
      "updatedAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "saveEnvelopeAsTemplate"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/templates/template.schema.ts:192](../../../src/modules/templates/template.schema.ts#L192) · [modules/templates/template.resolvers.ts:96](../../../src/modules/templates/template.resolvers.ts#L96) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="gql-mytemplates"></a>

### API-68 · query myTemplates

**SOURCE_VERIFIED** · Owner bearer. Search and page owner templates. Present valid active templates for instantiation. [21. Templates and contacts](#21-templates-and-contacts)

Result [`TemplatePage!`](#model-templatepage). REST counterpart [in Appendix A](#rest-mytemplates).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `first` | `Int` | No | Yes in SDL | `20` | Requested page size. Use the endpoint-specific bounds. |
| `after` | `String` | No | Yes in SDL | — | Opaque server cursor for the same filters and ordering. |
| `status` | [`TemplateStatus`](#model-templatestatus) | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `search` | `String` | No | Yes in SDL | — | Search term for the server filter. Reset the cursor when it changes. |
| `sort` | [`TemplateSort`](#model-templatesort) | No | Yes in SDL | `NEWEST` | Use the operation’s workflow section for service-level rules. |

```graphql
query MyTemplates($first: Int) {
  myTemplates(first: $first) {
    items {
      id
      name
      description
      subject
      message
      signingMode
      status
      configurationVersion
      structuralVersion
      createdAt
      updatedAt
    }
    pageInfo {
      hasNextPage
      endCursor
    }
  }
}
```

```json
{
  "first": 20
}
```

```json
{
  "data": {
    "myTemplates": {
      "items": [
        {
          "id": "ca15f911-d016-47da-8a30-000000000014",
          "name": "Internship template",
          "description": null,
          "subject": "Please sign the internship agreement",
          "message": null,
          "signingMode": "SEQUENTIAL",
          "status": "DRAFT",
          "configurationVersion": 1,
          "structuralVersion": 1,
          "createdAt": "2026-12-08T08:00:00.000Z",
          "updatedAt": "2026-12-08T08:00:00.000Z"
        }
      ],
      "pageInfo": {
        "hasNextPage": false,
        "endCursor": null
      }
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "myTemplates"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/templates/template.schema.ts:175](../../../src/modules/templates/template.schema.ts#L175) · [modules/templates/template.resolvers.ts:24](../../../src/modules/templates/template.resolvers.ts#L24) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="gql-createtemplate"></a>

### API-69 · mutation createTemplate

**SOURCE_VERIFIED** · Owner bearer. Create reusable working configuration with a new key. [21. Templates and contacts](#21-templates-and-contacts)

Result [`Template!`](#model-template). REST counterpart [in Appendix A](#rest-createtemplate).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `input` | [`CreateTemplateInput!`](#model-createtemplateinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `idempotencyKey` | `String!` | Yes | No | — | Stable key for one logical action. See §9. |

```graphql
mutation CreateTemplate($input: CreateTemplateInput!, $idempotencyKey: String!) {
  createTemplate(input: $input, idempotencyKey: $idempotencyKey) {
    id
    name
    description
    subject
    message
    signingMode
    status
    configurationVersion
    structuralVersion
    createdAt
    updatedAt
  }
}
```

```json
{
  "input": {
    "name": "Internship template",
    "subject": "Please sign the internship agreement"
  },
  "idempotencyKey": "example-action-key-1"
}
```

```json
{
  "data": {
    "createTemplate": {
      "id": "ca15f911-d016-47da-8a30-000000000014",
      "name": "Internship template",
      "description": null,
      "subject": "Please sign the internship agreement",
      "message": null,
      "signingMode": "SEQUENTIAL",
      "status": "DRAFT",
      "configurationVersion": 1,
      "structuralVersion": 1,
      "createdAt": "2026-12-08T08:00:00.000Z",
      "updatedAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "createTemplate"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/templates/template.schema.ts:186](../../../src/modules/templates/template.schema.ts#L186) · [modules/templates/template.resolvers.ts:46](../../../src/modules/templates/template.resolvers.ts#L46) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="gql-templatepreparation"></a>

### API-70 · query templatePreparation

**SOURCE_VERIFIED** · Owner bearer. Load template metadata, source, placeholders and working fields as one configuration. [21. Templates and contacts](#21-templates-and-contacts)

Result [`TemplatePreparation!`](#model-templatepreparation). REST counterpart [in Appendix A](#rest-templatepreparation).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `id` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
query TemplatePreparation($id: ID!) {
  templatePreparation(id: $id) {
    template {
      id
      name
      recipientCount
      description
      subject
      message
      signingMode
      status
      configurationVersion
      structuralVersion
      createdAt
      updatedAt
    }
    document {
      id
      name
      sourceAssetId
      pageCount
    }
    recipients {
      id
      roleName
      role
      signingOrder
      colorIndex
      defaultName
      defaultEmail
    }
    fields {
      id
      templateId
      templateDocumentId
      recipientId
      type
      label
      placeholder
      pageNumber
      x
      y
      width
      height
      required
      readOnly
      valueSource
      configuration
      radioGroupId
      createdAt
      updatedAt
    }
  }
}
```

```json
{
  "id": "ca15f911-d016-47da-8a30-000000000020"
}
```

```json
{
  "data": {
    "templatePreparation": {
      "template": {
        "id": "ca15f911-d016-47da-8a30-000000000020",
        "name": "Internship Agreement",
        "recipientCount": 1,
        "description": null,
        "subject": "Please review the internship agreement",
        "message": null,
        "signingMode": "SEQUENTIAL",
        "status": "ACTIVE",
        "configurationVersion": 3,
        "structuralVersion": 3,
        "createdAt": "2026-12-11T09:00:00.000Z",
        "updatedAt": "2026-12-11T09:00:00.000Z"
      },
      "document": {
        "id": "ca15f911-d016-47da-8a30-000000000024",
        "name": "Internship Agreement.pdf",
        "sourceAssetId": "ca15f911-d016-47da-8a30-000000000003",
        "pageCount": 2
      },
      "recipients": [
        {
          "id": "ca15f911-d016-47da-8a30-000000000022",
          "roleName": "Intern",
          "role": "SIGNER",
          "signingOrder": 1,
          "colorIndex": 0,
          "defaultName": null,
          "defaultEmail": null
        }
      ],
      "fields": []
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "templatePreparation"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/templates/template.schema.ts:174](../../../src/modules/templates/template.schema.ts#L174) · [modules/templates/template.resolvers.ts:22](../../../src/modules/templates/template.resolvers.ts#L22) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="gql-attachtemplatedocument"></a>

### API-71 · mutation attachTemplateDocument

**SOURCE_VERIFIED** · Owner bearer. Attach a verified source to an editable template. Clear previous template fields before replacing its source. [21. Templates and contacts](#21-templates-and-contacts)

Result [`TemplateDocument!`](#model-templatedocument). REST counterpart [in Appendix A](#rest-attachtemplatedocument).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `id` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `sourceAssetId` | `ID!` | Yes | No | — | Owned verified source PDF asset UUID. |

```graphql
mutation AttachTemplateDocument($id: ID!, $sourceAssetId: ID!) {
  attachTemplateDocument(id: $id, sourceAssetId: $sourceAssetId) {
    id
    name
    sourceAssetId
    pageCount
  }
}
```

```json
{
  "id": "ca15f911-d016-47da-8a30-000000000020",
  "sourceAssetId": "ca15f911-d016-47da-8a30-000000000003"
}
```

```json
{
  "data": {
    "attachTemplateDocument": {
      "id": "ca15f911-d016-47da-8a30-000000000024",
      "name": "Internship Agreement.pdf",
      "sourceAssetId": "ca15f911-d016-47da-8a30-000000000003",
      "pageCount": 2
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "attachTemplateDocument"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/templates/template.schema.ts:180](../../../src/modules/templates/template.schema.ts#L180) · [modules/templates/template.resolvers.ts:34](../../../src/modules/templates/template.resolvers.ts#L34) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="gql-addtemplaterecipient"></a>

### API-72 · mutation addTemplateRecipient

**SOURCE_VERIFIED** · Owner bearer. Create a named placeholder, then refresh preparation. [21. Templates and contacts](#21-templates-and-contacts)

Result [`TemplateRecipient!`](#model-templaterecipient). REST counterpart [in Appendix A](#rest-addtemplaterecipient).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `id` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `input` | [`AddTemplateRecipientInput!`](#model-addtemplaterecipientinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation AddTemplateRecipient($id: ID!, $input: AddTemplateRecipientInput!) {
  addTemplateRecipient(id: $id, input: $input) {
    id
    roleName
    role
    signingOrder
    colorIndex
    defaultName
    defaultEmail
  }
}
```

```json
{
  "id": "ca15f911-d016-47da-8a30-000000000020",
  "input": {
    "roleName": "Intern",
    "role": "SIGNER",
    "signingOrder": 1,
    "colorIndex": 0
  }
}
```

```json
{
  "data": {
    "addTemplateRecipient": {
      "id": "ca15f911-d016-47da-8a30-000000000022",
      "roleName": "Intern",
      "role": "SIGNER",
      "signingOrder": 1,
      "colorIndex": 0,
      "defaultName": null,
      "defaultEmail": null
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "addTemplateRecipient"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/templates/template.schema.ts:181](../../../src/modules/templates/template.schema.ts#L181) · [modules/templates/template.resolvers.ts:36](../../../src/modules/templates/template.resolvers.ts#L36) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="gql-reordertemplaterecipients"></a>

### API-73 · mutation reorderTemplateRecipients

**SOURCE_VERIFIED** · Owner bearer. Persist all required placeholder IDs in order. [21. Templates and contacts](#21-templates-and-contacts)

Result [`[TemplateRecipient!]!`](#model-templaterecipient). REST counterpart [in Appendix A](#rest-reordertemplaterecipients).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `id` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `recipientIds` | `[ID!]!` | Yes | No | — | Complete unique ordered IDs of required recipients/placeholders for sequential order. |

```graphql
mutation ReorderTemplateRecipients($id: ID!, $recipientIds: [ID!]!) {
  reorderTemplateRecipients(id: $id, recipientIds: $recipientIds) {
    id
    roleName
    role
    signingOrder
    colorIndex
    defaultName
    defaultEmail
  }
}
```

```json
{
  "id": "ca15f911-d016-47da-8a30-000000000020",
  "recipientIds": [
    "ca15f911-d016-47da-8a30-000000000022"
  ]
}
```

```json
{
  "data": {
    "reorderTemplateRecipients": [
      {
        "id": "ca15f911-d016-47da-8a30-000000000022",
        "roleName": "Intern",
        "role": "SIGNER",
        "signingOrder": 1,
        "colorIndex": 0,
        "defaultName": null,
        "defaultEmail": null
      }
    ]
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "reorderTemplateRecipients"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/templates/template.schema.ts:184](../../../src/modules/templates/template.schema.ts#L184) · [modules/templates/template.resolvers.ts:42](../../../src/modules/templates/template.resolvers.ts#L42) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="gql-updatetemplaterecipient"></a>

### API-74 · mutation updateTemplateRecipient

**SOURCE_VERIFIED** · Owner bearer. Patch a placeholder and refresh preparation. [21. Templates and contacts](#21-templates-and-contacts)

Result [`TemplateRecipient!`](#model-templaterecipient). REST counterpart [in Appendix A](#rest-updatetemplaterecipient).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `id` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `recipientId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `input` | [`UpdateTemplateRecipientInput!`](#model-updatetemplaterecipientinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation UpdateTemplateRecipient($id: ID!, $recipientId: ID!, $input: UpdateTemplateRecipientInput!) {
  updateTemplateRecipient(id: $id, recipientId: $recipientId, input: $input) {
    id
    roleName
    role
    signingOrder
    colorIndex
    defaultName
    defaultEmail
  }
}
```

```json
{
  "id": "ca15f911-d016-47da-8a30-000000000020",
  "recipientId": "ca15f911-d016-47da-8a30-000000000022",
  "input": {
    "roleName": "Intern",
    "defaultName": "Amina Noor"
  }
}
```

```json
{
  "data": {
    "updateTemplateRecipient": {
      "id": "ca15f911-d016-47da-8a30-000000000022",
      "roleName": "Intern",
      "role": "SIGNER",
      "signingOrder": 1,
      "colorIndex": 0,
      "defaultName": "Amina Noor",
      "defaultEmail": null
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "updateTemplateRecipient"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/templates/template.schema.ts:182](../../../src/modules/templates/template.schema.ts#L182) · [modules/templates/template.resolvers.ts:38](../../../src/modules/templates/template.resolvers.ts#L38) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="gql-removetemplaterecipient"></a>

### API-75 · mutation removeTemplateRecipient

**SOURCE_VERIFIED** · Owner bearer. Confirm reassignment or clearing of template fields before removing the placeholder. [21. Templates and contacts](#21-templates-and-contacts)

Result `Boolean!`. REST counterpart [in Appendix A](#rest-removetemplaterecipient).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `id` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `recipientId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `input` | [`RemoveTemplateRecipientInput`](#model-removetemplaterecipientinput) | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation RemoveTemplateRecipient($id: ID!, $recipientId: ID!, $input: RemoveTemplateRecipientInput) {
  removeTemplateRecipient(id: $id, recipientId: $recipientId, input: $input)
}
```

```json
{
  "id": "ca15f911-d016-47da-8a30-000000000020",
  "recipientId": "ca15f911-d016-47da-8a30-000000000022",
  "input": {
    "clearAssignedFields": true
  }
}
```

```json
{
  "data": {
    "removeTemplateRecipient": true
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "removeTemplateRecipient"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/templates/template.schema.ts:183](../../../src/modules/templates/template.schema.ts#L183) · [modules/templates/template.resolvers.ts:40](../../../src/modules/templates/template.resolvers.ts#L40) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="gql-savetemplatefields"></a>

### API-76 · mutation saveTemplateFields

**SOURCE_VERIFIED** · Owner bearer. Persist template geometry atomically using its structural version and a stable action key. [21. Templates and contacts](#21-templates-and-contacts)

Result [`TemplateFieldBatchResult!`](#model-templatefieldbatchresult). REST counterpart [in Appendix A](#rest-savetemplatefields).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `id` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `input` | [`SaveDocumentFieldsInput!`](#model-savedocumentfieldsinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `idempotencyKey` | `String!` | Yes | No | — | Stable key for one logical action. See §9. |

```graphql
mutation SaveTemplateFields($id: ID!, $input: SaveDocumentFieldsInput!, $idempotencyKey: String!) {
  saveTemplateFields(id: $id, input: $input, idempotencyKey: $idempotencyKey) {
    structuralVersion
    configurationVersion
    fields {
      id
      templateId
      templateDocumentId
      recipientId
      type
      label
      placeholder
      pageNumber
      x
      y
      width
      height
      required
      readOnly
      valueSource
      configuration
      radioGroupId
      createdAt
      updatedAt
    }
  }
}
```

```json
{
  "id": "ca15f911-d016-47da-8a30-000000000020",
  "input": {
    "expectedStructuralVersion": 2,
    "operations": [
      {
        "operation": "CREATE",
        "clientId": "ca15f911-d016-47da-8a30-000000000090",
        "field": {
          "recipientId": "ca15f911-d016-47da-8a30-000000000022",
          "type": "SIGNATURE",
          "label": "Intern signature",
          "pageNumber": 1,
          "x": 0.12,
          "y": 0.67,
          "width": 0.25,
          "height": 0.06,
          "required": true,
          "readOnly": false,
          "valueSource": "MANUAL"
        }
      }
    ]
  },
  "idempotencyKey": "template-fields-example-1"
}
```

```json
{
  "data": {
    "saveTemplateFields": {
      "structuralVersion": 3,
      "configurationVersion": 4,
      "fields": [
        {
          "id": "ca15f911-d016-47da-8a30-000000000023",
          "templateId": "ca15f911-d016-47da-8a30-000000000020",
          "templateDocumentId": "ca15f911-d016-47da-8a30-000000000024",
          "recipientId": "ca15f911-d016-47da-8a30-000000000011",
          "type": "SIGNATURE",
          "label": "Intern signature",
          "placeholder": null,
          "pageNumber": 1,
          "x": 0.12,
          "y": 0.67,
          "width": 0.25,
          "height": 0.06,
          "required": true,
          "readOnly": false,
          "valueSource": "MANUAL",
          "configuration": null,
          "radioGroupId": null,
          "createdAt": "2026-12-11T09:00:00.000Z",
          "updatedAt": "2026-12-11T09:00:00.000Z"
        }
      ]
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "saveTemplateFields"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/templates/template.schema.ts:185](../../../src/modules/templates/template.schema.ts#L185) · [modules/templates/template.resolvers.ts:44](../../../src/modules/templates/template.resolvers.ts#L44) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="gql-template"></a>

### API-77 · query template

**SOURCE_VERIFIED** · Owner bearer. Load one template metadata record as owner. [21. Templates and contacts](#21-templates-and-contacts)

Result [`Template!`](#model-template). REST counterpart [in Appendix A](#rest-template).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `id` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
query Template($id: ID!) {
  template(id: $id) {
    id
    name
    description
    subject
    message
    signingMode
    status
    configurationVersion
    structuralVersion
    createdAt
    updatedAt
  }
}
```

```json
{
  "id": "ca15f911-d016-47da-8a30-000000000020"
}
```

```json
{
  "data": {
    "template": {
      "id": "ca15f911-d016-47da-8a30-000000000014",
      "name": "Internship template",
      "description": null,
      "subject": "Please sign the internship agreement",
      "message": null,
      "signingMode": "SEQUENTIAL",
      "status": "DRAFT",
      "configurationVersion": 1,
      "structuralVersion": 1,
      "createdAt": "2026-12-08T08:00:00.000Z",
      "updatedAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "template"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/templates/template.schema.ts:138](../../../src/modules/templates/template.schema.ts#L138) · [modules/templates/template.resolvers.ts:28](../../../src/modules/templates/template.resolvers.ts#L28) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="gql-updatetemplate"></a>

### API-78 · mutation updateTemplate

**SOURCE_VERIFIED** · Owner bearer. Patch a template and refresh validation or list as needed. [21. Templates and contacts](#21-templates-and-contacts)

Result [`Template!`](#model-template). REST counterpart [in Appendix A](#rest-updatetemplate).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `id` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `input` | [`UpdateTemplateInput!`](#model-updatetemplateinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation UpdateTemplate($id: ID!, $input: UpdateTemplateInput!) {
  updateTemplate(id: $id, input: $input) {
    id
    name
    description
    subject
    message
    signingMode
    status
    configurationVersion
    structuralVersion
    createdAt
    updatedAt
  }
}
```

```json
{
  "id": "ca15f911-d016-47da-8a30-000000000020",
  "input": {
    "description": "Internship program"
  }
}
```

```json
{
  "data": {
    "updateTemplate": {
      "id": "ca15f911-d016-47da-8a30-000000000014",
      "name": "Internship template",
      "description": null,
      "subject": "Please sign the internship agreement",
      "message": null,
      "signingMode": "SEQUENTIAL",
      "status": "DRAFT",
      "configurationVersion": 1,
      "structuralVersion": 1,
      "createdAt": "2026-12-08T08:00:00.000Z",
      "updatedAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "updateTemplate"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/templates/template.schema.ts:187](../../../src/modules/templates/template.schema.ts#L187) · [modules/templates/template.resolvers.ts:55](../../../src/modules/templates/template.resolvers.ts#L55) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="gql-deletetemplate"></a>

### API-79 · mutation deleteTemplate

**SOURCE_VERIFIED** · Owner bearer. Confirm template removal. Existing instantiated envelopes remain independent. [21. Templates and contacts](#21-templates-and-contacts)

Result `Boolean!`. REST counterpart [in Appendix A](#rest-deletetemplate).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `id` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation DeleteTemplate($id: ID!) {
  deleteTemplate(id: $id)
}
```

```json
{
  "id": "ca15f911-d016-47da-8a30-000000000020"
}
```

```json
{
  "data": {
    "deleteTemplate": true
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "deleteTemplate"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/templates/template.schema.ts:188](../../../src/modules/templates/template.schema.ts#L188) · [modules/templates/template.resolvers.ts:64](../../../src/modules/templates/template.resolvers.ts#L64) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="gql-duplicatetemplate"></a>

### API-80 · mutation duplicateTemplate

**SOURCE_VERIFIED** · Owner bearer. Create a new reusable template from an existing one. [21. Templates and contacts](#21-templates-and-contacts)

Result [`Template!`](#model-template). REST counterpart [in Appendix A](#rest-duplicatetemplate).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `id` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `input` | [`DuplicateTemplateInput`](#model-duplicatetemplateinput) | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `idempotencyKey` | `String!` | Yes | No | — | Stable key for one logical action. See §9. |

```graphql
mutation DuplicateTemplate($id: ID!, $input: DuplicateTemplateInput, $idempotencyKey: String!) {
  duplicateTemplate(id: $id, input: $input, idempotencyKey: $idempotencyKey) {
    id
    name
    description
    subject
    message
    signingMode
    status
    configurationVersion
    structuralVersion
    createdAt
    updatedAt
  }
}
```

```json
{
  "id": "ca15f911-d016-47da-8a30-000000000020",
  "input": {
    "name": "Internship template copy"
  },
  "idempotencyKey": "example-action-key-1"
}
```

```json
{
  "data": {
    "duplicateTemplate": {
      "id": "ca15f911-d016-47da-8a30-000000000014",
      "name": "Internship template",
      "description": null,
      "subject": "Please sign the internship agreement",
      "message": null,
      "signingMode": "SEQUENTIAL",
      "status": "DRAFT",
      "configurationVersion": 1,
      "structuralVersion": 1,
      "createdAt": "2026-12-08T08:00:00.000Z",
      "updatedAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "duplicateTemplate"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/templates/template.schema.ts:189](../../../src/modules/templates/template.schema.ts#L189) · [modules/templates/template.resolvers.ts:73](../../../src/modules/templates/template.resolvers.ts#L73) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="gql-validatetemplate"></a>

### API-81 · mutation validateTemplate

**SOURCE_VERIFIED** · Owner bearer. Validate document and placeholders before activation or envelope instantiation. [21. Templates and contacts](#21-templates-and-contacts)

Result [`TemplateValidationResult!`](#model-templatevalidationresult). REST counterpart [in Appendix A](#rest-validatetemplate).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `id` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation ValidateTemplate($id: ID!) {
  validateTemplate(id: $id) {
    valid
    configurationVersion
    structuralVersion
    errors {
      code
      message
      recipientId
      fieldId
    }
    warnings {
      code
      message
      recipientId
      fieldId
    }
  }
}
```

```json
{
  "id": "ca15f911-d016-47da-8a30-000000000020"
}
```

```json
{
  "data": {
    "validateTemplate": {
      "valid": true,
      "configurationVersion": 1,
      "structuralVersion": 1,
      "errors": [],
      "warnings": []
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "validateTemplate"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/templates/template.schema.ts:190](../../../src/modules/templates/template.schema.ts#L190) · [modules/templates/template.resolvers.ts:83](../../../src/modules/templates/template.resolvers.ts#L83) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="gql-createenvelopefromtemplate"></a>

### API-82 · mutation createEnvelopeFromTemplate

**SOURCE_VERIFIED** · Owner bearer. Map placeholders and create a separate envelope draft. [21. Templates and contacts](#21-templates-and-contacts)

Owned active, valid template with a verified source and a matching version.

Result [`EnvelopeFromTemplateResult!`](#model-envelopefromtemplateresult). REST counterpart [in Appendix A](#rest-createenvelopefromtemplate).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `templateId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `input` | [`CreateEnvelopeFromTemplateInput!`](#model-createenvelopefromtemplateinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `idempotencyKey` | `String!` | Yes | No | — | Stable key for one logical action. See §9. |

```graphql
mutation CreateEnvelopeFromTemplate($templateId: ID!, $input: CreateEnvelopeFromTemplateInput!, $idempotencyKey: String!) {
  createEnvelopeFromTemplate(
    templateId: $templateId
    input: $input
    idempotencyKey: $idempotencyKey
  ) {
    envelopeId
    configurationVersion
  }
}
```

```json
{
  "templateId": "ca15f911-d016-47da-8a30-000000000020",
  "input": {
    "expectedConfigurationVersion": 3,
    "title": "Internship Agreement",
    "recipientAssignments": [
      {
        "templateRecipientId": "ca15f911-d016-47da-8a30-000000000022",
        "name": "Amina Noor",
        "email": "amina.noor@example.test"
      }
    ]
  },
  "idempotencyKey": "template-to-envelope-example-1"
}
```

```json
{
  "data": {
    "createEnvelopeFromTemplate": {
      "envelopeId": "ca15f911-d016-47da-8a30-000000000001",
      "configurationVersion": 1
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "createEnvelopeFromTemplate"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/templates/template.schema.ts:191](../../../src/modules/templates/template.schema.ts#L191) · [modules/templates/template.resolvers.ts:87](../../../src/modules/templates/template.resolvers.ts#L87) · [modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/templates/template.service.test.ts](../../../src/modules/templates/template.service.test.ts) · [modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts)

<a id="gql-mycontacts"></a>

### API-83 · query myContacts

**SOURCE_VERIFIED** · Owner bearer. Search or browse the owner contact directory and page with its opaque cursor. [21. Templates and contacts](#21-templates-and-contacts)

Result [`ContactPage!`](#model-contactpage). REST counterpart [in Appendix A](#rest-mycontacts).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `first` | `Int` | No | Yes in SDL | `20` | Requested page size. Use the endpoint-specific bounds. |
| `after` | `String` | No | Yes in SDL | — | Opaque server cursor for the same filters and ordering. |
| `search` | `String` | No | Yes in SDL | — | Search term for the server filter. Reset the cursor when it changes. |
| `sort` | [`ContactSort`](#model-contactsort) | No | Yes in SDL | `NAME` | Use the operation’s workflow section for service-level rules. |

```graphql
query MyContacts($first: Int, $search: String, $sort: ContactSort) {
  myContacts(first: $first, search: $search, sort: $sort) {
    items {
      id
      firstName
      lastName
      email
      phone
      company
      jobTitle
      notes
      createdAt
      updatedAt
    }
    pageInfo {
      hasNextPage
      endCursor
    }
  }
}
```

```json
{
  "first": 20,
  "search": "Amina",
  "sort": "NAME"
}
```

```json
{
  "data": {
    "myContacts": {
      "items": [
        {
          "id": "ca15f911-d016-47da-8a30-000000000021",
          "firstName": "Amina",
          "lastName": "Noor",
          "email": "amina.noor@example.test",
          "phone": null,
          "company": "Example Studio",
          "jobTitle": null,
          "notes": null,
          "createdAt": "2026-12-11T09:00:00.000Z",
          "updatedAt": "2026-12-11T09:00:00.000Z"
        }
      ],
      "pageInfo": {
        "hasNextPage": false,
        "endCursor": null
      }
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "myContacts"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/contacts/contact.graphql.ts:40](../../../src/modules/contacts/contact.graphql.ts#L40) · [modules/contacts/contact.service.ts](../../../src/modules/contacts/contact.service.ts) · [modules/contacts/contact.service.ts:5](../../../src/modules/contacts/contact.service.ts#L5) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/contacts/contact.service.test.ts](../../../src/modules/contacts/contact.service.test.ts)

<a id="gql-contact"></a>

### API-84 · query contact

**SOURCE_VERIFIED** · Owner bearer. Read one contact for an edit form. [21. Templates and contacts](#21-templates-and-contacts)

Result [`Contact!`](#model-contact). REST counterpart [in Appendix A](#rest-contact).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `id` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
query Contact($id: ID!) {
  contact(id: $id) {
    id
    firstName
    lastName
    email
    phone
    company
    jobTitle
    notes
    createdAt
    updatedAt
  }
}
```

```json
{
  "id": "ca15f911-d016-47da-8a30-000000000021"
}
```

```json
{
  "data": {
    "contact": {
      "id": "ca15f911-d016-47da-8a30-000000000021",
      "firstName": "Amina",
      "lastName": "Noor",
      "email": "amina.noor@example.test",
      "phone": null,
      "company": "Example Studio",
      "jobTitle": null,
      "notes": null,
      "createdAt": "2026-12-11T09:00:00.000Z",
      "updatedAt": "2026-12-11T09:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "contact"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |

[modules/contacts/contact.graphql.ts:41](../../../src/modules/contacts/contact.graphql.ts#L41) · [modules/contacts/contact.service.ts](../../../src/modules/contacts/contact.service.ts) · [modules/contacts/contact.service.ts:5](../../../src/modules/contacts/contact.service.ts#L5) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/contacts/contact.service.test.ts](../../../src/modules/contacts/contact.service.test.ts)

<a id="gql-createcontact"></a>

### API-85 · mutation createContact

**SOURCE_VERIFIED** · Owner bearer. Save a contact and invalidate search results. [21. Templates and contacts](#21-templates-and-contacts)

Result [`Contact!`](#model-contact). REST counterpart [in Appendix A](#rest-createcontact).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `input` | [`CreateContactInput!`](#model-createcontactinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation CreateContact($input: CreateContactInput!) {
  createContact(input: $input) {
    id
    firstName
    lastName
    email
    phone
    company
    jobTitle
    notes
    createdAt
    updatedAt
  }
}
```

```json
{
  "input": {
    "firstName": "Amina",
    "lastName": "Noor",
    "email": "amina.noor@example.test",
    "company": "Example Studio"
  }
}
```

```json
{
  "data": {
    "createContact": {
      "id": "ca15f911-d016-47da-8a30-000000000021",
      "firstName": "Amina",
      "lastName": "Noor",
      "email": "amina.noor@example.test",
      "phone": null,
      "company": "Example Studio",
      "jobTitle": null,
      "notes": null,
      "createdAt": "2026-12-11T09:00:00.000Z",
      "updatedAt": "2026-12-11T09:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "createContact"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/contacts/contact.graphql.ts:44](../../../src/modules/contacts/contact.graphql.ts#L44) · [modules/contacts/contact.service.ts](../../../src/modules/contacts/contact.service.ts) · [modules/contacts/contact.service.ts:5](../../../src/modules/contacts/contact.service.ts#L5) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/contacts/contact.service.test.ts](../../../src/modules/contacts/contact.service.test.ts)

<a id="gql-updatecontact"></a>

### API-86 · mutation updateContact

**SOURCE_VERIFIED** · Owner bearer. Patch a contact and update search/detail caches. [21. Templates and contacts](#21-templates-and-contacts)

Result [`Contact!`](#model-contact). REST counterpart [in Appendix A](#rest-updatecontact).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `id` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `input` | [`UpdateContactInput!`](#model-updatecontactinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation UpdateContact($id: ID!, $input: UpdateContactInput!) {
  updateContact(id: $id, input: $input) {
    id
    firstName
    lastName
    email
    phone
    company
    jobTitle
    notes
    createdAt
    updatedAt
  }
}
```

```json
{
  "id": "ca15f911-d016-47da-8a30-000000000021",
  "input": {
    "jobTitle": "Intern"
  }
}
```

```json
{
  "data": {
    "updateContact": {
      "id": "ca15f911-d016-47da-8a30-000000000021",
      "firstName": "Amina",
      "lastName": "Noor",
      "email": "amina.noor@example.test",
      "phone": null,
      "company": "Example Studio",
      "jobTitle": "Intern",
      "notes": null,
      "createdAt": "2026-12-11T09:00:00.000Z",
      "updatedAt": "2026-12-11T09:00:00.000Z"
    }
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "updateContact"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/contacts/contact.graphql.ts:45](../../../src/modules/contacts/contact.graphql.ts#L45) · [modules/contacts/contact.service.ts](../../../src/modules/contacts/contact.service.ts) · [modules/contacts/contact.service.ts:5](../../../src/modules/contacts/contact.service.ts#L5) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/contacts/contact.service.test.ts](../../../src/modules/contacts/contact.service.test.ts)

<a id="gql-deletecontact"></a>

### API-87 · mutation deleteContact

**SOURCE_VERIFIED** · Owner bearer. Confirm removal from the directory and invalidate search. [21. Templates and contacts](#21-templates-and-contacts)

Result `Boolean!`. REST counterpart [in Appendix A](#rest-deletecontact).

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `id` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

```graphql
mutation DeleteContact($id: ID!) {
  deleteContact(id: $id)
}
```

```json
{
  "id": "ca15f911-d016-47da-8a30-000000000021"
}
```

```json
{
  "data": {
    "deleteContact": true
  }
}
```

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "deleteContact"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

| Scenario | Status or extension | Code | Action |
| --- | --- | --- | --- |
| Authentication required | 401 | UNAUTHENTICATED | Refresh once if eligible or sign in. |
| Invalid input, ID or variables | 400 | BAD_USER_INPUT or GraphQL validation | Preserve form state and correct the input. |
| Owned resource unavailable | 404 | NOT_FOUND | Show unavailable and reload the relevant list. |
| Operation-specific conflict | 409 | CONFLICT | Check versions, resource state or idempotency. See §27. |

[modules/contacts/contact.graphql.ts:46](../../../src/modules/contacts/contact.graphql.ts#L46) · [modules/contacts/contact.service.ts](../../../src/modules/contacts/contact.service.ts) · [modules/contacts/contact.service.ts:5](../../../src/modules/contacts/contact.service.ts#L5) · [graphql/apollo.ts](../../../src/graphql/apollo.ts) · [modules/contacts/contact.service.test.ts](../../../src/modules/contacts/contact.service.test.ts)

## Appendix C. GraphQL model tables

SDL nullability and defaults are separate from validation in services. A nullable argument/property may still be rejected for an explicit null by a strict service schema. Only send null to clear properties with documented clear semantics. Omission usually retains patch values.

<a id="model-json"></a>

### JSON scalar

JSON fields can carry primitive values, arrays or objects as constrained by the containing operation. Field batches, configuration, signature values and snapshots have the specific schemas documented in §13, §14, §17 and §18.

<a id="model-acceptelectronicconsentinput"></a>

### AcceptElectronicConsentInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `signingCredential` | `String!` | Yes | No | — | Recipient-scoped session credential from invitation exchange. |
| `confirmElectronicConsent` | `Boolean!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-activityorder"></a>

### ActivityOrder

Values `NEWEST_FIRST`, `OLDEST_FIRST`.

[modules/activity/activity.schema.ts](../../../src/modules/activity/activity.schema.ts)

<a id="model-adddocumentinput"></a>

### AddDocumentInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `assetId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `name` | `String!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

[modules/documents/document.schema.ts](../../../src/modules/documents/document.schema.ts)

<a id="model-addrecipientinput"></a>

### AddRecipientInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `name` | `String!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `email` | `String!` | Yes | No | — | Trimmed valid email where required by service. Check endpoint rules for limits and normalization. |
| `role` | [`RecipientRole!`](#model-recipientrole) | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `phone` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `company` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `jobTitle` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `colorIndex` | `Int` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |

[modules/recipients/recipient.schema.ts](../../../src/modules/recipients/recipient.schema.ts)

<a id="model-addtemplaterecipientinput"></a>

### AddTemplateRecipientInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `roleName` | `String!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `role` | [`RecipientRole!`](#model-recipientrole) | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `signingOrder` | `Int` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `colorIndex` | `Int` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `defaultName` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `defaultEmail` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |

[modules/templates/template.schema.ts](../../../src/modules/templates/template.schema.ts)

<a id="model-approvalview"></a>

### ApprovalView

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `envelopeId` | `ID!` | No | Owner envelope identifier. |
| `revisionId` | `ID!` | No | Use with revision, signing, finalization and artifact operations. |
| `approvedAt` | `String!` | No | Approved At. |
| `status` | `String` | Yes | Server-owned operation or resource status, interpreted with the containing type. |
| `completionAccessToken` | `String` | Yes | Completion Access Token. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-approveenvelopeinput"></a>

### ApproveEnvelopeInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `signingCredential` | `String!` | Yes | No | — | Recipient-scoped session credential from invitation exchange. |
| `revisionId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `confirmApproval` | `Boolean!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-artifactdownloadview"></a>

### ArtifactDownloadView

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `url` | `String!` | No | Temporary download URL. |
| `filename` | `String!` | No | Filename. |
| `mimeType` | `String!` | No | Mime Type. |
| `expiresAt` | `String!` | No | Honor this ISO timestamp wherever the grant or agreement declares it. |

[modules/finalization/finalization.schema.ts](../../../src/modules/finalization/finalization.schema.ts)

<a id="model-authchallengepayload"></a>

### AuthChallengePayload

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `challengeId` | `ID!` | No | Challenge Id. |
| `emailDeliveryStatus` | [`EmailDeliveryStatus!`](#model-emaildeliverystatus) | No | Email Delivery Status. |

modules/auth/auth.schema.ts (historical path: `../../src/modules/auth/auth.schema.ts`)

<a id="model-authpayload"></a>

### AuthPayload

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `accessToken` | `String!` | No | Access Token. |
| `user` | [`User!`](#model-user) | No | User. |
| `emailDeliveryStatus` | [`EmailDeliveryStatus!`](#model-emaildeliverystatus) | No | Email Delivery Status. |

modules/auth/auth.schema.ts (historical path: `../../src/modules/auth/auth.schema.ts`)

<a id="model-completionlinkinfoview"></a>

### CompletionLinkInfoView

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `title` | `String!` | No | Title. |
| `revisionNumber` | `Int!` | No | Revision Number. |
| `canDownloadAuditCertificate` | `Boolean!` | No | Can Download Audit Certificate. |
| `signedDocumentAvailable` | `Boolean!` | No | Signed Document Available. |
| `auditCertificateAvailable` | `Boolean!` | No | Audit Certificate Available. |
| `finalizationStatus` | [`FinalizationStatus!`](#model-finalizationstatus) | No | Finalization Status. |
| `requiredRecipientCount` | `Int!` | No | Required Recipient Count. |
| `completedRecipientCount` | `Int!` | No | Completed Recipient Count. |
| `progressPercent` | `Int!` | No | Show API progress rather than a local completion estimate. |
| `processingStage` | `String!` | No | Processing Stage. |
| `processingMessage` | `String!` | No | Processing Message. |
| `attemptCount` | `Int!` | No | Attempt Count. |
| `startedAt` | `String` | Yes | Started At. |
| `updatedAt` | `String` | Yes | Updated At. |

[modules/finalization/finalization.schema.ts](../../../src/modules/finalization/finalization.schema.ts)

<a id="model-confirmsigningassetuploadinput"></a>

### ConfirmSigningAssetUploadInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `signingCredential` | `String!` | Yes | No | — | Recipient-scoped session credential from invitation exchange. |
| `fieldId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `assetId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-consentacceptanceview"></a>

### ConsentAcceptanceView

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `accepted` | `Boolean!` | No | Accepted. |
| `policyVersion` | `String!` | No | Policy Version. |
| `acceptedAt` | `String!` | No | Accepted At. |
| `idempotentReplay` | `Boolean!` | No | Request has been replayed against recorded state. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-contact"></a>

### Contact

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `id` | `ID!` | No | Resource ID for dependent requests and cache keys. |
| `firstName` | `String!` | No | First Name. |
| `lastName` | `String` | Yes | Last Name. |
| `email` | `String!` | No | Email. |
| `phone` | `String` | Yes | Phone. |
| `company` | `String` | Yes | Company. |
| `jobTitle` | `String` | Yes | Job Title. |
| `notes` | `String` | Yes | Notes. |
| `createdAt` | `String!` | No | Created At. |
| `updatedAt` | `String!` | No | Updated At. |

[modules/contacts/contact.graphql.ts](../../../src/modules/contacts/contact.graphql.ts)

<a id="model-contactpage"></a>

### ContactPage

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `items` | [`[Contact!]!`](#model-contact) | No | Items. |
| `pageInfo` | [`ContactPageInfo!`](#model-contactpageinfo) | No | Use the opaque end cursor when another page is available. |

[modules/contacts/contact.graphql.ts](../../../src/modules/contacts/contact.graphql.ts)

<a id="model-contactpageinfo"></a>

### ContactPageInfo

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `hasNextPage` | `Boolean!` | No | Has Next Page. |
| `endCursor` | `String` | Yes | End Cursor. |

[modules/contacts/contact.graphql.ts](../../../src/modules/contacts/contact.graphql.ts)

<a id="model-contactsort"></a>

### ContactSort

Values `NAME`, `RECENT`.

[modules/contacts/contact.graphql.ts](../../../src/modules/contacts/contact.graphql.ts)

<a id="model-createcontactinput"></a>

### CreateContactInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `firstName` | `String!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `lastName` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `email` | `String!` | Yes | No | — | Trimmed valid email where required by service. Check endpoint rules for limits and normalization. |
| `phone` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `company` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `jobTitle` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `notes` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |

[modules/contacts/contact.graphql.ts](../../../src/modules/contacts/contact.graphql.ts)

<a id="model-createenvelopefromtemplateinput"></a>

### CreateEnvelopeFromTemplateInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `expectedConfigurationVersion` | `Int!` | Yes | No | — | Current configuration version from creator detail or relevant write response. |
| `title` | `String!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `subject` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `message` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `recipientAssignments` | [`[TemplateRecipientAssignmentInput!]`](#model-templaterecipientassignmentinput) | No | Yes in SDL | `[]` | Map owned template placeholders to actual people. Check template readiness and required assignments. |

[modules/templates/template.schema.ts](../../../src/modules/templates/template.schema.ts)

<a id="model-createenvelopeinput"></a>

### CreateEnvelopeInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `title` | `String!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `subject` | `String!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `message` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `signingMode` | [`EnvelopeSigningMode`](#model-envelopesigningmode) | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |

[modules/envelopes/envelope.schema.ts](../../../src/modules/envelopes/envelope.schema.ts)

<a id="model-createsignatureartifactinput"></a>

### CreateSignatureArtifactInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `signingCredential` | `String!` | Yes | No | — | Recipient-scoped session credential from invitation exchange. |
| `method` | [`SignatureArtifactMethod!`](#model-signatureartifactmethod) | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `fieldId` | `ID` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `adoptedText` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `styleId` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `assetId` | `ID` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-createtemplateinput"></a>

### CreateTemplateInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `name` | `String!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `description` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `subject` | `String!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `message` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `signingMode` | [`EnvelopeSigningMode`](#model-envelopesigningmode) | No | Yes in SDL | `SEQUENTIAL` | Use the operation’s workflow section for service-level rules. |

[modules/templates/template.schema.ts](../../../src/modules/templates/template.schema.ts)

<a id="model-creatorsigningpreview"></a>

### CreatorSigningPreview

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `revisionId` | `ID!` | No | Use with revision, signing, finalization and artifact operations. |
| `revisionNumber` | `Int!` | No | Revision Number. |
| `sourceAssetId` | `ID` | Yes | Source Asset Id. |
| `envelopeStatus` | [`EnvelopeStatus!`](#model-envelopestatus) | No | Envelope Status. |
| `recipients` | [`[CreatorSigningPreviewRecipient!]!`](#model-creatorsigningpreviewrecipient) | No | Recipients. |
| `fields` | [`[CreatorSigningPreviewField!]!`](#model-creatorsigningpreviewfield) | No | Canonical returned fields or visible issued fields, depending on scope. |

[modules/revisions/revision.schema.ts](../../../src/modules/revisions/revision.schema.ts)

<a id="model-creatorsigningpreviewfield"></a>

### CreatorSigningPreviewField

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `fieldId` | `ID!` | No | Field Id. |
| `recipientId` | `ID!` | No | Working recipient identifier used for assignment. |
| `type` | [`DocumentFieldType!`](#model-documentfieldtype) | No | Type. |
| `label` | `String` | Yes | Label. |
| `pageNumber` | `Int!` | No | Page Number. |
| `x` | `Float!` | No | X. |
| `y` | `Float!` | No | Y. |
| `width` | `Float!` | No | Width. |
| `height` | `Float!` | No | Height. |
| `required` | `Boolean!` | No | Required. |
| `configuration` | `JSON` | Yes | Configuration. |
| `radioGroupId` | `String` | Yes | Radio Group Id. |
| `value` | `JSON` | Yes | Value. |
| `submittedAt` | `String` | Yes | Submitted At. |
| `signatureMethod` | [`SignatureArtifactMethod`](#model-signatureartifactmethod) | Yes | Signature Method. |
| `signatureText` | `String` | Yes | Signature Text. |
| `signatureStyleId` | `String` | Yes | Signature Style Id. |
| `signaturePreviewUrl` | `String` | Yes | Signature Preview Url. |

[modules/revisions/revision.schema.ts](../../../src/modules/revisions/revision.schema.ts)

<a id="model-creatorsigningpreviewrecipient"></a>

### CreatorSigningPreviewRecipient

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `recipientId` | `ID!` | No | Working recipient identifier used for assignment. |
| `name` | `String!` | No | Name. |
| `role` | [`RecipientRole!`](#model-recipientrole) | No | Role. |
| `status` | [`RevisionRecipientStatus!`](#model-revisionrecipientstatus) | No | Server-owned operation or resource status, interpreted with the containing type. |
| `completedAt` | `String` | Yes | Completed At. |

[modules/revisions/revision.schema.ts](../../../src/modules/revisions/revision.schema.ts)

<a id="model-declineenvelopeinput"></a>

### DeclineEnvelopeInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `signingCredential` | `String!` | Yes | No | — | Recipient-scoped session credential from invitation exchange. |
| `revisionId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `confirmDecline` | `Boolean!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `reason` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-documentfield"></a>

### DocumentField

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `id` | `ID!` | No | Resource ID for dependent requests and cache keys. |
| `envelopeId` | `ID!` | No | Owner envelope identifier. |
| `documentId` | `ID!` | No | Document Id. |
| `recipientId` | `ID!` | No | Working recipient identifier used for assignment. |
| `type` | [`DocumentFieldType!`](#model-documentfieldtype) | No | Type. |
| `label` | `String` | Yes | Label. |
| `placeholder` | `String` | Yes | Placeholder. |
| `pageNumber` | `Int!` | No | Page Number. |
| `x` | `Float!` | No | X. |
| `y` | `Float!` | No | Y. |
| `width` | `Float!` | No | Width. |
| `height` | `Float!` | No | Height. |
| `required` | `Boolean!` | No | Required. |
| `readOnly` | `Boolean!` | No | Disable recipient editing when true. |
| `valueSource` | [`DocumentFieldValueSource!`](#model-documentfieldvaluesource) | No | Value Source. |
| `configuration` | `JSON` | Yes | Configuration. |
| `radioGroupId` | `String` | Yes | Radio Group Id. |
| `createdAt` | `String!` | No | Created At. |
| `updatedAt` | `String!` | No | Updated At. |

[modules/fields/field.schema.ts](../../../src/modules/fields/field.schema.ts)

<a id="model-documentfieldinput"></a>

### DocumentFieldInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `recipientId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `type` | [`DocumentFieldType!`](#model-documentfieldtype) | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `label` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `placeholder` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `pageNumber` | `Int!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `x` | `Float!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `y` | `Float!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `width` | `Float!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `height` | `Float!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `required` | `Boolean` | No | Yes in SDL | `true` | Use the operation’s workflow section for service-level rules. |
| `readOnly` | `Boolean` | No | Yes in SDL | `false` | Use the operation’s workflow section for service-level rules. |
| `valueSource` | [`DocumentFieldValueSource`](#model-documentfieldvaluesource) | No | Yes in SDL | `MANUAL` | Use the operation’s workflow section for service-level rules. |
| `configuration` | `JSON` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `radioGroupId` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |

[modules/fields/field.schema.ts](../../../src/modules/fields/field.schema.ts)

<a id="model-documentfieldtype"></a>

### DocumentFieldType

Values `SIGNATURE`, `INITIALS`, `TEXT`, `FULL_NAME`, `EMAIL`, `DATE_SIGNED`, `TEXTAREA`, `NUMBER`, `DATE`, `CHECKBOX`, `RADIO`, `DROPDOWN`, `ATTACHMENT`.

[modules/fields/field.schema.ts](../../../src/modules/fields/field.schema.ts)

<a id="model-documentfieldvaluesource"></a>

### DocumentFieldValueSource

Values `MANUAL`, `PREFILLED`, `SYSTEM`.

[modules/fields/field.schema.ts](../../../src/modules/fields/field.schema.ts)

<a id="model-documentmutationresult"></a>

### DocumentMutationResult

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `document` | [`EnvelopeDocument`](#model-envelopedocument) | Yes | Document. |
| `configurationVersion` | `Int!` | No | Carry forward into settings, ordering or issuance. |

[modules/documents/document.schema.ts](../../../src/modules/documents/document.schema.ts)

<a id="model-documentsourceasset"></a>

### DocumentSourceAsset

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `id` | `ID!` | No | Resource ID for dependent requests and cache keys. |
| `originalFilename` | `String!` | No | Original Filename. |
| `mimeType` | `String!` | No | Mime Type. |
| `sizeBytes` | `String!` | No | Size Bytes. |
| `checksum` | `String!` | No | Checksum. |
| `verifiedAt` | `String!` | No | Verified At. |

[modules/documents/document.schema.ts](../../../src/modules/documents/document.schema.ts)

<a id="model-duplicatetemplateinput"></a>

### DuplicateTemplateInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `name` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |

[modules/templates/template.schema.ts](../../../src/modules/templates/template.schema.ts)

<a id="model-emaildeliverystatus"></a>

### EmailDeliveryStatus

Values `QUEUED`, `ACCEPTED`, `FAILED`, `NOT_SENT`.

modules/auth/auth.schema.ts (historical path: `../../src/modules/auth/auth.schema.ts`)

<a id="model-envelope"></a>

### Envelope

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `id` | `ID!` | No | Resource ID for dependent requests and cache keys. |
| `creatorId` | `ID!` | No | Creator Id. |
| `title` | `String!` | No | Title. |
| `subject` | `String!` | No | Subject. |
| `message` | `String` | Yes | Message. |
| `status` | [`EnvelopeStatus!`](#model-envelopestatus) | No | Server-owned operation or resource status, interpreted with the containing type. |
| `signingMode` | [`EnvelopeSigningMode!`](#model-envelopesigningmode) | No | Signing Mode. |
| `configurationVersion` | `Int!` | No | Carry forward into settings, ordering or issuance. |
| `structuralVersion` | `Int!` | No | Carry forward into the next field batch. |
| `issuedConfigurationVersion` | `Int` | Yes | Issued Configuration Version. |
| `currentRevisionId` | `ID` | Yes | Current Revision Id. |
| `workingConfigurationDiffersFromIssuedRevision` | `Boolean!` | No | Working Configuration Differs From Issued Revision. |
| `expiresAt` | `String` | Yes | Honor this ISO timestamp wherever the grant or agreement declares it. |
| `sentAt` | `String` | Yes | Sent At. |
| `completedAt` | `String` | Yes | Completed At. |
| `voidedAt` | `String` | Yes | Voided At. |
| `createdAt` | `String!` | No | Created At. |
| `updatedAt` | `String!` | No | Updated At. |
| `document` | [`EnvelopeDocument`](#model-envelopedocument) | Yes | Document. |
| `recipients` | [`[EnvelopeRecipient!]!`](#model-enveloperecipient) | No | Recipients. |

[modules/envelopes/envelope.schema.ts](../../../src/modules/envelopes/envelope.schema.ts)

<a id="model-envelopeactivityfilter"></a>

### EnvelopeActivityFilter

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `eventTypes` | `[String!]` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `recipientId` | `ID` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `revisionId` | `ID` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `from` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `to` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `order` | [`ActivityOrder`](#model-activityorder) | No | Yes in SDL | `NEWEST_FIRST` | Use the operation’s workflow section for service-level rules. |

[modules/activity/activity.schema.ts](../../../src/modules/activity/activity.schema.ts)

<a id="model-envelopeactivityitem"></a>

### EnvelopeActivityItem

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `id` | `ID!` | No | Resource ID for dependent requests and cache keys. |
| `envelopeId` | `ID!` | No | Owner envelope identifier. |
| `eventType` | `String!` | No | Event Type. |
| `actorType` | `String!` | No | Actor Type. |
| `actorName` | `String!` | No | Actor Name. |
| `createdAt` | `String!` | No | Created At. |
| `revisionId` | `ID` | Yes | Use with revision, signing, finalization and artifact operations. |
| `revisionNumber` | `Int` | Yes | Revision Number. |
| `recipientId` | `ID` | Yes | Working recipient identifier used for assignment. |
| `recipientName` | `String` | Yes | Recipient Name. |
| `entityType` | `String` | Yes | Entity Type. |
| `entityId` | `ID` | Yes | Entity Id. |
| `metadata` | `JSON!` | No | Metadata. |
| `ipAddress` | `String` | Yes | Ip Address. |
| `userAgent` | `String` | Yes | User Agent. |

[modules/activity/activity.schema.ts](../../../src/modules/activity/activity.schema.ts)

<a id="model-envelopeactivitypage"></a>

### EnvelopeActivityPage

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `items` | [`[EnvelopeActivityItem!]!`](#model-envelopeactivityitem) | No | Items. |
| `pageInfo` | [`EnvelopeActivityPageInfo!`](#model-envelopeactivitypageinfo) | No | Use the opaque end cursor when another page is available. |

[modules/activity/activity.schema.ts](../../../src/modules/activity/activity.schema.ts)

<a id="model-envelopeactivitypageinfo"></a>

### EnvelopeActivityPageInfo

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `hasNextPage` | `Boolean!` | No | Has Next Page. |
| `endCursor` | `String` | Yes | End Cursor. |

[modules/activity/activity.schema.ts](../../../src/modules/activity/activity.schema.ts)

<a id="model-envelopedashboard"></a>

### EnvelopeDashboard

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `total` | `Int!` | No | Total. |
| `issued` | `Int!` | No | Issued. |
| `completed` | `Int!` | No | Completed. |
| `templateCount` | `Int!` | No | Template Count. |
| `durationSamples` | `Int!` | No | Duration Samples. |
| `averageCompletionHours` | `Float` | Yes | Average Completion Hours. |
| `statuses` | [`[EnvelopeDashboardStatus!]!`](#model-envelopedashboardstatus) | No | Statuses. |
| `days` | [`[EnvelopeDashboardDay!]!`](#model-envelopedashboardday) | No | Days. |

[modules/envelopes/envelope.schema.ts](../../../src/modules/envelopes/envelope.schema.ts)

<a id="model-envelopedashboardday"></a>

### EnvelopeDashboardDay

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `day` | `String!` | No | Day. |
| `created` | `Int!` | No | Created. |
| `sent` | `Int!` | No | Sent. |
| `completed` | `Int!` | No | Completed. |

[modules/envelopes/envelope.schema.ts](../../../src/modules/envelopes/envelope.schema.ts)

<a id="model-envelopedashboardrange"></a>

### EnvelopeDashboardRange

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `from` | `String!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `through` | `String!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

[modules/envelopes/envelope.schema.ts](../../../src/modules/envelopes/envelope.schema.ts)

<a id="model-envelopedashboardstatus"></a>

### EnvelopeDashboardStatus

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `status` | [`EnvelopeStatus!`](#model-envelopestatus) | No | Server-owned operation or resource status, interpreted with the containing type. |
| `count` | `Int!` | No | Count. |

[modules/envelopes/envelope.schema.ts](../../../src/modules/envelopes/envelope.schema.ts)

<a id="model-envelopedocument"></a>

### EnvelopeDocument

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `id` | `ID!` | No | Resource ID for dependent requests and cache keys. |
| `envelopeId` | `ID!` | No | Owner envelope identifier. |
| `sourceAssetId` | `ID!` | No | Source Asset Id. |
| `name` | `String!` | No | Name. |
| `pageCount` | `Int!` | No | Page Count. |
| `sourceAsset` | [`DocumentSourceAsset!`](#model-documentsourceasset) | No | Source Asset. |
| `fields` | [`[DocumentField!]!`](#model-documentfield) | No | Canonical returned fields or visible issued fields, depending on scope. |
| `createdAt` | `String!` | No | Created At. |
| `updatedAt` | `String!` | No | Updated At. |

[modules/documents/document.schema.ts](../../../src/modules/documents/document.schema.ts)

<a id="model-envelopefromtemplateresult"></a>

### EnvelopeFromTemplateResult

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `envelopeId` | `ID!` | No | Owner envelope identifier. |
| `configurationVersion` | `Int!` | No | Carry forward into settings, ordering or issuance. |

[modules/templates/template.schema.ts](../../../src/modules/templates/template.schema.ts)

<a id="model-envelopeissuanceresult"></a>

### EnvelopeIssuanceResult

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `success` | `Boolean!` | No | Success. |
| `envelopeId` | `ID!` | No | Owner envelope identifier. |
| `revisionId` | `ID!` | No | Use with revision, signing, finalization and artifact operations. |
| `revisionNumber` | `Int!` | No | Revision Number. |
| `status` | [`EnvelopeStatus!`](#model-envelopestatus) | No | Server-owned operation or resource status, interpreted with the containing type. |
| `configurationVersion` | `Int!` | No | Carry forward into settings, ordering or issuance. |
| `invitationStatus` | `String!` | No | Invitation Status. |
| `eligibleRecipientCount` | `Int!` | No | Eligible Recipient Count. |
| `issuedAt` | `String!` | No | Issued At. |

[modules/revisions/revision.schema.ts](../../../src/modules/revisions/revision.schema.ts)

<a id="model-envelopepage"></a>

### EnvelopePage

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `items` | [`[Envelope!]!`](#model-envelope) | No | Items. |
| `pageInfo` | [`EnvelopePageInfo!`](#model-envelopepageinfo) | No | Use the opaque end cursor when another page is available. |
| `totalCount` | `Int` | Yes | Optional count for this filter. |

[modules/envelopes/envelope.schema.ts](../../../src/modules/envelopes/envelope.schema.ts)

<a id="model-envelopepageinfo"></a>

### EnvelopePageInfo

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `hasNextPage` | `Boolean!` | No | Has Next Page. |
| `endCursor` | `String` | Yes | End Cursor. |

[modules/envelopes/envelope.schema.ts](../../../src/modules/envelopes/envelope.schema.ts)

<a id="model-enveloperecipient"></a>

### EnvelopeRecipient

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `id` | `ID!` | No | Resource ID for dependent requests and cache keys. |
| `envelopeId` | `ID!` | No | Owner envelope identifier. |
| `name` | `String!` | No | Name. |
| `email` | `String!` | No | Email. |
| `phone` | `String` | Yes | Phone. |
| `company` | `String` | Yes | Company. |
| `jobTitle` | `String` | Yes | Job Title. |
| `role` | [`RecipientRole!`](#model-recipientrole) | No | Role. |
| `colorIndex` | `Int` | Yes | Color Index. |
| `signingOrder` | `Int!` | No | Signing Order. |
| `status` | [`RecipientStatus!`](#model-recipientstatus) | No | Server-owned operation or resource status, interpreted with the containing type. |
| `viewedAt` | `String` | Yes | Viewed At. |
| `signedAt` | `String` | Yes | Signed At. |
| `declinedAt` | `String` | Yes | Declined At. |
| `createdAt` | `String!` | No | Created At. |
| `updatedAt` | `String!` | No | Updated At. |

[modules/recipients/recipient.schema.ts](../../../src/modules/recipients/recipient.schema.ts)

<a id="model-enveloperevisiondetail"></a>

### EnvelopeRevisionDetail

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `id` | `ID!` | No | Resource ID for dependent requests and cache keys. |
| `envelopeId` | `ID!` | No | Owner envelope identifier. |
| `revisionNumber` | `Int!` | No | Revision Number. |
| `configurationVersion` | `Int!` | No | Carry forward into settings, ordering or issuance. |
| `issuedAt` | `String!` | No | Issued At. |
| `reason` | `String` | Yes | Reason. |
| `contentHash` | `String!` | No | Content Hash. |
| `snapshotHash` | `String!` | No | Snapshot Hash. |
| `snapshot` | `JSON` | Yes | Snapshot. |
| `workflowStatus` | [`RevisionWorkflowStatus!`](#model-revisionworkflowstatus) | No | Workflow Status. |
| `recipients` | [`[RevisionRecipientSummary!]!`](#model-revisionrecipientsummary) | No | Recipients. |

[modules/revisions/revision.schema.ts](../../../src/modules/revisions/revision.schema.ts)

<a id="model-enveloperevisionpage"></a>

### EnvelopeRevisionPage

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `items` | [`[EnvelopeRevisionSummary!]!`](#model-enveloperevisionsummary) | No | Items. |
| `pageInfo` | [`EnvelopeRevisionPageInfo!`](#model-enveloperevisionpageinfo) | No | Use the opaque end cursor when another page is available. |

[modules/revisions/revision.schema.ts](../../../src/modules/revisions/revision.schema.ts)

<a id="model-enveloperevisionpageinfo"></a>

### EnvelopeRevisionPageInfo

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `hasNextPage` | `Boolean!` | No | Has Next Page. |
| `endCursor` | `String` | Yes | End Cursor. |

[modules/revisions/revision.schema.ts](../../../src/modules/revisions/revision.schema.ts)

<a id="model-enveloperevisionsummary"></a>

### EnvelopeRevisionSummary

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `id` | `ID!` | No | Resource ID for dependent requests and cache keys. |
| `revisionNumber` | `Int!` | No | Revision Number. |
| `configurationVersion` | `Int!` | No | Carry forward into settings, ordering or issuance. |
| `issuedAt` | `String!` | No | Issued At. |
| `contentHash` | `String!` | No | Content Hash. |
| `snapshotHash` | `String!` | No | Snapshot Hash. |
| `createdById` | `ID!` | No | Created By Id. |
| `workflowStatus` | [`RevisionWorkflowStatus!`](#model-revisionworkflowstatus) | No | Workflow Status. |
| `isCurrent` | `Boolean!` | No | Is Current. |

[modules/revisions/revision.schema.ts](../../../src/modules/revisions/revision.schema.ts)

<a id="model-envelopesigningmode"></a>

### EnvelopeSigningMode

Values `SEQUENTIAL`, `PARALLEL`.

[modules/envelopes/envelope.schema.ts](../../../src/modules/envelopes/envelope.schema.ts)

<a id="model-envelopesort"></a>

### EnvelopeSort

Values `NEWEST`, `OLDEST`.

[modules/envelopes/envelope.schema.ts](../../../src/modules/envelopes/envelope.schema.ts)

<a id="model-envelopestatus"></a>

### EnvelopeStatus

Values `DRAFT`, `SENT`, `IN_PROGRESS`, `FINALIZING`, `COMPLETED`, `DECLINED`, `VOIDED`, `EXPIRED`.

[modules/envelopes/envelope.schema.ts](../../../src/modules/envelopes/envelope.schema.ts)

<a id="model-envelopevalidationissue"></a>

### EnvelopeValidationIssue

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `code` | `String!` | No | Code. |
| `message` | `String!` | No | Message. |
| `recipientId` | `ID` | Yes | Working recipient identifier used for assignment. |
| `fieldId` | `ID` | Yes | Field Id. |

[modules/revisions/revision.schema.ts](../../../src/modules/revisions/revision.schema.ts)

<a id="model-envelopevalidationresult"></a>

### EnvelopeValidationResult

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `valid` | `Boolean!` | No | Valid. |
| `configurationVersion` | `Int!` | No | Carry forward into settings, ordering or issuance. |
| `structuralVersion` | `Int!` | No | Carry forward into the next field batch. |
| `errors` | [`[EnvelopeValidationIssue!]!`](#model-envelopevalidationissue) | No | Present scoped field and workflow validation issues. |
| `warnings` | [`[EnvelopeValidationIssue!]!`](#model-envelopevalidationissue) | No | Warnings. |

[modules/revisions/revision.schema.ts](../../../src/modules/revisions/revision.schema.ts)

<a id="model-exchangesigninginvitationinput"></a>

### ExchangeSigningInvitationInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `invitationToken` | `String!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-fieldmutationresult"></a>

### FieldMutationResult

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `fields` | [`[DocumentField!]!`](#model-documentfield) | No | Canonical returned fields or visible issued fields, depending on scope. |
| `structuralVersion` | `Int!` | No | Carry forward into the next field batch. |

[modules/fields/field.schema.ts](../../../src/modules/fields/field.schema.ts)

<a id="model-fileasset"></a>

### FileAsset

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `id` | `ID!` | No | Resource ID for dependent requests and cache keys. |
| `ownerId` | `ID!` | No | Owner Id. |
| `originalFilename` | `String!` | No | Original Filename. |
| `mimeType` | `String!` | No | Mime Type. |
| `sizeBytes` | `String!` | No | Size Bytes. |
| `checksum` | `String` | Yes | Checksum. |
| `pageCount` | `Int` | Yes | Page Count. |
| `purpose` | [`FilePurpose!`](#model-filepurpose) | No | Purpose. |
| `status` | [`FileStatus!`](#model-filestatus) | No | Server-owned operation or resource status, interpreted with the containing type. |
| `verifiedAt` | `String` | Yes | Verified At. |
| `uploadExpiresAt` | `String` | Yes | Upload Expires At. |
| `createdAt` | `String!` | No | Created At. |

[modules/files/file.schema.ts](../../../src/modules/files/file.schema.ts)

<a id="model-filedownloadrequest"></a>

### FileDownloadRequest

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `downloadUrl` | `String!` | No | Temporary object-storage URL, keep out of persistent state. |
| `expiresAt` | `String!` | No | Honor this ISO timestamp wherever the grant or agreement declares it. |

[modules/files/file.schema.ts](../../../src/modules/files/file.schema.ts)

<a id="model-filepurpose"></a>

### FilePurpose

Values `SOURCE_PDF`.

[modules/files/file.schema.ts](../../../src/modules/files/file.schema.ts)

<a id="model-filerequestheader"></a>

### FileRequestHeader

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `name` | `String!` | No | Name. |
| `value` | `String!` | No | Value. |

[modules/files/file.schema.ts](../../../src/modules/files/file.schema.ts)

<a id="model-filestatus"></a>

### FileStatus

Values `PENDING`, `UPLOADED`, `READY`, `FAILED`, `DELETED`.

[modules/files/file.schema.ts](../../../src/modules/files/file.schema.ts)

<a id="model-fileuploadrequest"></a>

### FileUploadRequest

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `asset` | [`FileAsset!`](#model-fileasset) | No | Asset. |
| `uploadUrl` | `String!` | No | Temporary signed storage PUT destination. |
| `method` | `String!` | No | Method. |
| `requiredHeaders` | [`[FileRequestHeader!]!`](#model-filerequestheader) | No | Required Headers. |
| `expiresAt` | `String!` | No | Honor this ISO timestamp wherever the grant or agreement declares it. |

[modules/files/file.schema.ts](../../../src/modules/files/file.schema.ts)

<a id="model-finalizationartifacttype"></a>

### FinalizationArtifactType

Values `SIGNED_PDF`, `AUDIT_CERTIFICATE`, `COMBINED_PACKAGE`.

[modules/finalization/finalization.schema.ts](../../../src/modules/finalization/finalization.schema.ts)

<a id="model-finalizationartifactview"></a>

### FinalizationArtifactView

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `artifactType` | [`FinalizationArtifactType!`](#model-finalizationartifacttype) | No | Artifact Type. |
| `filename` | `String!` | No | Filename. |
| `mimeType` | `String!` | No | Mime Type. |
| `sizeBytes` | `String!` | No | Size Bytes. |
| `pageCount` | `Int` | Yes | Page Count. |
| `checksumSha256` | `String!` | No | Published checksum for integrity display or verification. |
| `renderingVersion` | `Int!` | No | Rendering Version. |
| `publishedAt` | `String!` | No | Published At. |

[modules/finalization/finalization.schema.ts](../../../src/modules/finalization/finalization.schema.ts)

<a id="model-finalizationstatus"></a>

### FinalizationStatus

Values `NOT_REQUIRED`, `PENDING`, `PROCESSING`, `COMPLETED`, `FAILED`.

[modules/finalization/finalization.schema.ts](../../../src/modules/finalization/finalization.schema.ts)

<a id="model-finalizationstatusview"></a>

### FinalizationStatusView

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `revisionId` | `ID!` | No | Use with revision, signing, finalization and artifact operations. |
| `signingStatus` | `String!` | No | Signing Status. |
| `finalizationStatus` | [`FinalizationStatus!`](#model-finalizationstatus) | No | Finalization Status. |
| `requiredRecipientCount` | `Int!` | No | Required Recipient Count. |
| `completedRecipientCount` | `Int!` | No | Completed Recipient Count. |
| `signedDocumentAvailable` | `Boolean!` | No | Signed Document Available. |
| `auditCertificateAvailable` | `Boolean!` | No | Audit Certificate Available. |
| `progressPercent` | `Int!` | No | Show API progress rather than a local completion estimate. |
| `processingStage` | `String!` | No | Processing Stage. |
| `processingMessage` | `String!` | No | Processing Message. |
| `attemptCount` | `Int!` | No | Attempt Count. |
| `startedAt` | `String` | Yes | Started At. |
| `updatedAt` | `String` | Yes | Updated At. |
| `canRetry` | `Boolean!` | No | Can Retry. |
| `errorCode` | `String` | Yes | Error Code. |

[modules/finalization/finalization.schema.ts](../../../src/modules/finalization/finalization.schema.ts)

<a id="model-health"></a>

### Health

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `success` | `Boolean!` | No | Success. |
| `message` | `String!` | No | Message. |
| `uptime` | `Float!` | No | Uptime. |
| `timestamp` | `String!` | No | Timestamp. |

[modules/health/health.schema.ts](../../../src/modules/health/health.schema.ts)

<a id="model-integrityview"></a>

### IntegrityView

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `matches` | `Boolean!` | No | Matches. |
| `algorithm` | `String!` | No | Algorithm. |
| `artifactType` | [`FinalizationArtifactType!`](#model-finalizationartifacttype) | No | Artifact Type. |
| `revisionNumber` | `Int!` | No | Revision Number. |

[modules/finalization/finalization.schema.ts](../../../src/modules/finalization/finalization.schema.ts)

<a id="model-invitationemailstatus"></a>

### InvitationEmailStatus

Values `NOT_SENT`, `QUEUED`, `SENDING`, `SENT`, `ACCEPTED`, `WAITING`, `RETRY_SCHEDULED`, `REVOKED`, `FAILED`, `SUPPRESSED`.

[modules/revisions/revision.schema.ts](../../../src/modules/revisions/revision.schema.ts)

<a id="model-jobstatus"></a>

### JobStatus

Values `PENDING`, `PROCESSING`, `COMPLETED`, `FAILED`.

[modules/finalization/finalization.schema.ts](../../../src/modules/finalization/finalization.schema.ts)

<a id="model-logininput"></a>

### LoginInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `email` | `String!` | Yes | No | — | Trimmed valid email where required by service. Check endpoint rules for limits and normalization. |
| `password` | `String!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

modules/auth/auth.schema.ts (historical path: `../../src/modules/auth/auth.schema.ts`)

<a id="model-passwordsigninresult"></a>

### PasswordSignInResult

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `session` | [`AuthPayload`](#model-authpayload) | Yes | Session. |
| `challenge` | [`AuthChallengePayload`](#model-authchallengepayload) | Yes | Challenge. |
| `emailVerified` | `Boolean!` | No | Email Verified. |

modules/auth/auth.schema.ts (historical path: `../../src/modules/auth/auth.schema.ts`)

<a id="model-recipientmutationresult"></a>

### RecipientMutationResult

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `recipient` | [`EnvelopeRecipient`](#model-enveloperecipient) | Yes | Recipient. |
| `configurationVersion` | `Int!` | No | Carry forward into settings, ordering or issuance. |

[modules/recipients/recipient.schema.ts](../../../src/modules/recipients/recipient.schema.ts)

<a id="model-recipientrole"></a>

### RecipientRole

Values `SIGNER`, `APPROVER`, `CC`.

[modules/recipients/recipient.schema.ts](../../../src/modules/recipients/recipient.schema.ts)

<a id="model-recipientstatus"></a>

### RecipientStatus

Values `PENDING`, `SENT`, `VIEWED`, `SIGNED`, `APPROVED`, `DECLINED`.

[modules/recipients/recipient.schema.ts](../../../src/modules/recipients/recipient.schema.ts)

<a id="model-reissueenvelopeinput"></a>

### ReissueEnvelopeInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `expectedConfigurationVersion` | `Int!` | Yes | No | — | Current configuration version from creator detail or relevant write response. |
| `expectedCurrentRevisionId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `reason` | `String!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `confirmReissue` | `Boolean!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

[modules/revisions/revision.schema.ts](../../../src/modules/revisions/revision.schema.ts)

<a id="model-removedocumentinput"></a>

### RemoveDocumentInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `clearExistingFields` | `Boolean` | No | Yes in SDL | `false` | Explicit confirmation to clear working fields on source change. |

[modules/documents/document.schema.ts](../../../src/modules/documents/document.schema.ts)

<a id="model-removerecipientinput"></a>

### RemoveRecipientInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `clearAssignedFields` | `Boolean` | No | Yes in SDL | `false` | Explicit confirmation for removal/reassignment that clears working field assignments. |

[modules/recipients/recipient.schema.ts](../../../src/modules/recipients/recipient.schema.ts)

<a id="model-removetemplaterecipientinput"></a>

### RemoveTemplateRecipientInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `reassignTo` | `ID` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `clearAssignedFields` | `Boolean` | No | Yes in SDL | — | Explicit confirmation for removal/reassignment that clears working field assignments. |

[modules/templates/template.schema.ts](../../../src/modules/templates/template.schema.ts)

<a id="model-replacedocumentinput"></a>

### ReplaceDocumentInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `assetId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `expectedConfigurationVersion` | `Int!` | Yes | No | — | Current configuration version from creator detail or relevant write response. |
| `clearExistingFields` | `Boolean` | No | Yes in SDL | `false` | Explicit confirmation to clear working fields on source change. |

[modules/documents/document.schema.ts](../../../src/modules/documents/document.schema.ts)

<a id="model-requestfileuploadinput"></a>

### RequestFileUploadInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `filename` | `String!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `mimeType` | `String!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `sizeBytes` | `Int!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `purpose` | [`FilePurpose!`](#model-filepurpose) | Yes | No | — | Use the operation’s workflow section for service-level rules. |

[modules/files/file.schema.ts](../../../src/modules/files/file.schema.ts)

<a id="model-requestsigningassetuploadinput"></a>

### RequestSigningAssetUploadInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `signingCredential` | `String!` | Yes | No | — | Recipient-scoped session credential from invitation exchange. |
| `fieldId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `sizeBytes` | `Int!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-retryfinalizationview"></a>

### RetryFinalizationView

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `revisionId` | `ID!` | No | Use with revision, signing, finalization and artifact operations. |
| `status` | [`JobStatus!`](#model-jobstatus) | No | Server-owned operation or resource status, interpreted with the containing type. |

[modules/finalization/finalization.schema.ts](../../../src/modules/finalization/finalization.schema.ts)

<a id="model-revisionrecipientstatus"></a>

### RevisionRecipientStatus

Values `WAITING`, `ELIGIBLE`, `INVITED`, `VIEWED`, `COMPLETED`, `DECLINED`, `VOIDED`, `EXPIRED`, `SUPERSEDED`.

[modules/revisions/revision.schema.ts](../../../src/modules/revisions/revision.schema.ts)

<a id="model-revisionrecipientsummary"></a>

### RevisionRecipientSummary

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `id` | `ID!` | No | Resource ID for dependent requests and cache keys. |
| `recipientId` | `ID!` | No | Working recipient identifier used for assignment. |
| `name` | `String!` | No | Name. |
| `email` | `String!` | No | Email. |
| `role` | [`RecipientRole!`](#model-recipientrole) | No | Role. |
| `signingOrder` | `Int!` | No | Signing Order. |
| `status` | [`RevisionRecipientStatus!`](#model-revisionrecipientstatus) | No | Server-owned operation or resource status, interpreted with the containing type. |
| `invitationEmailStatus` | [`InvitationEmailStatus!`](#model-invitationemailstatus) | No | Invitation Email Status. |
| `invitationEmailAcceptedAt` | `String` | Yes | Invitation Email Accepted At. |
| `invitationEmailRetryAt` | `String` | Yes | Invitation Email Retry At. |
| `invitedAt` | `String` | Yes | Invited At. |
| `viewedAt` | `String` | Yes | Viewed At. |
| `completedAt` | `String` | Yes | Completed At. |
| `declinedAt` | `String` | Yes | Declined At. |

[modules/revisions/revision.schema.ts](../../../src/modules/revisions/revision.schema.ts)

<a id="model-revisionworkflowstatus"></a>

### RevisionWorkflowStatus

Values `PENDING`, `ACCEPTED`, `IN_PROGRESS`, `COMPLETED`, `DECLINED`, `VOIDED`, `EXPIRED`, `SUPERSEDED`.

[modules/revisions/revision.schema.ts](../../../src/modules/revisions/revision.schema.ts)

<a id="model-savedocumentfieldsinput"></a>

### SaveDocumentFieldsInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `expectedStructuralVersion` | `Int!` | Yes | No | — | Current structural version from envelope, template or the previous batch. |
| `operations` | `[JSON!]!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

[modules/fields/field.schema.ts](../../../src/modules/fields/field.schema.ts)

<a id="model-saveenvelopeastemplateinput"></a>

### SaveEnvelopeAsTemplateInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `envelopeId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `name` | `String!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `description` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |

[modules/templates/template.schema.ts](../../../src/modules/templates/template.schema.ts)

<a id="model-savesigningfieldsinput"></a>

### SaveSigningFieldsInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `signingCredential` | `String!` | Yes | No | — | Recipient-scoped session credential from invitation exchange. |
| `updates` | [`[SigningFieldUpdateInput!]!`](#model-signingfieldupdateinput) | Yes | No | — | Use the operation’s workflow section for service-level rules. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-sendenvelopeinput"></a>

### SendEnvelopeInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `expectedConfigurationVersion` | `Int!` | Yes | No | — | Current configuration version from creator detail or relevant write response. |

[modules/revisions/revision.schema.ts](../../../src/modules/revisions/revision.schema.ts)

<a id="model-signatureartifactmethod"></a>

### SignatureArtifactMethod

Values `TYPED`, `DRAWN`, `UPLOADED`.

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-signatureartifactview"></a>

### SignatureArtifactView

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `artifactId` | `ID!` | No | Artifact Id. |
| `checksum` | `String!` | No | Checksum. |
| `method` | [`SignatureArtifactMethod!`](#model-signatureartifactmethod) | No | Method. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-signingassetuploadresult"></a>

### SigningAssetUploadResult

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `assetId` | `ID!` | No | Asset Id. |
| `uploadUrl` | `String!` | No | Temporary signed storage PUT destination. |
| `method` | `String!` | No | Method. |
| `requiredHeaders` | [`[FileRequestHeader!]!`](#model-filerequestheader) | No | Required Headers. |
| `expiresAt` | `String!` | No | Honor this ISO timestamp wherever the grant or agreement declares it. |
| `maxSizeBytes` | `Int!` | No | Max Size Bytes. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-signingcontextview"></a>

### SigningContextView

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `revisionId` | `ID!` | No | Use with revision, signing, finalization and artifact operations. |
| `revisionNumber` | `Int!` | No | Revision Number. |
| `title` | `String!` | No | Title. |
| `senderName` | `String` | Yes | Sender Name. |
| `recipient` | [`SigningRecipientView!`](#model-signingrecipientview) | No | Recipient. |
| `document` | [`SigningDocumentView!`](#model-signingdocumentview) | No | Document. |
| `consentRequired` | `Boolean!` | No | Consent Required. |
| `consentAccepted` | `Boolean!` | No | Consent Accepted. |
| `consentPolicyVersion` | `String!` | No | Consent Policy Version. |
| `consentText` | `String!` | No | Consent Text. |
| `permissions` | [`SigningPermissions!`](#model-signingpermissions) | No | Permissions. |
| `progress` | [`SigningProgressView!`](#model-signingprogressview) | No | Progress. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-signingdocumentdownloadview"></a>

### SigningDocumentDownloadView

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `downloadUrl` | `String!` | No | Temporary object-storage URL, keep out of persistent state. |
| `expiresAt` | `String!` | No | Honor this ISO timestamp wherever the grant or agreement declares it. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-signingdocumentview"></a>

### SigningDocumentView

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `name` | `String!` | No | Name. |
| `pageCount` | `Int!` | No | Page Count. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-signingexchangeresult"></a>

### SigningExchangeResult

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `signingCredential` | `String!` | No | Signing Credential. |
| `credentialExpiresAt` | `String` | Yes | Credential Expires At. |
| `revisionId` | `ID!` | No | Use with revision, signing, finalization and artifact operations. |
| `revisionRecipientId` | `ID!` | No | Revision Recipient Id. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-signingfieldsaveview"></a>

### SigningFieldSaveView

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `fieldId` | `ID!` | No | Field Id. |
| `value` | `JSON` | Yes | Value. |
| `status` | `String!` | No | Server-owned operation or resource status, interpreted with the containing type. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-signingfieldupdateinput"></a>

### SigningFieldUpdateInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `fieldId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `value` | `JSON` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `signatureArtifactId` | `ID` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-signingfieldview"></a>

### SigningFieldView

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `fieldId` | `ID!` | No | Field Id. |
| `recipientId` | `ID!` | No | Working recipient identifier used for assignment. |
| `assignedToViewer` | `Boolean!` | No | Apply assignment scope in signing UI. |
| `type` | [`DocumentFieldType!`](#model-documentfieldtype) | No | Type. |
| `label` | `String` | Yes | Label. |
| `placeholder` | `String` | Yes | Placeholder. |
| `pageNumber` | `Int!` | No | Page Number. |
| `x` | `Float!` | No | X. |
| `y` | `Float!` | No | Y. |
| `width` | `Float!` | No | Width. |
| `height` | `Float!` | No | Height. |
| `required` | `Boolean!` | No | Required. |
| `readOnly` | `Boolean!` | No | Disable recipient editing when true. |
| `valueSource` | [`DocumentFieldValueSource!`](#model-documentfieldvaluesource) | No | Value Source. |
| `configuration` | `JSON` | Yes | Configuration. |
| `radioGroupId` | `String` | Yes | Radio Group Id. |
| `value` | `JSON` | Yes | Value. |
| `status` | `String!` | No | Server-owned operation or resource status, interpreted with the containing type. |
| `signatureArtifactId` | `ID` | Yes | Signature Artifact Id. |
| `signatureMethod` | [`SignatureArtifactMethod`](#model-signatureartifactmethod) | Yes | Signature Method. |
| `signatureText` | `String` | Yes | Signature Text. |
| `signatureStyleId` | `String` | Yes | Signature Style Id. |
| `signaturePreviewUrl` | `String` | Yes | Signature Preview Url. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-signingorderresult"></a>

### SigningOrderResult

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `signingMode` | [`EnvelopeSigningMode!`](#model-envelopesigningmode) | No | Signing Mode. |
| `configurationVersion` | `Int!` | No | Carry forward into settings, ordering or issuance. |
| `recipients` | [`[EnvelopeRecipient!]!`](#model-enveloperecipient) | No | Recipients. |

[modules/recipients/recipient.schema.ts](../../../src/modules/recipients/recipient.schema.ts)

<a id="model-signingpermissions"></a>

### SigningPermissions

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `canView` | `Boolean!` | No | Can View. |
| `canEditDraftFields` | `Boolean!` | No | Can Edit Draft Fields. |
| `canSubmit` | `Boolean!` | No | Can Submit. |
| `canDecline` | `Boolean!` | No | Can Decline. |
| `canApprove` | `Boolean!` | No | Can Approve. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-signingprogressview"></a>

### SigningProgressView

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `requiredFields` | `Int!` | No | Required Fields. |
| `completedRequiredFields` | `Int!` | No | Completed Required Fields. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-signingrecipientview"></a>

### SigningRecipientView

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `name` | `String!` | No | Name. |
| `email` | `String!` | No | Email. |
| `role` | [`RecipientRole!`](#model-recipientrole) | No | Role. |
| `status` | `String!` | No | Server-owned operation or resource status, interpreted with the containing type. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-signingsubmissionview"></a>

### SigningSubmissionView

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `envelopeId` | `ID!` | No | Owner envelope identifier. |
| `revisionId` | `ID!` | No | Use with revision, signing, finalization and artifact operations. |
| `status` | `String!` | No | Server-owned operation or resource status, interpreted with the containing type. |
| `completedAt` | `String!` | No | Completed At. |
| `completionAccessToken` | `String` | Yes | Completion Access Token. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-signingvalidationissue"></a>

### SigningValidationIssue

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `code` | `String!` | No | Code. |
| `fieldId` | `ID` | Yes | Field Id. |
| `pageNumber` | `Int` | Yes | Page Number. |
| `message` | `String!` | No | Message. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-signingvalidationview"></a>

### SigningValidationView

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `valid` | `Boolean!` | No | Valid. |
| `requiredFieldCount` | `Int!` | No | Required Field Count. |
| `completedRequiredFieldCount` | `Int!` | No | Completed Required Field Count. |
| `errors` | [`[SigningValidationIssue!]!`](#model-signingvalidationissue) | No | Present scoped field and workflow validation issues. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-submitsignatureinput"></a>

### SubmitSignatureInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `signingCredential` | `String!` | Yes | No | — | Recipient-scoped session credential from invitation exchange. |
| `revisionId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `confirmSigningIntent` | `Boolean!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-template"></a>

### Template

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `id` | `ID!` | No | Resource ID for dependent requests and cache keys. |
| `name` | `String!` | No | Name. |
| `recipientCount` | `Int` | Yes | Recipient Count. |
| `description` | `String` | Yes | Description. |
| `subject` | `String!` | No | Subject. |
| `message` | `String` | Yes | Message. |
| `signingMode` | [`EnvelopeSigningMode!`](#model-envelopesigningmode) | No | Signing Mode. |
| `status` | [`TemplateStatus!`](#model-templatestatus) | No | Server-owned operation or resource status, interpreted with the containing type. |
| `configurationVersion` | `Int!` | No | Carry forward into settings, ordering or issuance. |
| `structuralVersion` | `Int!` | No | Carry forward into the next field batch. |
| `createdAt` | `String!` | No | Created At. |
| `updatedAt` | `String!` | No | Updated At. |

[modules/templates/template.schema.ts](../../../src/modules/templates/template.schema.ts)

<a id="model-templatedocument"></a>

### TemplateDocument

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `id` | `ID!` | No | Resource ID for dependent requests and cache keys. |
| `name` | `String!` | No | Name. |
| `sourceAssetId` | `ID!` | No | Source Asset Id. |
| `pageCount` | `Int!` | No | Page Count. |

[modules/templates/template.schema.ts](../../../src/modules/templates/template.schema.ts)

<a id="model-templatefield"></a>

### TemplateField

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `id` | `ID!` | No | Resource ID for dependent requests and cache keys. |
| `templateId` | `ID!` | No | Template Id. |
| `templateDocumentId` | `ID!` | No | Template Document Id. |
| `recipientId` | `ID!` | No | Working recipient identifier used for assignment. |
| `type` | [`DocumentFieldType!`](#model-documentfieldtype) | No | Type. |
| `label` | `String` | Yes | Label. |
| `placeholder` | `String` | Yes | Placeholder. |
| `pageNumber` | `Int!` | No | Page Number. |
| `x` | `Float!` | No | X. |
| `y` | `Float!` | No | Y. |
| `width` | `Float!` | No | Width. |
| `height` | `Float!` | No | Height. |
| `required` | `Boolean!` | No | Required. |
| `readOnly` | `Boolean!` | No | Disable recipient editing when true. |
| `valueSource` | [`DocumentFieldValueSource!`](#model-documentfieldvaluesource) | No | Value Source. |
| `configuration` | `JSON` | Yes | Configuration. |
| `radioGroupId` | `String` | Yes | Radio Group Id. |
| `createdAt` | `String!` | No | Created At. |
| `updatedAt` | `String!` | No | Updated At. |

[modules/templates/template.schema.ts](../../../src/modules/templates/template.schema.ts)

<a id="model-templatefieldbatchresult"></a>

### TemplateFieldBatchResult

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `structuralVersion` | `Int!` | No | Carry forward into the next field batch. |
| `configurationVersion` | `Int!` | No | Carry forward into settings, ordering or issuance. |
| `fields` | [`[TemplateField!]!`](#model-templatefield) | No | Canonical returned fields or visible issued fields, depending on scope. |

[modules/templates/template.schema.ts](../../../src/modules/templates/template.schema.ts)

<a id="model-templatepage"></a>

### TemplatePage

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `items` | [`[Template!]!`](#model-template) | No | Items. |
| `pageInfo` | [`TemplatePageInfo!`](#model-templatepageinfo) | No | Use the opaque end cursor when another page is available. |

[modules/templates/template.schema.ts](../../../src/modules/templates/template.schema.ts)

<a id="model-templatepageinfo"></a>

### TemplatePageInfo

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `hasNextPage` | `Boolean!` | No | Has Next Page. |
| `endCursor` | `String` | Yes | End Cursor. |

[modules/templates/template.schema.ts](../../../src/modules/templates/template.schema.ts)

<a id="model-templatepreparation"></a>

### TemplatePreparation

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `template` | [`Template!`](#model-template) | No | Template. |
| `document` | [`TemplateDocument`](#model-templatedocument) | Yes | Document. |
| `recipients` | [`[TemplateRecipient!]!`](#model-templaterecipient) | No | Recipients. |
| `fields` | [`[TemplateField!]!`](#model-templatefield) | No | Canonical returned fields or visible issued fields, depending on scope. |

[modules/templates/template.schema.ts](../../../src/modules/templates/template.schema.ts)

<a id="model-templaterecipient"></a>

### TemplateRecipient

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `id` | `ID!` | No | Resource ID for dependent requests and cache keys. |
| `roleName` | `String!` | No | Role Name. |
| `role` | [`RecipientRole!`](#model-recipientrole) | No | Role. |
| `signingOrder` | `Int!` | No | Signing Order. |
| `colorIndex` | `Int` | Yes | Color Index. |
| `defaultName` | `String` | Yes | Default Name. |
| `defaultEmail` | `String` | Yes | Default Email. |

[modules/templates/template.schema.ts](../../../src/modules/templates/template.schema.ts)

<a id="model-templaterecipientassignmentinput"></a>

### TemplateRecipientAssignmentInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `templateRecipientId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `name` | `String!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `email` | `String!` | Yes | No | — | Trimmed valid email where required by service. Check endpoint rules for limits and normalization. |
| `contactId` | `ID` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |

[modules/templates/template.schema.ts](../../../src/modules/templates/template.schema.ts)

<a id="model-templatesort"></a>

### TemplateSort

Values `NEWEST`, `OLDEST`.

[modules/templates/template.schema.ts](../../../src/modules/templates/template.schema.ts)

<a id="model-templatestatus"></a>

### TemplateStatus

Values `DRAFT`, `ACTIVE`, `ARCHIVED`.

[modules/templates/template.schema.ts](../../../src/modules/templates/template.schema.ts)

<a id="model-templatevalidationissue"></a>

### TemplateValidationIssue

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `code` | `String!` | No | Code. |
| `message` | `String!` | No | Message. |
| `recipientId` | `ID` | Yes | Working recipient identifier used for assignment. |
| `fieldId` | `ID` | Yes | Field Id. |

[modules/templates/template.schema.ts](../../../src/modules/templates/template.schema.ts)

<a id="model-templatevalidationresult"></a>

### TemplateValidationResult

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `valid` | `Boolean!` | No | Valid. |
| `configurationVersion` | `Int!` | No | Carry forward into settings, ordering or issuance. |
| `structuralVersion` | `Int!` | No | Carry forward into the next field batch. |
| `errors` | [`[TemplateValidationIssue!]!`](#model-templatevalidationissue) | No | Present scoped field and workflow validation issues. |
| `warnings` | [`[TemplateValidationIssue!]!`](#model-templatevalidationissue) | No | Warnings. |

[modules/templates/template.schema.ts](../../../src/modules/templates/template.schema.ts)

<a id="model-updatecontactinput"></a>

### UpdateContactInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `firstName` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `lastName` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `email` | `String` | No | Yes in SDL | — | Trimmed valid email where required by service. Check endpoint rules for limits and normalization. |
| `phone` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `company` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `jobTitle` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `notes` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |

[modules/contacts/contact.graphql.ts](../../../src/modules/contacts/contact.graphql.ts)

<a id="model-updatedocumentfieldinput"></a>

### UpdateDocumentFieldInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `recipientId` | `ID` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `type` | [`DocumentFieldType`](#model-documentfieldtype) | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `label` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `placeholder` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `pageNumber` | `Int` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `x` | `Float` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `y` | `Float` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `width` | `Float` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `height` | `Float` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `required` | `Boolean` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `readOnly` | `Boolean` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `valueSource` | [`DocumentFieldValueSource`](#model-documentfieldvaluesource) | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `configuration` | `JSON` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `radioGroupId` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |

[modules/fields/field.schema.ts](../../../src/modules/fields/field.schema.ts)

<a id="model-updatedocumentinput"></a>

### UpdateDocumentInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `name` | `String!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

[modules/documents/document.schema.ts](../../../src/modules/documents/document.schema.ts)

<a id="model-updateenvelopeinput"></a>

### UpdateEnvelopeInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `title` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `subject` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `message` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `signingMode` | [`EnvelopeSigningMode`](#model-envelopesigningmode) | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `expiresAt` | `String` | No | Yes in SDL | — | ISO date-time; a valid explicit null can clear the working expiration. |
| `expectedConfigurationVersion` | `Int` | No | Yes in SDL | — | Current configuration version from creator detail or relevant write response. |

[modules/envelopes/envelope.schema.ts](../../../src/modules/envelopes/envelope.schema.ts)

<a id="model-updaterecipientinput"></a>

### UpdateRecipientInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `name` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `email` | `String` | No | Yes in SDL | — | Trimmed valid email where required by service. Check endpoint rules for limits and normalization. |
| `phone` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `company` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `jobTitle` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `role` | [`RecipientRole`](#model-recipientrole) | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `expectedConfigurationVersion` | `Int` | No | Yes in SDL | — | Current configuration version from creator detail or relevant write response. |
| `colorIndex` | `Int` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `clearAssignedFields` | `Boolean` | No | Yes in SDL | `false` | Explicit confirmation for removal/reassignment that clears working field assignments. |

[modules/recipients/recipient.schema.ts](../../../src/modules/recipients/recipient.schema.ts)

<a id="model-updatesigningorderinput"></a>

### UpdateSigningOrderInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `signingMode` | [`EnvelopeSigningMode!`](#model-envelopesigningmode) | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `recipientIds` | `[ID!]` | No | Yes in SDL | — | Complete unique ordered IDs of required recipients/placeholders for sequential order. |
| `expectedConfigurationVersion` | `Int!` | Yes | No | — | Current configuration version from creator detail or relevant write response. |

[modules/recipients/recipient.schema.ts](../../../src/modules/recipients/recipient.schema.ts)

<a id="model-updatetemplateinput"></a>

### UpdateTemplateInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `name` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `description` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `subject` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `message` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `signingMode` | [`EnvelopeSigningMode`](#model-envelopesigningmode) | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `status` | [`TemplateStatus`](#model-templatestatus) | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `expectedConfigurationVersion` | `Int` | No | Yes in SDL | — | Current configuration version from creator detail or relevant write response. |

[modules/templates/template.schema.ts](../../../src/modules/templates/template.schema.ts)

<a id="model-updatetemplaterecipientinput"></a>

### UpdateTemplateRecipientInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `roleName` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `role` | [`RecipientRole`](#model-recipientrole) | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `signingOrder` | `Int` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `colorIndex` | `Int` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `defaultName` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |
| `defaultEmail` | `String` | No | Yes in SDL | — | Use the operation’s workflow section for service-level rules. |

[modules/templates/template.schema.ts](../../../src/modules/templates/template.schema.ts)

<a id="model-user"></a>

### User

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `id` | `ID!` | No | Resource ID for dependent requests and cache keys. |
| `email` | `String!` | No | Email. |
| `firstName` | `String!` | No | First Name. |
| `lastName` | `String` | Yes | Last Name. |
| `avatarUrl` | `String` | Yes | Avatar Url. |
| `role` | [`UserRole!`](#model-userrole) | No | Role. |
| `status` | [`UserStatus!`](#model-userstatus) | No | Server-owned operation or resource status, interpreted with the containing type. |
| `emailVerifiedAt` | `String` | Yes | Email Verified At. |
| `lastLoginAt` | `String` | Yes | Last Login At. |
| `createdAt` | `String!` | No | Created At. |
| `updatedAt` | `String!` | No | Updated At. |

[modules/users/user.schema.ts](../../../src/modules/users/user.schema.ts)

<a id="model-userrole"></a>

### UserRole

Values `USER`, `ADMIN`, `SUPER_ADMIN`.

[modules/users/user.schema.ts](../../../src/modules/users/user.schema.ts)

<a id="model-userstatus"></a>

### UserStatus

Values `ACTIVE`, `SUSPENDED`, `DEACTIVATED`.

[modules/users/user.schema.ts](../../../src/modules/users/user.schema.ts)

<a id="model-verifiedsigningassetview"></a>

### VerifiedSigningAssetView

| Field | Type | Nullable | Frontend use |
| --- | --- | --- | --- |
| `assetId` | `ID!` | No | Asset Id. |
| `checksum` | `String!` | No | Checksum. |
| `mimeType` | `String!` | No | Mime Type. |
| `sizeBytes` | `Int!` | No | Size Bytes. |

[modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts)

<a id="model-voidenvelopeinput"></a>

### VoidEnvelopeInput

| Field | Type | Required | Nullable | Default | Validation and use |
| --- | --- | --- | --- | --- | --- |
| `expectedCurrentRevisionId` | `ID!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |
| `reason` | `String!` | Yes | No | — | Use the operation’s workflow section for service-level rules. |

[modules/revisions/revision.schema.ts](../../../src/modules/revisions/revision.schema.ts)
