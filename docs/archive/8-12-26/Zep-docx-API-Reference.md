# Zep docx backend API reference

> Historical record. See the [current documentation](../../README.md) for supported contracts and operational guidance.

## Scope and environment

Zep docx manages a single PDF per envelope, recipient routing, document preparation, immutable issued revisions, signing evidence, and final artifacts. The backend uses TypeScript, Express 5, Apollo Server, GraphQL, Prisma with PostgreSQL, Zod, S3-compatible storage, JOSE authentication, and background outbox/PDF workers. Local HTTP uses port **5000**. REST application routes start at **http://localhost:5000/api/v1**. Health, OAuth and the internal workflow router use the separately mounted URLs in the inventory. GraphQL uses **POST http://localhost:5000/graphql**. The Next.js sample client uses port 4200 and calls the backend on port 5000. [Express assembly](../../../src/app.ts) · [server startup](../../../src/server.ts) · [environment defaults](../../../src/config/env.ts)

The core workflow ends at issuance and invitation queueing. Reference operations outside the core path are included for discovery, with signing and finalization summarized below. All JSON examples use synthetic IDs, values or variable placeholders. None are captured customer responses. Defaults in this guide refer to backend source defaults and may be overridden by deployment configuration. Exact GraphQL types appear at the end and in the accompanying SDL export.

## Authenticate and authorize

1. For a new account, run GraphQL `register` with first name, email and a password of 8–128 Unicode code points that passes the password strength check. Last name is nullable and optional. Registration creates an active account and session, sets the refresh cookie, issues an access token and attempts a verification email. Use a controlled test inbox or email sink. For an existing account, start with `login`.
2. Read `data.register.accessToken` or `data.login.accessToken` and send `Authorization: Bearer {{accessToken}}` on creator operations. Use `me` to read the authenticated user. The auth context verifies the JWT, active account, matching session, revocation, rolling expiry and absolute expiry. Envelope creation has no additional verification or admin gate. Email verification updates the account independently via `verifyEmail(token: ...)`. Signer, approver and CC are recipient roles, separate from platform roles USER, ADMIN and SUPER_ADMIN.
3. Keep Postman's cookie jar enabled. The default refresh cookie is `zep_dot_refresh`, HttpOnly, Path=/, SameSite=Lax and Secure in production or when configured. Domain can be configured. The default access lifetime is 15 minutes, rolling refresh lifetime seven days and absolute session lifetime 30 days. Run the GraphQL `refreshToken` mutation on the same API host with the refresh cookie. Capture `data.refreshToken.accessToken`. Refresh rotates the cookie. Keep the cookie and credentials out of exported shared environments.
4. Google and GitHub entry routes redirect to the provider with a signed state parameter when configured. The callbacks validate the provider parameters and state, set the refresh cookie on success, and redirect to the frontend OAuth callback. Use the cookie to refresh into an access token. Email/password register, login, refresh and email verification have no JSON REST endpoints. A creator using REST for the envelope workflow therefore authenticates with GraphQL or starts from a valid existing token.

Read and write operations scope envelope, files, recipients, fields, templates and revisions to the authenticated owner. An inaccessible ID can intentionally receive the same 404 as an unknown ID. Recipient signing links use a separate restricted credential, scoped to the issued revision and recipient. Completion links use a separate completion access token. Neither belongs in the creator bearer header. Auth resolver (historical path: `../../src/modules/auth/auth.resolver.ts`) · session and email behavior (historical path: `../../src/modules/auth/auth.service.ts`) · cookies (historical path: `../../src/common/security/cookie.ts`) · [auth context](../../../src/graphql/context.ts) · [REST auth](../../../src/common/middleware/auth.middleware.ts)

Email and password flows have operation-specific errors. Duplicate registration returns application 409 `CONFLICT` with `A user with this email already exists`. Bad login credentials return 401 `UNAUTHENTICATED` with `Invalid email or password`. An inactive account returns 403 `FORBIDDEN` with `This account is not active`. Refresh without its cookie returns 401 with `Refresh session not found`. Invalid or expired session and reuse are also 401, with different messages. Email verification rejects an invalid or expired token with application 400 `BAD_USER_INPUT`. Login may send a new-device security notification, so use a test email configuration even when only testing auth. Authentication service (historical path: `../../src/modules/auth/auth.service.ts`)

## Create and send the Internship Agreement

The fixture has a single-page PDF, creator Maya Chen and intern Eli Morgan. Use an isolated test environment and controlled email addresses. The example addresses are fictional. The creator can add their own address as a normal SIGNER via the same add-recipient operation. Run the authentication requests you need individually, then the workflow folder in either collection. Choose the PDF file in the binary PUT, enter its exact byte count in `pdfSizeBytes`, and enter a future offset-bearing expiry in `expirationAt`. The collections guard invitation and email-triggering requests with `allowSend=true`.

| Step | REST workflow | GraphQL workflow | What to retain |
|---|---|---|---|
| Authenticate | Shared GraphQL auth | `login`, optionally `me` | Bearer token and refresh cookie |
| Start the draft | POST /api/v1/envelopes | `createEnvelope` | Envelope ID and versions |
| Authorize upload | POST /api/v1/files/uploads | `requestFileUpload` | Asset ID, URL and required headers |
| Upload bytes | Direct storage PUT | Direct storage PUT | Send identical binary fixture bytes and exact required headers |
| Confirm and inspect | POST /api/v1/files/:id/confirm, GET /api/v1/files/:id | `confirmFileUpload`, `fileAsset` | READY, verified checksum and page count |
| Attach | POST /api/v1/envelopes/:id/document | `addDocument` | Document ID and configuration version |
| Preview original | POST /api/v1/files/:id/download then storage GET | `requestFileDownload` then storage GET | Temporary URL for the authorized original |
| Add signers | POST /api/v1/envelopes/:id/recipients twice | `addRecipient` twice | Maya first, Eli second |
| Configure order | PATCH /api/v1/envelopes/:id/recipients/order | `updateSigningOrder` | Latest configuration version |
| Place required signatures | POST /api/v1/envelopes/:id/fields twice | `addField` twice | Two field IDs and structural version |
| Synchronize | PUT /api/v1/envelopes/:id/fields/batch | `saveFields` | Move both signatures and create required name and system signing date |
| Set invitation and expiry | PATCH /api/v1/envelopes/:id | `updateEnvelope` | Title, subject, message and expiry, with current configuration version for expiry/mode |
| Review and validate | GET /api/v1/envelopes/:id and POST /api/v1/envelopes/:id/validate | `envelope` and `validateEnvelope` | Check document, recipients and fields; retain validation's latest versions |
| Issue | POST /api/v1/envelopes/:id/send | `sendEnvelope` | Revision ID and SENT. Invitation queueing is asynchronous |
| Verify | GET /api/v1/envelopes/:id and GET /api/v1/envelopes/:id/revisions/:revisionId | `envelope` and `envelopeRevision` | Revision recipient and invitation statuses, without exposing the signing link |

REST envelope reads return a summary; use the separate document, recipient and field reads for review. GraphQL `Envelope` also has document and recipient resolvers. Validation is an optional separate read of readiness; send performs validation again inside its transaction. The initial send requires any applicable version to match and creates the snapshot, revision recipient rows, eligible signing sessions and outbox events atomically. In sequential mode Maya is eligible first, and Eli waits for the preceding required recipient. In parallel mode all required recipients are eligible. A CC cannot own signing fields or use the signing flow. See [issuance](../../../src/modules/revisions/revision.service.ts#L278), [readiness](../../../src/modules/revisions/revision.validation.ts) and [outbox worker](../../../src/workers/outbox.worker.ts).

### Documents and storage

The API accepts JSON upload metadata. It does not accept multipart PDF bytes. The create-upload response supplies `PUT` and signed headers. Upload binary bytes directly to the returned URL with no API bearer header. Then confirm via API. Confirmation verifies actual size, MIME/PDF structure, parses supported pages and promotes verified bytes to a private storage object. Creator upload accepts only SOURCE_PDF/application/pdf. The schema hard ceiling is 50 MiB and the service default is 25 MiB. Default signed upload/download URLs last 300 seconds; pending uploads expire after 3,600 seconds by default. Default active pending limit is five, and daily upload quota is 100 MiB. Unsupported PDF shapes or invalid content can fail confirmation independently of metadata validation. Owner download endpoints provide a temporary link and do not stream the PDF as the JSON response.

A verified owned SOURCE_PDF must be READY, with trusted page count/checksum and verification time. Add attaches a working PDF, or reactivates a soft-removed one. The Prisma unique constraint on `Document.envelopeId` and the working-envelope transaction disallow a second active document. Replacing an attached PDF requires the latest configuration version and explicit `clearExistingFields: true` when fields would be cleared. Removal is soft and also uses the explicit clearing flag when applicable. There is no independent DocumentStatus enum; document activity uses its deletion marker and separate FileStatus. [Storage service](../../../src/modules/files/file.service.ts) · [S3 provider](../../../src/infrastructure/storage/s3-storage.provider.ts) · [document service](../../../src/modules/documents/document.service.ts) · [Prisma document model](../../../prisma/schema.prisma#L361)

### Recipients and preparation

Add one recipient per mutation. It takes name, email and one role. Email is trimmed and normalized lowercase; optional contact info does not create a platform account. SIGNER must be assigned at least one **required SIGNATURE** for send readiness. APPROVER completes an approval through signing access. CC is excluded from required order and signature assignment. For sequential mode send the complete, unique ordering of active non-CC recipient IDs. Parallel mode accepts no order list or a supplied complete list. Working edits are ownership- and lifecycle-gated. Changes made to a working configuration where the lifecycle permits editing do not mutate the issued snapshot. Reissue is the explicit operation that installs a new issued snapshot and invalidates superseded access. [Recipients](../../../src/modules/recipients/recipient.service.ts) · [revision transitions](../../../src/modules/revisions/revision.service.ts)

### Field geometry and behavior

Page numbering is **1-based**; x and y measure from the top-left of the page. Coordinates and dimensions are normalized fractions. x/y are finite in [0,1], width/height in (0,1], and all four accept at most six decimal places. Integer millionths are used for write-time bounds, with x+width and y+height at most one page unit. The service checks the active document page count. Send validation rechecks snapshot geometry. An example matching a one-page fixture is `{"recipientId":"{{recipientId1}}","type":"SIGNATURE","pageNumber":1,"x":0.1,"y":0.55,"width":0.3,"height":0.08,"required":true}`.

Common field keys are recipientId, type, pageNumber, x, y, width and height (required); label and placeholder (optional nullable); required (default true); readOnly (false); valueSource (MANUAL); configuration and radioGroupId (optional nullable). Radio requires a nonempty group ID of at most 100 characters; other types cannot set a non-null group. Default length limits are 200 for label and 250 for placeholder. Default configuration budget is 16,384 UTF-8 bytes, field limit 500, batch limit 100, and dropdown option limit 50. Configuration is strict by field type. Use MANUAL/editable for recipient entry, PREFILLED/readOnly for supported creator-supplied values, and SYSTEM/readOnly for DATE_SIGNED. New FULL_NAME and EMAIL fields are manual; existing legacy system identity values can appear on replacement. Creator-prefilled data is attributable to the creator and does not establish recipient consent.

The table lists type-specific input fragments that add to the common geometry and recipient properties. Recipient values are sent later with `saveSigningFields`; configuration is supplied while preparing the envelope.

| Type | Supported configuration and constraints | Accepted value / sample input fragment |
|---|---|---|
| SIGNATURE | No configuration keys | Verified adopted signature artifact ID; `{"type":"SIGNATURE"}` |
| INITIALS | No configuration keys | Verified adopted initials artifact ID with matching purpose; `{"type":"INITIALS"}` |
| TEXT | Optional minLength, maxLength, pattern and prefilledValue | Nonblank string at most 10,000 characters, with configured bounds; `{"type":"TEXT","configuration":{"minLength":2,"maxLength":80}}` |
| TEXTAREA | Same configuration and value constraints as TEXT | `{"type":"TEXTAREA","configuration":{"maxLength":500}}` |
| FULL_NAME | No configuration keys | Nonblank string at most 10,000 characters; `{"type":"FULL_NAME"}` |
| EMAIL | No configuration keys | Valid email string; `{"type":"EMAIL"}` |
| DATE_SIGNED | No configuration keys; SYSTEM and readOnly required | System-populated signing date; `{"type":"DATE_SIGNED","valueSource":"SYSTEM","readOnly":true}` |
| NUMBER | Optional minimum, maximum, step and prefilledValue | Finite number, configured bounds and step relative to minimum or zero; `{"type":"NUMBER","configuration":{"minimum":0,"maximum":40,"step":0.5}}` |
| DATE | Optional minimum, maximum and prefilledValue as ISO dates | ISO YYYY-MM-DD within bounds; `{"type":"DATE","configuration":{"minimum":"2026-12-01"}}` |
| CHECKBOX | Optional Boolean prefilledValue | Boolean; a required manual checkbox must be true to submit; `{"type":"CHECKBOX","required":false}` |
| RADIO | Required optionValue and radioGroupId; optional prefilledValue. Unique bounded choices per group | Exact optionValue string, at most one selection per group; `{"type":"RADIO","radioGroupId":"schedule","configuration":{"optionValue":"PART_TIME"}}` |
| DROPDOWN | Required options array with at least two distinct values, optional prefilledValue that matches a choice | Option value string; `{"type":"DROPDOWN","configuration":{"options":[{"value":"A","label":"Morning"},{"value":"B","label":"Afternoon"}]}}` |
| ATTACHMENT | Optional allowedMimeTypes and maxSizeBytes metadata; no signing value upload flow implemented | Preparation only; `{"type":"ATTACHMENT","required":false,"configuration":{"allowedMimeTypes":["application/pdf"],"maxSizeBytes":1048576}}` |

Text limits are integer 0–100,000 and ordered; patterns are bounded to 128 characters, compilable and exclude backreferences/lookarounds. Numeric constraints are bounded by the safe integer magnitude, nonnegative, with positive step and ordered minimum/maximum. Date bounds must be valid and ordered. Choice IDs are trimmed nonempty up to 100 characters; option labels are nonempty within the field-label limit. A MIME list contains at most 20 unique bounded MIME types; maxSizeBytes is a positive safe integer. A required manual ATTACHMENT cannot be completed by the implemented recipient value rules. [Field input validation](../../../src/modules/fields/field.validation.ts) · [batch service](../../../src/modules/fields/field.service.ts) · [recipient value rules](../../../src/modules/signing/signing-field-values.ts)

### Lifecycle and notifications

| Status family | Values and examples |
|---|---|
| Envelope | DRAFT (working preparation); SENT (issued); IN_PROGRESS (recipient activity); FINALIZING (required actions complete and PDF job queued/running); COMPLETED (published agreement and audit certificate); DECLINED (recipient declined); VOIDED (sender voided active agreement); EXPIRED (expiry passed and active sessions closed). |
| Working recipient | PENDING, SENT, VIEWED, SIGNED, APPROVED, DECLINED are the schema's working-recipient enum. For the issued workflow, inspect revision recipients instead of assuming the working-recipient mirror is the authoritative progress. |
| Revision recipient | WAITING (predecessor must complete); ELIGIBLE (may receive invite); INVITED (invitation accepted by provider); VIEWED (opened); COMPLETED (signed/approved); DECLINED; VOIDED; EXPIRED; SUPERSEDED (new revision replaced this one). |
| Revision workflow projection | GraphQL declares PENDING, ACCEPTED, IN_PROGRESS, COMPLETED, DECLINED, VOIDED, EXPIRED and SUPERSEDED. The current list/detail service derives PENDING, IN_PROGRESS, COMPLETED, DECLINED or SUPERSEDED from the revision and recipient rows. There is no independent stored Prisma revision-status enum. |
| Invitation email | The SDL includes NOT_SENT, WAITING, QUEUED, SENDING, SENT, ACCEPTED, RETRY_SCHEDULED, FAILED, SUPPRESSED and REVOKED. The revision detail projector uses ACCEPTED for provider acceptance and does not emit the SENT enum value. QUEUED means outbox work exists; ACCEPTED does not guarantee inbox delivery. |
| File | PENDING (authorized), UPLOADED (verification underway), READY (verified/promoted), FAILED (validation/processing failure), DELETED (unavailable). |
| Signing mode | SEQUENTIAL uses an ordered eligible queue; PARALLEL permits eligible required recipients concurrently. |

Typical progression is DRAFT → SENT → IN_PROGRESS → FINALIZING → COMPLETED. The active workflow may become declined, voided or expired. Ready jobs publish only after validating submitted evidence and both stored output files. Signing writes update draft values owned by the authorized recipient; submitted values/signature assets are protected against overwriting. Creator live preview exposes authorized submitted evidence from the revision. Creation and review have no separate review-state endpoint. `sendEnvelope` is the first issue; a different key for an already issued envelope receives a conflict, while `reissueEnvelope` requires the current revision plus version, reason and explicit confirmation. Resend is an eligible-recipient invitation rotation respecting expiry and resend limits.

The editable email settings are subject and message. Expiry is an optional envelope update. No public dedicated reminder scheduling, notification settings endpoint, batch recipient creation, direct envelope duplication, dedicated add-self or public creator signing-session creation API is registered. Template duplication and creation of an envelope from a template are implemented. A route-level API for uploading recipient signing images exists as GraphQL operations; the actual image bytes go to storage. A combined-package artifact enum in Prisma does not establish public ZIP generation or availability. [Enums](../../../prisma/schema.prisma) · [submission](../../../src/modules/signing/signing.service.ts) · [finalization](../../../src/workers/pdf.worker.ts)

The owner can edit working envelope data, recipients and fields after an envelope is sent. The working-write handlers check ownership, deletion, related records and applicable versions. They do not have a blanket DRAFT-only guard. An automated test also confirms that working fields can be edited after completion. Issued snapshot geometry, submitted evidence and published PDFs remain immutable. Reissue requires an existing current revision, matching revision and configuration tokens, a complete working configuration and changed content. Existing signing access is revoked or superseded as the new revision is installed. [Working envelope write](../../../src/modules/envelopes/envelope.service.ts#L144) · [working-field completion test](../../../src/modules/fields/field.service.test.ts#L178) · [reissue checks](../../../src/modules/revisions/revision.service.ts#L411)

## Transport, errors and concurrency

REST JSON successes use `{"success":true,"message":"…","data":…}` when the controller calls the shared helper. Some DELETE routes return 204 with an empty body. HTML and OAuth redirects are separate shapes. REST errors use `{"success":false,"message":"Validation failed","error":{"code":"BAD_USER_INPUT","details":[{"field":"x","message":"Invalid input"}]}}`. Details are present only when supplied by the underlying error. The API sets X-Request-Id for correlation and standard RateLimit/RateLimit-Policy headers where applicable. JSON body parsing limit is 1 MiB independently of the storage PUT. Requests need Content-Type: application/json when carrying JSON.

GraphQL uses `{"query":"…","operationName":"…","variables":{…}}`. Successful GraphQL JSON has `data` keyed by the selected root field. A resolver-level application error generally returns transport HTTP 200, with `errors[].extensions.code`, `statusCode`, optional `details`, a resolver path and source locations. The root operation’s nullability controls null propagation. A single non-null failing root commonly yields `data:null`; historical or other nullable query fields can produce partial data. A parse, schema validation, coercion, or operation-limit error occurs before resolver execution and may produce HTTP 400 without `data` or application `statusCode`. Global HTTP rejection, including rate limiting, can return the REST-shaped error body to the GraphQL URL. GraphQL responses use private/no-store. Production disables introspection; HTTP batching is disabled. Default limits are depth 8, 15 aliases, 150 fields, 2,000 parser tokens. [REST serialization](../../../src/common/utils/api-response.ts) · [normalizer](../../../src/common/errors/error.normalizer.ts) · [Apollo configuration](../../../src/graphql/apollo.ts) · [operation limits](../../../src/graphql/plugins/operation-limits.plugin.ts)

The global per-client limiter defaults to 200 requests per 60 seconds and counts successes and failures. The exact `/health` path is excluded. Login also has rate limits keyed through the auth limiter (default 5 per 15 minutes), with `Retry-After` when supplied by the limiter. [HTTP limiter](../../../src/common/middleware/rate-limit.middleware.ts) · login limiter (historical path: `../../src/common/rate-limit/auth.rate-limit.ts`)

### Browser integration

Add the frontend's exact origin to the backend's `CORS_ALLOWED_ORIGINS`. Allowed browser requests can send `Authorization`, `Content-Type`, `Idempotency-Key`, the Apollo preflight headers and `X-Signing-Credential`. Browser code can read exposed request ID, rate-limit, retry and `Content-Disposition` headers when the API sends them. Direct transfers to presigned object-storage URLs use the bucket's own CORS settings. [Backend configuration](../../architecture/security.md) · [CORS middleware](../../../src/common/middleware/cors.middleware.ts)

Use credentialed requests for sign-in, refresh and other GraphQL calls that set or use the session cookie. For Angular `HttpClient`, pass `withCredentials: true` to requests scoped to the API. For Next.js browser calls, set `credentials: "include"` with Fetch or `withCredentials: true` with Axios.

```ts
// Angular HttpClient
this.http.post(`${apiBaseUrl}/graphql`, { query, variables }, { withCredentials: true });

// Next.js browser Fetch
await fetch(`${apiBaseUrl}/graphql`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  credentials: "include",
  body: JSON.stringify({ query, variables }),
});
```

Send the bearer token for operations that require one. The refresh cookie is HttpOnly and defaults to Path `/` and the API host when `COOKIE_DOMAIN` is unset. Use HTTPS with `COOKIE_SECURE=true` and keep `COOKIE_SAMESITE=lax` when the frontend and API are same-site. Direct cross-site cookie requests require `COOKIE_SAMESITE=none` with Secure cookies, and browsers may still block third-party cookies. Clients sharing the same API cookie also share the refresh session. Coordinate refresh calls for that session to avoid reuse of a rotated cookie. [Browser credential and cookie rules](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS#third-party_cookies)

The server rejects requests carrying an unlisted `Origin` before routing. Apollo also requires a request that passes its CSRF checks. Use JSON for GraphQL POST bodies. Requests without `Origin` still go through route authentication, authorization and applicable callback signature checks.

For a preflight `403`, compare the browser's `Origin` with the deployed list, including scheme and port. Check that the `OPTIONS` request reaches Express and returns `204`, an exact `Access-Control-Allow-Origin`, and `Access-Control-Allow-Credentials: true`. For a successful preflight followed by a missing refresh session, check the browser's cookie diagnostics, API hostname, HTTPS, SameSite and the client credential option. For a presigned transfer failure, inspect the storage response and its bucket CORS settings.

OAuth defaults to `CLIENT_URL`. If a provider callback supplies `returnTo`, its normalized origin must exactly match a separately configured `TRUSTED_FRONTEND_ORIGINS` entry to choose another frontend. Register the backend callback URLs with Google or GitHub. [Deployment configuration](../operations/legacy-vercel.md#frontend-origin-configuration)

### Idempotency and concurrent writes

The operation inventories show where a key is required. REST uses `Idempotency-Key`; GraphQL operations declare `idempotencyKey` and do not rely on that REST header. The shared key format is 8–255 visible ASCII characters (no spaces). Retention is 24 hours. Scoping is user or revision-recipient actor plus operation plus key. Replaying one successful normalized request returns the stored response. A reused key with a different normalized request returns 409 CONFLICT, as can an in-progress duplicate. Different keys are independent. An identical create with a new key can create another envelope. A new send key cannot bypass the current issued-revision guard.

Batch fields are an atomic combination of CREATE/UPDATE/DELETE using one `expectedStructuralVersion`, with full field replacement for UPDATE and a field ID for DELETE. An optional CREATE clientId must be unique within the batch; each existing field may appear only once. A stale structural version returns 409 and the batch rolls back. Single-field PATCH has no client-supplied version guard and merges against the locked current field; successive changes to the same property are last-write-wins. Envelope structural updates, signing order, document replacement and issue use the applicable configuration version. Configuration and structural tokens are distinct. Re-read before applying a new intent after a conflict. For a request with uncertain delivery, reuse the same request, key and expected version first. [Idempotency validation](../../../src/common/idempotency/idempotency.validation.ts) · [replay and transaction](../../../src/common/idempotency/idempotency.service.ts) · [field writes](../../../src/modules/fields/field.service.ts)

### Postman environment and testing

Import both v2.1 collections and the Local environment from this folder. Configure a local or isolated backend, a test inbox, a fresh PDF fixture, its byte count and future expiration. Set secrets in local/private value fields only. A source upload fixture is a real PDF selected as **binary** in Postman. Preview/download uses the returned signed link in a separate request. Keep the cookie jar enabled. Sample test scripts check status and envelope shape, capture IDs and versions, and treat GraphQL errors separately from transport status. Authentication captures `data.<operation>.accessToken`; creator REST creation reads `data.id`, GraphQL reads `data.createEnvelope.id`; signed upload initialization reads REST `data.asset.id` or GraphQL `data.requestFileUpload.asset.id`. Use the current URL and returned signed Content-Type. A token or URL copied from a response is sensitive.

Keep `idempotencyKey` blank for a fresh GUID per applicable request. Set it temporarily to the same explicit value to test replay; clear it before running unrelated mutations. For concurrency, use two request tabs with the same version and distinct keys. For replay, use the same key and identical payload. The sample collection's capture scripts might update environment versions after one response, so freeze the original value in both tabs for the test. Use negative requests individually; fixtures explicitly depend on account, envelope and revision state.

## Signing and finalization appendix

| Task | Registered APIs and effect |
|---|---|
| Open invitation | REST POST /api/v1/signing/exchange or GraphQL `exchangeSigningInvitation`. Exchange the invitation token for a revision-scoped credential. A creator checks invitation status using revision detail. |
| Read issued agreement | REST signing /context and /fields or GraphQL `signingContext`, `signingFields`. GraphQL `signingDocumentDownloadUrl` grants a temporary source link using the restricted credential. |
| Consent and evidence | REST signing /consent, /signatures and /fields/batch; GraphQL `acceptElectronicConsent`, `requestSigningAssetUpload`, `confirmSigningAssetUpload`, `createSignature`, `saveSigningFields`. PNG upload is direct to storage and must be verified before adopting an asset. Typed artifacts also support text/style metadata. |
| Validate and complete | REST signing /validate, /submit, /approve, /decline and /session/end; GraphQL `validateSigningSubmission`, `submitSignature`, `approveEnvelope`, `declineEnvelope`, `endSigningSession`. Submission may return AWAITING_OTHER_RECIPIENTS or FINALIZATION_READY. |
| Finalization | Creator REST revision /finalization, /artifacts, /signed-document, /audit-certificate and /finalization/retry; equivalent GraphQL finalization status, metadata, secure downloads and retry. `verifyDocumentIntegrity` is GraphQL-only at the registered router level. |
| Recipient completion | GraphQL `completionLinkInfo` and `completionArtifactDownloadUrl` use the completion token where authorized. A separate creator bearer credential does not replace that token. |
| Internal workflow | The shared PDF/outbox worker renders and publishes, verifies storage and schedules final delivery. GET /api/internal/outbox is an internal cron trigger requiring its own configured secret. |

Finalization states returned are NOT_REQUIRED, PENDING, PROCESSING, COMPLETED and FAILED. Processing progresses from QUEUED through revision validation, evidence loading, signed PDF and certificate rendering, upload and verification, to PUBLISHED. An issued source URL or creator preview cannot substitute for the published PDF. [Signing routes](../../../src/modules/signing/signing.routes.ts) · [finalization policy](../../../src/modules/finalization/pdf-job-policy.ts) · [worker](../../../src/workers/pdf.worker.ts)



## Nested request structures

| Container | Property | Requirement |
|---|---|---|
| Field batch operation | operation | CREATE, UPDATE or DELETE, case-sensitive. |
| CREATE | field, clientId | Full valid field properties required; optional unique clientId UUID. |
| UPDATE | field | Full valid replacement, including id UUID. |
| DELETE | id | Existing field UUID. |
| Dropdown options | value, label | Required nonempty bounded strings; distinct values. |
| Signing updates | fieldId, value, signatureArtifactId | Unique fieldId UUID; provide value or artifact ID. Null clears supported ordinary draft values. |
| Recipient assignments | templateRecipientId, name, email | Required UUID, trimmed 1–200 name, valid email up to 254. |
| Activity filter | eventTypes, recipientId, revisionId, from, to, order | Optional event strings, IDs, ISO time bounds and NEWEST_FIRST or OLDEST_FIRST ordering. |

## REST and GraphQL mapping

| Operation | HTTP method and registered route | GraphQL | Implementation / availability |
|---|---|---|---|
| Finalization Status | `GET /api/v1/envelopes/:id/revisions/:revisionId/finalization` | finalizationStatus | Both; [server/src/modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) |
| Envelope Artifacts | `GET /api/v1/envelopes/:id/revisions/:revisionId/artifacts` | envelopeArtifacts | Both; [server/src/modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) |
| Signed Document Download Url | `GET /api/v1/envelopes/:id/revisions/:revisionId/signed-document` | signedDocumentDownloadUrl | Both; [server/src/modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) |
| Audit Certificate Download Url | `GET /api/v1/envelopes/:id/revisions/:revisionId/audit-certificate` | auditCertificateDownloadUrl | Both; [server/src/modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) |
| Retry Finalization | `POST /api/v1/envelopes/:id/revisions/:revisionId/finalization/retry` | retryFinalization | Both; [server/src/modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) |
| Save Envelope As Template | `POST /api/v1/envelopes/:id/save-as-template` | saveEnvelopeAsTemplate | Both; [server/src/modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) |
| Validate Envelope | `POST /api/v1/envelopes/:id/validate` | validateEnvelope | Both; [server/src/modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) |
| Send Envelope | `POST /api/v1/envelopes/:id/send` | sendEnvelope | Both; [server/src/modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) |
| Reissue Envelope | `POST /api/v1/envelopes/:id/reissue` | reissueEnvelope | Both; [server/src/modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) |
| Envelope Revisions | `GET /api/v1/envelopes/:id/revisions` | envelopeRevisions | Both; [server/src/modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) |
| Envelope Revision | `GET /api/v1/envelopes/:id/revisions/:revisionId` | envelopeRevision | Both; [server/src/modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) |
| Resend Invitation | `POST /api/v1/envelopes/:id/recipients/:recipientId/resend` | resendInvitation | Both; [server/src/modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) |
| Void Envelope | `POST /api/v1/envelopes/:id/void` | voidEnvelope | Both; [server/src/modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) |
| Fields | `GET /api/v1/envelopes/:id/fields` | fields | Both; [server/src/modules/fields/field.service.ts](../../../src/modules/fields/field.service.ts) |
| Add Field | `POST /api/v1/envelopes/:id/fields` | addField | Both; [server/src/modules/fields/field.service.ts](../../../src/modules/fields/field.service.ts) |
| Save Fields | `PUT /api/v1/envelopes/:id/fields/batch` | saveFields | Both; [server/src/modules/fields/field.service.ts](../../../src/modules/fields/field.service.ts) |
| Field | `GET /api/v1/envelopes/:id/fields/:fieldId` | field | Both; [server/src/modules/fields/field.service.ts](../../../src/modules/fields/field.service.ts) |
| Update Field | `PATCH /api/v1/envelopes/:id/fields/:fieldId` | updateField | Both; [server/src/modules/fields/field.service.ts](../../../src/modules/fields/field.service.ts) |
| Remove Field | `DELETE /api/v1/envelopes/:id/fields/:fieldId` | removeField | Both; [server/src/modules/fields/field.service.ts](../../../src/modules/fields/field.service.ts) |
| Add Document | `POST /api/v1/envelopes/:id/document` | addDocument | Both; [server/src/modules/documents/document.service.ts](../../../src/modules/documents/document.service.ts) |
| Document | `GET /api/v1/envelopes/:id/document` | document | Both; [server/src/modules/documents/document.service.ts](../../../src/modules/documents/document.service.ts) |
| Update Document | `PATCH /api/v1/envelopes/:id/document` | updateDocument | Both; [server/src/modules/documents/document.service.ts](../../../src/modules/documents/document.service.ts) |
| Replace Document | `POST /api/v1/envelopes/:id/document/replace` | replaceDocument | Both; [server/src/modules/documents/document.service.ts](../../../src/modules/documents/document.service.ts) |
| Remove Document | `DELETE /api/v1/envelopes/:id/document` | removeDocument | Both; [server/src/modules/documents/document.service.ts](../../../src/modules/documents/document.service.ts) |
| Add Recipient | `POST /api/v1/envelopes/:id/recipients` | addRecipient | Both; [server/src/modules/recipients/recipient.service.ts](../../../src/modules/recipients/recipient.service.ts) |
| Recipients | `GET /api/v1/envelopes/:id/recipients` | recipients | Both; [server/src/modules/recipients/recipient.service.ts](../../../src/modules/recipients/recipient.service.ts) |
| Update Signing Order | `PATCH /api/v1/envelopes/:id/recipients/order` | updateSigningOrder | Both; [server/src/modules/recipients/recipient.service.ts](../../../src/modules/recipients/recipient.service.ts) |
| Recipient | `GET /api/v1/envelopes/:id/recipients/:recipientId` | recipient | Both; [server/src/modules/recipients/recipient.service.ts](../../../src/modules/recipients/recipient.service.ts) |
| Update Recipient | `PATCH /api/v1/envelopes/:id/recipients/:recipientId` | updateRecipient | Both; [server/src/modules/recipients/recipient.service.ts](../../../src/modules/recipients/recipient.service.ts) |
| Remove Recipient | `DELETE /api/v1/envelopes/:id/recipients/:recipientId` | removeRecipient | Both; [server/src/modules/recipients/recipient.service.ts](../../../src/modules/recipients/recipient.service.ts) |
| Create Envelope | `POST /api/v1/envelopes` | createEnvelope | Both; [server/src/modules/envelopes/envelope.service.ts](../../../src/modules/envelopes/envelope.service.ts) |
| My Envelopes | `GET /api/v1/envelopes` | myEnvelopes | Both; [server/src/modules/envelopes/envelope.service.ts](../../../src/modules/envelopes/envelope.service.ts) |
| Envelope | `GET /api/v1/envelopes/:id` | envelope | Both; [server/src/modules/envelopes/envelope.service.ts](../../../src/modules/envelopes/envelope.service.ts) |
| Update Envelope | `PATCH /api/v1/envelopes/:id` | updateEnvelope | Both; [server/src/modules/envelopes/envelope.service.ts](../../../src/modules/envelopes/envelope.service.ts) |
| Delete Envelope | `DELETE /api/v1/envelopes/:id` | deleteEnvelope | Both; [server/src/modules/envelopes/envelope.service.ts](../../../src/modules/envelopes/envelope.service.ts) |
| Request File Upload | `POST /api/v1/files/uploads` | requestFileUpload | Both; [server/src/modules/files/file.service.ts](../../../src/modules/files/file.service.ts) |
| Confirm File Upload | `POST /api/v1/files/:id/confirm` | confirmFileUpload | Both; [server/src/modules/files/file.service.ts](../../../src/modules/files/file.service.ts) |
| File Asset | `GET /api/v1/files/:id` | fileAsset | Both; [server/src/modules/files/file.service.ts](../../../src/modules/files/file.service.ts) |
| Request File Download | `POST /api/v1/files/:id/download` | requestFileDownload | Both; [server/src/modules/files/file.service.ts](../../../src/modules/files/file.service.ts) |
| Cancel File Upload | `DELETE /api/v1/files/:id/upload` | cancelFileUpload | Both; [server/src/modules/files/file.service.ts](../../../src/modules/files/file.service.ts) |
| My Templates | `GET /api/v1/templates` | myTemplates | Both; [server/src/modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) |
| Create Template | `POST /api/v1/templates` | createTemplate | Both; [server/src/modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) |
| Template | `GET /api/v1/templates/:id` | template | Both; [server/src/modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) |
| Update Template | `PATCH /api/v1/templates/:id` | updateTemplate | Both; [server/src/modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) |
| Delete Template | `DELETE /api/v1/templates/:id` | deleteTemplate | Both; [server/src/modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) |
| Duplicate Template | `POST /api/v1/templates/:id/duplicate` | duplicateTemplate | Both; [server/src/modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) |
| Validate Template | `POST /api/v1/templates/:id/validate` | validateTemplate | Both; [server/src/modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) |
| Create Envelope From Template | `POST /api/v1/templates/:id/envelopes` | createEnvelopeFromTemplate | Both; [server/src/modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) |
| Exchange Signing Invitation | `POST /api/v1/signing/exchange` | exchangeSigningInvitation | Both; [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) |
| Signing Context | `GET /api/v1/signing/context` | signingContext | Both; [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) |
| Signing Fields | `GET /api/v1/signing/fields` | signingFields | Both; [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) |
| Accept Electronic Consent | `POST /api/v1/signing/consent` | acceptElectronicConsent | Both; [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) |
| Create Signature | `POST /api/v1/signing/signatures` | createSignature | Both; [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) |
| Save Signing Fields | `PATCH /api/v1/signing/fields/batch` | saveSigningFields | Both; [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) |
| Validate Signing Submission | `POST /api/v1/signing/validate` | validateSigningSubmission | Both; [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) |
| Submit Signature | `POST /api/v1/signing/submit` | submitSignature | Both; [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) |
| Approve Envelope | `POST /api/v1/signing/approve` | approveEnvelope | Both; [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) |
| Decline Envelope | `POST /api/v1/signing/decline` | declineEnvelope | Both; [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) |
| End Signing Session | `POST /api/v1/signing/session/end` | endSigningSession | Both; [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) |
| Begin provider OAuth authorization | `GET /auth/google` | — | REST only; server/src/modules/auth/auth.routes.ts:21 (historical path: `../../src/modules/auth/auth.routes.ts`) |
| Finish provider OAuth exchange | `GET /auth/google/callback` | — | REST only; server/src/modules/auth/auth.routes.ts:40 (historical path: `../../src/modules/auth/auth.routes.ts`) |
| Begin provider OAuth authorization | `GET /auth/github` | — | REST only; server/src/modules/auth/auth.routes.ts:89 (historical path: `../../src/modules/auth/auth.routes.ts`) |
| Finish provider OAuth exchange | `GET /auth/github/callback` | — | REST only; server/src/modules/auth/auth.routes.ts:106 (historical path: `../../src/modules/auth/auth.routes.ts`) |
| Health | `GET /health` | health | Both; [server/src/modules/health/health.routes.ts:15](../../../src/modules/health/health.routes.ts#L15) |
| Development-only metrics HTML | `GET /health/dashboard` | — | REST only; [server/src/modules/health/health.routes.ts:31](../../../src/modules/health/health.routes.ts#L31) |
| API landing HTML | `GET /` | — | REST only; [server/src/modules/home/home.routes.ts:9](../../../src/modules/home/home.routes.ts#L9) |
| Process internal PDF and email work | `GET /api/internal/outbox` | — | REST only; server/src/modules/outbox/outbox-cron.routes.ts:15 (historical path: `../../src/modules/outbox/outbox-cron.routes.ts`) |
| Me | — | me | GraphQL only; [server/src/modules/users/user.schema.ts](../../../src/modules/users/user.schema.ts) |
| My Sessions | — | mySessions | GraphQL only; server/src/modules/auth/auth.schema.ts (historical path: `../../src/modules/auth/auth.schema.ts`) |
| My Auth Identities | — | myAuthIdentities | GraphQL only; server/src/modules/auth/auth.schema.ts (historical path: `../../src/modules/auth/auth.schema.ts`) |
| Creator Signing Preview | — | creatorSigningPreview | GraphQL only; [server/src/modules/revisions/revision.schema.ts](../../../src/modules/revisions/revision.schema.ts) |
| Signing Document Download Url | — | signingDocumentDownloadUrl | GraphQL only; [server/src/modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts) |
| Verify Document Integrity | — | verifyDocumentIntegrity | GraphQL only; [server/src/modules/finalization/finalization.schema.ts](../../../src/modules/finalization/finalization.schema.ts) |
| Completion Link Info | — | completionLinkInfo | GraphQL only; [server/src/modules/finalization/finalization.schema.ts](../../../src/modules/finalization/finalization.schema.ts) |
| Completion Artifact Download Url | — | completionArtifactDownloadUrl | GraphQL only; [server/src/modules/finalization/finalization.schema.ts](../../../src/modules/finalization/finalization.schema.ts) |
| Envelope Activity | — | envelopeActivity | GraphQL only; [server/src/modules/activity/activity.schema.ts](../../../src/modules/activity/activity.schema.ts) |
| Update My Profile | — | updateMyProfile | GraphQL only; [server/src/modules/users/user.schema.ts](../../../src/modules/users/user.schema.ts) |
| Register | — | register | GraphQL only; server/src/modules/auth/auth.schema.ts (historical path: `../../src/modules/auth/auth.schema.ts`) |
| Login | — | login | GraphQL only; server/src/modules/auth/auth.schema.ts (historical path: `../../src/modules/auth/auth.schema.ts`) |
| Refresh Token | — | refreshToken | GraphQL only; server/src/modules/auth/auth.schema.ts (historical path: `../../src/modules/auth/auth.schema.ts`) |
| Verify Email | — | verifyEmail | GraphQL only; server/src/modules/auth/auth.schema.ts (historical path: `../../src/modules/auth/auth.schema.ts`) |
| Resend Verification Email | — | resendVerificationEmail | GraphQL only; server/src/modules/auth/auth.schema.ts (historical path: `../../src/modules/auth/auth.schema.ts`) |
| Forgot Password | — | forgotPassword | GraphQL only; server/src/modules/auth/auth.schema.ts (historical path: `../../src/modules/auth/auth.schema.ts`) |
| Reset Password | — | resetPassword | GraphQL only; server/src/modules/auth/auth.schema.ts (historical path: `../../src/modules/auth/auth.schema.ts`) |
| Logout | — | logout | GraphQL only; server/src/modules/auth/auth.schema.ts (historical path: `../../src/modules/auth/auth.schema.ts`) |
| Logout All | — | logoutAll | GraphQL only; server/src/modules/auth/auth.schema.ts (historical path: `../../src/modules/auth/auth.schema.ts`) |
| Revoke Session | — | revokeSession | GraphQL only; server/src/modules/auth/auth.schema.ts (historical path: `../../src/modules/auth/auth.schema.ts`) |
| Change Password | — | changePassword | GraphQL only; server/src/modules/auth/auth.schema.ts (historical path: `../../src/modules/auth/auth.schema.ts`) |
| Unlink Identity | — | unlinkIdentity | GraphQL only; server/src/modules/auth/auth.schema.ts (historical path: `../../src/modules/auth/auth.schema.ts`) |
| Request Signing Asset Upload | — | requestSigningAssetUpload | GraphQL only; [server/src/modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts) |
| Confirm Signing Asset Upload | — | confirmSigningAssetUpload | GraphQL only; [server/src/modules/signing/signing.schema.ts](../../../src/modules/signing/signing.schema.ts) |
| PDF/PNG upload and original/artifact fetch | Direct PUT or GET | — | Signed storage request |
| Snapshot, issuance signing sessions, queue, render, publish | — | — | Internal services and workers |


## Negative testing

Use isolated records and run requests individually. Where the table supplies an application status, GraphQL resolver failures are HTTP 200 with extensions.statusCode. Request-level coercion and global limiting exceptions appear explicitly.

### Missing access token

Use the local test fixture, with a valid owner token unless this test intentionally changes authentication.

REST `GET {{baseUrl}}/api/v1/envelopes/{{envelopeId}}` returns HTTP 401. GraphQL returns HTTP 200 with application status 401.

```json
{
  "query": "query Envelope($id: ID!) {\n  envelope(id: $id) {\n    id\n    creatorId\n    title\n    subject\n    message\n    status\n    signingMode\n    configurationVersion\n    structuralVersion\n    issuedConfigurationVersion\n    currentRevisionId\n    workingConfigurationDiffersFromIssuedRevision\n    expiresAt\n    sentAt\n    completedAt\n    voidedAt\n    createdAt\n    updatedAt\n  }\n}",
  "operationName": "Envelope",
  "variables": {
    "id": "{{envelopeId}}"
  }
}
```
**Representative REST and GraphQL errors** (validation details/locations omitted)

```json
{
  "success": false,
  "message": "Authentication required",
  "error": {
    "code": "UNAUTHENTICATED"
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
[server/src/modules/envelopes/envelope.routes.ts:51](../../../src/modules/envelopes/envelope.routes.ts#L51) · [server/src/modules/envelopes/envelope.repository.test.ts](../../../src/modules/envelopes/envelope.repository.test.ts) · [server/src/modules/envelopes/envelope.resolvers.ts:30](../../../src/modules/envelopes/envelope.resolvers.ts#L30) · [server/src/modules/envelopes/envelope.service.test.ts](../../../src/modules/envelopes/envelope.service.test.ts) · [server/src/modules/envelopes/envelope.service.ts](../../../src/modules/envelopes/envelope.service.ts) · [server/src/modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts) · [server/src/modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts)

### Invalid access token

Use the local test fixture, with a valid owner token unless this test intentionally changes authentication.

REST `GET {{baseUrl}}/api/v1/envelopes/{{envelopeId}}` returns HTTP 401. GraphQL returns HTTP 200 with application status 401.

```json
{
  "query": "query Envelope($id: ID!) {\n  envelope(id: $id) {\n    id\n    creatorId\n    title\n    subject\n    message\n    status\n    signingMode\n    configurationVersion\n    structuralVersion\n    issuedConfigurationVersion\n    currentRevisionId\n    workingConfigurationDiffersFromIssuedRevision\n    expiresAt\n    sentAt\n    completedAt\n    voidedAt\n    createdAt\n    updatedAt\n  }\n}",
  "operationName": "Envelope",
  "variables": {
    "id": "{{envelopeId}}"
  }
}
```
**Representative REST and GraphQL errors** (validation details/locations omitted)

```json
{
  "success": false,
  "message": "Authentication required",
  "error": {
    "code": "UNAUTHENTICATED"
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
[server/src/modules/envelopes/envelope.routes.ts:51](../../../src/modules/envelopes/envelope.routes.ts#L51) · [server/src/modules/envelopes/envelope.repository.test.ts](../../../src/modules/envelopes/envelope.repository.test.ts) · [server/src/modules/envelopes/envelope.resolvers.ts:30](../../../src/modules/envelopes/envelope.resolvers.ts#L30) · [server/src/modules/envelopes/envelope.service.test.ts](../../../src/modules/envelopes/envelope.service.test.ts) · [server/src/modules/envelopes/envelope.service.ts](../../../src/modules/envelopes/envelope.service.ts) · [server/src/modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts) · [server/src/modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts)

### Expired access token

Supply a genuinely expired test JWT in expiredAccessToken.

REST `GET {{baseUrl}}/api/v1/envelopes/{{envelopeId}}` returns HTTP 401. GraphQL returns HTTP 200 with application status 401.

```json
{
  "query": "query Envelope($id: ID!) {\n  envelope(id: $id) {\n    id\n    creatorId\n    title\n    subject\n    message\n    status\n    signingMode\n    configurationVersion\n    structuralVersion\n    issuedConfigurationVersion\n    currentRevisionId\n    workingConfigurationDiffersFromIssuedRevision\n    expiresAt\n    sentAt\n    completedAt\n    voidedAt\n    createdAt\n    updatedAt\n  }\n}",
  "operationName": "Envelope",
  "variables": {
    "id": "{{envelopeId}}"
  }
}
```
**Representative REST and GraphQL errors** (validation details/locations omitted)

```json
{
  "success": false,
  "message": "Authentication required",
  "error": {
    "code": "UNAUTHENTICATED"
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
[server/src/modules/envelopes/envelope.routes.ts:51](../../../src/modules/envelopes/envelope.routes.ts#L51) · [server/src/modules/envelopes/envelope.repository.test.ts](../../../src/modules/envelopes/envelope.repository.test.ts) · [server/src/modules/envelopes/envelope.resolvers.ts:30](../../../src/modules/envelopes/envelope.resolvers.ts#L30) · [server/src/modules/envelopes/envelope.service.test.ts](../../../src/modules/envelopes/envelope.service.test.ts) · [server/src/modules/envelopes/envelope.service.ts](../../../src/modules/envelopes/envelope.service.ts) · [server/src/modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts) · [server/src/modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts)

### Another owner’s envelope

Supply foreignEnvelopeId for an envelope owned by a second test user.

REST `GET {{baseUrl}}/api/v1/envelopes/{{foreignEnvelopeId}}` returns HTTP 404. GraphQL returns HTTP 200 with application status 404.

```json
{
  "query": "query Envelope($id: ID!) {\n  envelope(id: $id) {\n    id\n    creatorId\n    title\n    subject\n    message\n    status\n    signingMode\n    configurationVersion\n    structuralVersion\n    issuedConfigurationVersion\n    currentRevisionId\n    workingConfigurationDiffersFromIssuedRevision\n    expiresAt\n    sentAt\n    completedAt\n    voidedAt\n    createdAt\n    updatedAt\n  }\n}",
  "operationName": "Envelope",
  "variables": {
    "id": "{{foreignEnvelopeId}}"
  }
}
```
**Representative REST and GraphQL errors** (validation details/locations omitted)

```json
{
  "success": false,
  "message": "Envelope not found",
  "error": {
    "code": "NOT_FOUND"
  }
}
```
```json
{
  "errors": [
    {
      "message": "Envelope not found",
      "path": [
        "envelope"
      ],
      "extensions": {
        "code": "NOT_FOUND",
        "statusCode": 404
      }
    }
  ],
  "data": null
}
```
[server/src/modules/envelopes/envelope.routes.ts:51](../../../src/modules/envelopes/envelope.routes.ts#L51) · [server/src/modules/envelopes/envelope.repository.test.ts](../../../src/modules/envelopes/envelope.repository.test.ts) · [server/src/modules/envelopes/envelope.resolvers.ts:30](../../../src/modules/envelopes/envelope.resolvers.ts#L30) · [server/src/modules/envelopes/envelope.service.test.ts](../../../src/modules/envelopes/envelope.service.test.ts) · [server/src/modules/envelopes/envelope.service.ts](../../../src/modules/envelopes/envelope.service.ts) · [server/src/modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts) · [server/src/modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts)

### Malformed envelope ID

Use the local test fixture, with a valid owner token unless this test intentionally changes authentication.

REST `GET {{baseUrl}}/api/v1/envelopes/not-a-uuid` returns HTTP 400. GraphQL returns HTTP 200 with application status 400.

```json
{
  "query": "query Envelope($id: ID!) {\n  envelope(id: $id) {\n    id\n    creatorId\n    title\n    subject\n    message\n    status\n    signingMode\n    configurationVersion\n    structuralVersion\n    issuedConfigurationVersion\n    currentRevisionId\n    workingConfigurationDiffersFromIssuedRevision\n    expiresAt\n    sentAt\n    completedAt\n    voidedAt\n    createdAt\n    updatedAt\n  }\n}",
  "operationName": "Envelope",
  "variables": {
    "id": "not-a-uuid"
  }
}
```
**Representative REST and GraphQL errors** (validation details/locations omitted)

```json
{
  "success": false,
  "message": "Validation failed",
  "error": {
    "code": "BAD_USER_INPUT"
  }
}
```
```json
{
  "errors": [
    {
      "message": "Validation failed",
      "path": [
        "envelope"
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
[server/src/modules/envelopes/envelope.routes.ts:51](../../../src/modules/envelopes/envelope.routes.ts#L51) · [server/src/modules/envelopes/envelope.repository.test.ts](../../../src/modules/envelopes/envelope.repository.test.ts) · [server/src/modules/envelopes/envelope.resolvers.ts:30](../../../src/modules/envelopes/envelope.resolvers.ts#L30) · [server/src/modules/envelopes/envelope.service.test.ts](../../../src/modules/envelopes/envelope.service.test.ts) · [server/src/modules/envelopes/envelope.service.ts](../../../src/modules/envelopes/envelope.service.ts) · [server/src/modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts) · [server/src/modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts)

### Malformed recipient ID

Use the local test fixture, with a valid owner token unless this test intentionally changes authentication.

REST `GET {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/recipients/not-a-uuid` returns HTTP 400. GraphQL returns HTTP 200 with application status 400.

```json
{
  "query": "query Recipient($envelopeId: ID!, $recipientId: ID!) {\n  recipient(envelopeId: $envelopeId, recipientId: $recipientId) {\n    id\n    envelopeId\n    name\n    email\n    phone\n    company\n    jobTitle\n    role\n    signingOrder\n    status\n    viewedAt\n    signedAt\n    declinedAt\n    createdAt\n    updatedAt\n  }\n}",
  "operationName": "Recipient",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "recipientId": "not-a-uuid"
  }
}
```
**Representative REST and GraphQL errors** (validation details/locations omitted)

```json
{
  "success": false,
  "message": "Validation failed",
  "error": {
    "code": "BAD_USER_INPUT"
  }
}
```
```json
{
  "errors": [
    {
      "message": "Validation failed",
      "path": [
        "recipient"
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
[server/src/modules/envelopes/envelope.routes.ts:45](../../../src/modules/envelopes/envelope.routes.ts#L45) · [server/src/modules/recipients/recipient.resolvers.ts:23](../../../src/modules/recipients/recipient.resolvers.ts#L23) · [server/src/modules/recipients/recipient.service.ts](../../../src/modules/recipients/recipient.service.ts) · [server/src/modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts) · [server/src/modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts)

### Invalid recipient email

Use the local test fixture, with a valid owner token unless this test intentionally changes authentication.

REST `POST {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/recipients` returns HTTP 400. GraphQL returns HTTP 200 with application status 400.

```json
{
  "name": "Maya Chen",
  "email": "invalid-email",
  "role": "SIGNER"
}
```
```json
{
  "query": "mutation AddRecipient($envelopeId: ID!, $input: AddRecipientInput!, $idempotencyKey: String!) {\n  addRecipient(\n    envelopeId: $envelopeId\n    input: $input\n    idempotencyKey: $idempotencyKey\n  ) {\n    recipient {\n      id\n      envelopeId\n      name\n      email\n      phone\n      company\n      jobTitle\n      role\n      signingOrder\n      status\n      viewedAt\n      signedAt\n      declinedAt\n      createdAt\n      updatedAt\n    }\n    configurationVersion\n  }\n}",
  "operationName": "AddRecipient",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "input": {
      "name": "Maya Chen",
      "email": "invalid-email",
      "role": "SIGNER"
    },
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative REST and GraphQL errors** (validation details/locations omitted)

```json
{
  "success": false,
  "message": "Validation failed",
  "error": {
    "code": "BAD_USER_INPUT"
  }
}
```
```json
{
  "errors": [
    {
      "message": "Validation failed",
      "path": [
        "addRecipient"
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
[server/src/modules/envelopes/envelope.routes.ts:42](../../../src/modules/envelopes/envelope.routes.ts#L42) · [server/src/modules/recipients/recipient.resolvers.ts:37](../../../src/modules/recipients/recipient.resolvers.ts#L37) · [server/src/modules/recipients/recipient.service.ts:60](../../../src/modules/recipients/recipient.service.ts#L60) · [server/src/modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts) · [server/src/modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts)

### Unsupported MIME type

Use the local test fixture, with a valid owner token unless this test intentionally changes authentication.

REST `POST {{baseUrl}}/api/v1/files/uploads` returns HTTP 400. GraphQL returns HTTP 200 with application status 400.

```json
{
  "filename": "{{pdfName}}",
  "mimeType": "image/png",
  "sizeBytes": {{pdfSizeBytes}},
  "purpose": "SOURCE_PDF"
}
```
```json
{
  "query": "mutation RequestFileUpload($input: RequestFileUploadInput!) {\n  requestFileUpload(input: $input) {\n    asset {\n      id\n      ownerId\n      originalFilename\n      mimeType\n      sizeBytes\n      checksum\n      pageCount\n      purpose\n      status\n      verifiedAt\n      uploadExpiresAt\n      createdAt\n    }\n    uploadUrl\n    method\n    requiredHeaders {\n      name\n      value\n    }\n    expiresAt\n  }\n}",
  "operationName": "RequestFileUpload",
  "variables": {
    "input": {
      "filename": "{{pdfName}}",
      "mimeType": "image/png",
      "sizeBytes": {{pdfSizeBytes}},
      "purpose": "SOURCE_PDF"
    }
  }
}
```
**Representative REST and GraphQL errors** (validation details/locations omitted)

```json
{
  "success": false,
  "message": "Validation failed",
  "error": {
    "code": "BAD_USER_INPUT"
  }
}
```
```json
{
  "errors": [
    {
      "message": "Validation failed",
      "path": [
        "requestFileUpload"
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
[server/src/modules/files/file.routes.ts:8](../../../src/modules/files/file.routes.ts#L8) · [server/src/modules/files/file.cleanup.service.ts](../../../src/modules/files/file.cleanup.service.ts) · [server/src/modules/files/file.resolvers.ts:24](../../../src/modules/files/file.resolvers.ts#L24) · [server/src/modules/files/file.service.test.ts](../../../src/modules/files/file.service.test.ts) · [server/src/modules/files/file.service.ts](../../../src/modules/files/file.service.ts) · [server/src/modules/files/file.validation.test.ts](../../../src/modules/files/file.validation.test.ts) · [server/src/modules/files/file.validation.ts](../../../src/modules/files/file.validation.ts)

### File over hard schema limit

Use the local test fixture, with a valid owner token unless this test intentionally changes authentication.

REST `POST {{baseUrl}}/api/v1/files/uploads` returns HTTP 400. GraphQL returns HTTP 200 with application status 400.

```json
{
  "filename": "{{pdfName}}",
  "mimeType": "application/pdf",
  "sizeBytes": 52428801,
  "purpose": "SOURCE_PDF"
}
```
```json
{
  "query": "mutation RequestFileUpload($input: RequestFileUploadInput!) {\n  requestFileUpload(input: $input) {\n    asset {\n      id\n      ownerId\n      originalFilename\n      mimeType\n      sizeBytes\n      checksum\n      pageCount\n      purpose\n      status\n      verifiedAt\n      uploadExpiresAt\n      createdAt\n    }\n    uploadUrl\n    method\n    requiredHeaders {\n      name\n      value\n    }\n    expiresAt\n  }\n}",
  "operationName": "RequestFileUpload",
  "variables": {
    "input": {
      "filename": "{{pdfName}}",
      "mimeType": "application/pdf",
      "sizeBytes": 52428801,
      "purpose": "SOURCE_PDF"
    }
  }
}
```
**Representative REST and GraphQL errors** (validation details/locations omitted)

```json
{
  "success": false,
  "message": "Validation failed",
  "error": {
    "code": "BAD_USER_INPUT"
  }
}
```
```json
{
  "errors": [
    {
      "message": "Validation failed",
      "path": [
        "requestFileUpload"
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
[server/src/modules/files/file.routes.ts:8](../../../src/modules/files/file.routes.ts#L8) · [server/src/modules/files/file.cleanup.service.ts](../../../src/modules/files/file.cleanup.service.ts) · [server/src/modules/files/file.resolvers.ts:24](../../../src/modules/files/file.resolvers.ts#L24) · [server/src/modules/files/file.service.test.ts](../../../src/modules/files/file.service.test.ts) · [server/src/modules/files/file.service.ts](../../../src/modules/files/file.service.ts) · [server/src/modules/files/file.validation.test.ts](../../../src/modules/files/file.validation.test.ts) · [server/src/modules/files/file.validation.ts](../../../src/modules/files/file.validation.ts)

### Unsupported page number zero

Use the local test fixture, with a valid owner token unless this test intentionally changes authentication.

REST `POST {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/fields` returns HTTP 400. GraphQL returns HTTP 200 with application status 400.

```json
{
  "recipientId": "{{recipientId1}}",
  "type": "SIGNATURE",
  "label": "HR signature",
  "pageNumber": 0,
  "x": 0.1,
  "y": 0.55,
  "width": 0.3,
  "height": 0.08,
  "required": true
}
```
```json
{
  "query": "mutation AddField($envelopeId: ID!, $input: DocumentFieldInput!, $idempotencyKey: String!) {\n  addField(\n    envelopeId: $envelopeId\n    input: $input\n    idempotencyKey: $idempotencyKey\n  ) {\n    fields {\n      id\n      envelopeId\n      documentId\n      recipientId\n      type\n      label\n      placeholder\n      pageNumber\n      x\n      y\n      width\n      height\n      required\n      readOnly\n      valueSource\n      configuration\n      radioGroupId\n      createdAt\n      updatedAt\n    }\n    structuralVersion\n  }\n}",
  "operationName": "AddField",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "input": {
      "recipientId": "{{recipientId1}}",
      "type": "SIGNATURE",
      "label": "HR signature",
      "pageNumber": 0,
      "x": 0.1,
      "y": 0.55,
      "width": 0.3,
      "height": 0.08,
      "required": true
    },
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative REST and GraphQL errors** (validation details/locations omitted)

```json
{
  "success": false,
  "message": "Validation failed",
  "error": {
    "code": "BAD_USER_INPUT"
  }
}
```
```json
{
  "errors": [
    {
      "message": "Validation failed",
      "path": [
        "addField"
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
[server/src/modules/envelopes/envelope.routes.ts:30](../../../src/modules/envelopes/envelope.routes.ts#L30) · [server/src/modules/fields/field.resolvers.ts:41](../../../src/modules/fields/field.resolvers.ts#L41) · [server/src/modules/fields/field.service.test.ts](../../../src/modules/fields/field.service.test.ts) · [server/src/modules/fields/field.service.ts:88](../../../src/modules/fields/field.service.ts#L88) · [server/src/modules/fields/field.validation.test.ts](../../../src/modules/fields/field.validation.test.ts) · [server/src/modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts)

### Field exceeds normalized page

Use the local test fixture, with a valid owner token unless this test intentionally changes authentication.

REST `POST {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/fields` returns HTTP 400. GraphQL returns HTTP 200 with application status 400.

```json
{
  "recipientId": "{{recipientId1}}",
  "type": "SIGNATURE",
  "label": "HR signature",
  "pageNumber": 1,
  "x": 0.95,
  "y": 0.55,
  "width": 0.3,
  "height": 0.08,
  "required": true
}
```
```json
{
  "query": "mutation AddField($envelopeId: ID!, $input: DocumentFieldInput!, $idempotencyKey: String!) {\n  addField(\n    envelopeId: $envelopeId\n    input: $input\n    idempotencyKey: $idempotencyKey\n  ) {\n    fields {\n      id\n      envelopeId\n      documentId\n      recipientId\n      type\n      label\n      placeholder\n      pageNumber\n      x\n      y\n      width\n      height\n      required\n      readOnly\n      valueSource\n      configuration\n      radioGroupId\n      createdAt\n      updatedAt\n    }\n    structuralVersion\n  }\n}",
  "operationName": "AddField",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "input": {
      "recipientId": "{{recipientId1}}",
      "type": "SIGNATURE",
      "label": "HR signature",
      "pageNumber": 1,
      "x": 0.95,
      "y": 0.55,
      "width": 0.3,
      "height": 0.08,
      "required": true
    },
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative REST and GraphQL errors** (validation details/locations omitted)

```json
{
  "success": false,
  "message": "Validation failed",
  "error": {
    "code": "BAD_USER_INPUT"
  }
}
```
```json
{
  "errors": [
    {
      "message": "Validation failed",
      "path": [
        "addField"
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
[server/src/modules/envelopes/envelope.routes.ts:30](../../../src/modules/envelopes/envelope.routes.ts#L30) · [server/src/modules/fields/field.resolvers.ts:41](../../../src/modules/fields/field.resolvers.ts#L41) · [server/src/modules/fields/field.service.test.ts](../../../src/modules/fields/field.service.test.ts) · [server/src/modules/fields/field.service.ts:88](../../../src/modules/fields/field.service.ts#L88) · [server/src/modules/fields/field.validation.test.ts](../../../src/modules/fields/field.validation.test.ts) · [server/src/modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts)

### Missing sequential order

Use the local test fixture, with a valid owner token unless this test intentionally changes authentication.

REST `PATCH {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/recipients/order` returns HTTP 400. GraphQL returns HTTP 200 with application status 400.

```json
{
  "signingMode": "SEQUENTIAL",
  "expectedConfigurationVersion": {{configurationVersion}}
}
```
```json
{
  "query": "mutation UpdateSigningOrder($envelopeId: ID!, $input: UpdateSigningOrderInput!) {\n  updateSigningOrder(envelopeId: $envelopeId, input: $input) {\n    signingMode\n    configurationVersion\n    recipients {\n      id\n      envelopeId\n      name\n      email\n      phone\n      company\n      jobTitle\n      role\n      signingOrder\n      status\n      viewedAt\n      signedAt\n      declinedAt\n      createdAt\n      updatedAt\n    }\n  }\n}",
  "operationName": "UpdateSigningOrder",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "input": {
      "signingMode": "SEQUENTIAL",
      "expectedConfigurationVersion": {{configurationVersion}}
    }
  }
}
```
**Representative REST and GraphQL errors** (validation details/locations omitted)

```json
{
  "success": false,
  "message": "Validation failed",
  "error": {
    "code": "BAD_USER_INPUT"
  }
}
```
```json
{
  "errors": [
    {
      "message": "Validation failed",
      "path": [
        "updateSigningOrder"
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
[server/src/modules/envelopes/envelope.routes.ts:44](../../../src/modules/envelopes/envelope.routes.ts#L44) · [server/src/modules/recipients/recipient.resolvers.ts:88](../../../src/modules/recipients/recipient.resolvers.ts#L88) · [server/src/modules/recipients/recipient.service.ts:432](../../../src/modules/recipients/recipient.service.ts#L432) · [server/src/modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts) · [server/src/modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts)

### Invalid idempotency key

Use the local test fixture, with a valid owner token unless this test intentionally changes authentication.

REST `POST {{baseUrl}}/api/v1/envelopes` returns HTTP 400. GraphQL returns HTTP 200 with application status 400.

```json
{
  "title": "Internship Agreement",
  "subject": "Please sign the internship agreement",
  "message": "Maya and Eli, please review and sign the attached agreement.",
  "signingMode": "SEQUENTIAL"
}
```
```json
{
  "query": "mutation CreateEnvelope($input: CreateEnvelopeInput!, $idempotencyKey: String!) {\n  createEnvelope(input: $input, idempotencyKey: $idempotencyKey) {\n    id\n    creatorId\n    title\n    subject\n    message\n    status\n    signingMode\n    configurationVersion\n    structuralVersion\n    issuedConfigurationVersion\n    currentRevisionId\n    workingConfigurationDiffersFromIssuedRevision\n    expiresAt\n    sentAt\n    completedAt\n    voidedAt\n    createdAt\n    updatedAt\n  }\n}",
  "operationName": "CreateEnvelope",
  "variables": {
    "input": {
      "title": "Internship Agreement",
      "subject": "Please sign the internship agreement",
      "message": "Maya and Eli, please review and sign the attached agreement.",
      "signingMode": "SEQUENTIAL"
    },
    "idempotencyKey": "short"
  }
}
```
**Representative REST and GraphQL errors** (validation details/locations omitted)

```json
{
  "success": false,
  "message": "Validation failed",
  "error": {
    "code": "BAD_USER_INPUT"
  }
}
```
```json
{
  "errors": [
    {
      "message": "Validation failed",
      "path": [
        "createEnvelope"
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
[server/src/modules/envelopes/envelope.routes.ts:49](../../../src/modules/envelopes/envelope.routes.ts#L49) · [server/src/modules/envelopes/envelope.repository.test.ts](../../../src/modules/envelopes/envelope.repository.test.ts) · [server/src/modules/envelopes/envelope.resolvers.ts:40](../../../src/modules/envelopes/envelope.resolvers.ts#L40) · [server/src/modules/envelopes/envelope.service.test.ts:90](../../../src/modules/envelopes/envelope.service.test.ts#L90) · [server/src/modules/envelopes/envelope.service.ts:58](../../../src/modules/envelopes/envelope.service.ts#L58) · [server/src/modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts) · [server/src/modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts)

### Stale structural version

Use an owned editable fixture with an active document, fields and structuralVersion greater than one.

REST `PUT {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/fields/batch` returns HTTP 409. GraphQL returns HTTP 200 with application status 409.

```json
{
  "expectedStructuralVersion": 1,
  "operations": [
    {
      "operation": "UPDATE",
      "field": {
        "recipientId": "{{recipientId1}}",
        "type": "SIGNATURE",
        "label": "HR signature",
        "pageNumber": 1,
        "x": 0.1,
        "y": 0.57,
        "width": 0.3,
        "height": 0.08,
        "required": true,
        "id": "{{fieldId1}}"
      }
    },
    {
      "operation": "UPDATE",
      "field": {
        "recipientId": "{{recipientId2}}",
        "type": "SIGNATURE",
        "label": "Intern signature",
        "pageNumber": 1,
        "x": 0.1,
        "y": 0.74,
        "width": 0.3,
        "height": 0.08,
        "required": true,
        "id": "{{fieldId2}}"
      }
    },
    {
      "operation": "CREATE",
      "field": {
        "recipientId": "{{recipientId2}}",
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
        "recipientId": "{{recipientId2}}",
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
```json
{
  "query": "mutation SaveFields($envelopeId: ID!, $input: SaveDocumentFieldsInput!, $idempotencyKey: String!) {\n  saveFields(\n    envelopeId: $envelopeId\n    input: $input\n    idempotencyKey: $idempotencyKey\n  ) {\n    fields {\n      id\n      envelopeId\n      documentId\n      recipientId\n      type\n      label\n      placeholder\n      pageNumber\n      x\n      y\n      width\n      height\n      required\n      readOnly\n      valueSource\n      configuration\n      radioGroupId\n      createdAt\n      updatedAt\n    }\n    structuralVersion\n  }\n}",
  "operationName": "SaveFields",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "input": {
      "expectedStructuralVersion": 1,
      "operations": [
        {
          "operation": "UPDATE",
          "field": {
            "recipientId": "{{recipientId1}}",
            "type": "SIGNATURE",
            "label": "HR signature",
            "pageNumber": 1,
            "x": 0.1,
            "y": 0.57,
            "width": 0.3,
            "height": 0.08,
            "required": true,
            "id": "{{fieldId1}}"
          }
        },
        {
          "operation": "UPDATE",
          "field": {
            "recipientId": "{{recipientId2}}",
            "type": "SIGNATURE",
            "label": "Intern signature",
            "pageNumber": 1,
            "x": 0.1,
            "y": 0.74,
            "width": 0.3,
            "height": 0.08,
            "required": true,
            "id": "{{fieldId2}}"
          }
        },
        {
          "operation": "CREATE",
          "field": {
            "recipientId": "{{recipientId2}}",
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
            "recipientId": "{{recipientId2}}",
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
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative REST and GraphQL errors** (validation details/locations omitted)

```json
{
  "success": false,
  "message": "Envelope structure changed; reload before saving these fields",
  "error": {
    "code": "CONFLICT"
  }
}
```
```json
{
  "errors": [
    {
      "message": "Envelope structure changed; reload before saving these fields",
      "path": [
        "saveFields"
      ],
      "extensions": {
        "code": "CONFLICT",
        "statusCode": 409
      }
    }
  ],
  "data": null
}
```
[server/src/modules/envelopes/envelope.routes.ts:31](../../../src/modules/envelopes/envelope.routes.ts#L31) · [server/src/modules/fields/field.resolvers.ts:85](../../../src/modules/fields/field.resolvers.ts#L85) · [server/src/modules/fields/field.service.test.ts:79](../../../src/modules/fields/field.service.test.ts#L79) · [server/src/modules/fields/field.service.ts:244](../../../src/modules/fields/field.service.ts#L244) · [server/src/modules/fields/field.validation.test.ts](../../../src/modules/fields/field.validation.test.ts) · [server/src/modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts)

### Second working document

Use an editable envelope with a working document and a valid owned source asset.

REST `POST {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/document` returns HTTP 409. GraphQL returns HTTP 200 with application status 409.

```json
{
  "assetId": "{{assetId}}",
  "name": "{{pdfName}}"
}
```
```json
{
  "query": "mutation AddDocument($envelopeId: ID!, $input: AddDocumentInput!, $idempotencyKey: String!) {\n  addDocument(\n    envelopeId: $envelopeId\n    input: $input\n    idempotencyKey: $idempotencyKey\n  ) {\n    document {\n      id\n      envelopeId\n      sourceAssetId\n      name\n      pageCount\n      sourceAsset {\n        id\n        originalFilename\n        mimeType\n        sizeBytes\n        checksum\n        verifiedAt\n      }\n      fields {\n        id\n        envelopeId\n        documentId\n        recipientId\n        type\n        label\n        placeholder\n        pageNumber\n        x\n        y\n        width\n        height\n        required\n        readOnly\n        valueSource\n        configuration\n        radioGroupId\n        createdAt\n        updatedAt\n      }\n      createdAt\n      updatedAt\n    }\n    configurationVersion\n  }\n}",
  "operationName": "AddDocument",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "input": {
      "assetId": "{{assetId}}",
      "name": "{{pdfName}}"
    },
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative REST and GraphQL errors** (validation details/locations omitted)

```json
{
  "success": false,
  "message": "Envelope already has a working document",
  "error": {
    "code": "CONFLICT"
  }
}
```
```json
{
  "errors": [
    {
      "message": "Envelope already has a working document",
      "path": [
        "addDocument"
      ],
      "extensions": {
        "code": "CONFLICT",
        "statusCode": 409
      }
    }
  ],
  "data": null
}
```
[server/src/modules/envelopes/envelope.routes.ts:36](../../../src/modules/envelopes/envelope.routes.ts#L36) · [server/src/modules/documents/document.resolvers.ts:24](../../../src/modules/documents/document.resolvers.ts#L24) · [server/src/modules/documents/document.service.test.ts](../../../src/modules/documents/document.service.test.ts) · [server/src/modules/documents/document.service.ts:53](../../../src/modules/documents/document.service.ts#L53) · [server/src/modules/documents/document.validation.test.ts](../../../src/modules/documents/document.validation.test.ts) · [server/src/modules/documents/document.validation.ts](../../../src/modules/documents/document.validation.ts)

### Send an incomplete draft

Use a fresh owned draft and its latest version; leave document, recipient or required signature missing.

REST `POST {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/send` returns HTTP 422. GraphQL returns HTTP 200 with application status 422.

```json
{
  "expectedConfigurationVersion": {{configurationVersion}}
}
```
```json
{
  "query": "mutation SendEnvelope($envelopeId: ID!, $input: SendEnvelopeInput!, $idempotencyKey: String!) {\n  sendEnvelope(\n    envelopeId: $envelopeId\n    input: $input\n    idempotencyKey: $idempotencyKey\n  ) {\n    success\n    envelopeId\n    revisionId\n    revisionNumber\n    status\n    configurationVersion\n    invitationStatus\n    eligibleRecipientCount\n    issuedAt\n  }\n}",
  "operationName": "SendEnvelope",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "input": {
      "expectedConfigurationVersion": {{configurationVersion}}
    },
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative REST and GraphQL errors** (validation details/locations omitted)

```json
{
  "success": false,
  "message": "Envelope configuration is incomplete",
  "error": {
    "code": "BAD_USER_INPUT"
  }
}
```
```json
{
  "errors": [
    {
      "message": "Envelope configuration is incomplete",
      "path": [
        "sendEnvelope"
      ],
      "extensions": {
        "code": "BAD_USER_INPUT",
        "statusCode": 422
      }
    }
  ],
  "data": null
}
```
[server/src/modules/envelopes/envelope.routes.ts:22](../../../src/modules/envelopes/envelope.routes.ts#L22) · [server/src/modules/revisions/revision.resolvers.ts:59](../../../src/modules/revisions/revision.resolvers.ts#L59) · [server/src/modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [server/src/modules/revisions/revision.service.ts:277](../../../src/modules/revisions/revision.service.ts#L277) · [server/src/modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts) · [server/src/modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts)

### Send an already issued envelope with another key

Use an already issued envelope with a fresh idempotency key.

REST `POST {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/send` returns HTTP 409. GraphQL returns HTTP 200 with application status 409.

```json
{
  "expectedConfigurationVersion": {{configurationVersion}}
}
```
```json
{
  "query": "mutation SendEnvelope($envelopeId: ID!, $input: SendEnvelopeInput!, $idempotencyKey: String!) {\n  sendEnvelope(\n    envelopeId: $envelopeId\n    input: $input\n    idempotencyKey: $idempotencyKey\n  ) {\n    success\n    envelopeId\n    revisionId\n    revisionNumber\n    status\n    configurationVersion\n    invitationStatus\n    eligibleRecipientCount\n    issuedAt\n  }\n}",
  "operationName": "SendEnvelope",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "input": {
      "expectedConfigurationVersion": {{configurationVersion}}
    },
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative REST and GraphQL errors** (validation details/locations omitted)

```json
{
  "success": false,
  "message": "Envelope already has an issued revision; use reissue instead",
  "error": {
    "code": "CONFLICT"
  }
}
```
```json
{
  "errors": [
    {
      "message": "Envelope already has an issued revision; use reissue instead",
      "path": [
        "sendEnvelope"
      ],
      "extensions": {
        "code": "CONFLICT",
        "statusCode": 409
      }
    }
  ],
  "data": null
}
```
[server/src/modules/envelopes/envelope.routes.ts:22](../../../src/modules/envelopes/envelope.routes.ts#L22) · [server/src/modules/revisions/revision.resolvers.ts:59](../../../src/modules/revisions/revision.resolvers.ts#L59) · [server/src/modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [server/src/modules/revisions/revision.service.ts:277](../../../src/modules/revisions/revision.service.ts#L277) · [server/src/modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts) · [server/src/modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts)

### Stale issued revision

Use a currently active test revision; the request provides a different UUID.

REST `POST {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/void` returns HTTP 409. GraphQL returns HTTP 200 with application status 409.

```json
{
  "expectedCurrentRevisionId": "ca15f911-d016-47da-8a30-000000000999",
  "reason": "Test agreement withdrawn"
}
```
```json
{
  "query": "mutation VoidEnvelope($envelopeId: ID!, $input: VoidEnvelopeInput!, $idempotencyKey: String!) {\n  voidEnvelope(\n    envelopeId: $envelopeId\n    input: $input\n    idempotencyKey: $idempotencyKey\n  ) {\n    success\n    envelopeId\n    revisionId\n    revisionNumber\n    status\n    configurationVersion\n    invitationStatus\n    eligibleRecipientCount\n    issuedAt\n  }\n}",
  "operationName": "VoidEnvelope",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "input": {
      "expectedCurrentRevisionId": "ca15f911-d016-47da-8a30-000000000999",
      "reason": "Test agreement withdrawn"
    },
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative REST and GraphQL errors** (validation details/locations omitted)

```json
{
  "success": false,
  "message": "Envelope configuration changed; reload before retrying",
  "error": {
    "code": "CONFLICT"
  }
}
```
```json
{
  "errors": [
    {
      "message": "Envelope configuration changed; reload before retrying",
      "path": [
        "voidEnvelope"
      ],
      "extensions": {
        "code": "CONFLICT",
        "statusCode": 409
      }
    }
  ],
  "data": null
}
```
[server/src/modules/envelopes/envelope.routes.ts:27](../../../src/modules/envelopes/envelope.routes.ts#L27) · [server/src/modules/revisions/revision.resolvers.ts:99](../../../src/modules/revisions/revision.resolvers.ts#L99) · [server/src/modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [server/src/modules/revisions/revision.service.ts:685](../../../src/modules/revisions/revision.service.ts#L685) · [server/src/modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts) · [server/src/modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts)

### Additional tests using the reference requests

| Scenario | Request | Preconditions or change | Expected response | Source |
|---|---|---|---|---|
| Invalid field enum | addField | Set type to INVALID_FIELD in the supplied operation. | REST 400 BAD_USER_INPUT, Validation failed; GraphQL native variable coercion error, HTTP 400. | [server/src/modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts) |
| Page exceeds confirmed PDF | addField | Use pageNumber 2 on the one-page fixture. | 400 BAD_USER_INPUT, Field page number exceeds the active document page count. | [server/src/modules/fields/field.service.ts](../../../src/modules/fields/field.service.ts) |
| Field assigned outside envelope | addField | Use a valid unrelated recipient UUID in recipientId while retaining an authorized editable envelope. | 400 BAD_USER_INPUT, Field recipient must be an active signer or approver on this envelope. | [server/src/modules/fields/field.service.ts](../../../src/modules/fields/field.service.ts) |
| Missing document | sendEnvelope | Fresh draft and current version, without attaching a document. | 422 BAD_USER_INPUT, Envelope configuration is incomplete; details include DOCUMENT_MISSING. | [server/src/modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts) |
| Missing required recipients | sendEnvelope | Attach a verified PDF, omit recipients or add only CC. | 422 BAD_USER_INPUT, Envelope configuration is incomplete; details include SIGNER_MISSING and REQUIRED_RECIPIENT_MISSING. | [server/src/modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts) |
| Missing required signature | sendEnvelope | Attach PDF and add two signers, omit a required SIGNATURE field for one. | 422 BAD_USER_INPUT, Envelope configuration is incomplete; details include SIGNER_SIGNATURE_FIELD_MISSING. | [server/src/modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts) |
| Configured byte limit | requestFileUpload | When default 25 MiB limit applies, request sizeBytes 26214401. | 413 PAYLOAD_TOO_LARGE, File exceeds the configured size limit. | [server/src/modules/files/file.service.ts](../../../src/modules/files/file.service.ts) |
| Same key with changed payload | createEnvelope | Keep the key from a successful draft creation and change subject. | 409 CONFLICT, Idempotency key was already used with a different request. | [server/src/common/idempotency/idempotency.service.ts](../../../src/common/idempotency/idempotency.service.ts) |
| Exact duplicate send | sendEnvelope | Submit once using authorized mail sink. Replay exact request with same key and version. | REST 201 or GraphQL 200, same issued revision/result. | [server/src/modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) |
| Concurrent batches | saveFields | Freeze the same structural version in two tabs, use different keys, and send both valid edits. | One commits; the other receives 409 CONFLICT once its expected version is stale. Inspect resulting fields. | [server/src/modules/fields/field.service.ts](../../../src/modules/fields/field.service.ts) |
| General API limit | GET /api/v1/envelopes | Lower the limit in isolated config, reach the limit from one test client, then submit one additional counted request. | HTTP 429 TOO_MANY_REQUESTS, Too many requests. Please try again later. Global rejection uses REST error shape even at /graphql. | [server/src/common/middleware/rate-limit.middleware.ts](../../../src/common/middleware/rate-limit.middleware.ts) |

## REST endpoint reference

These include creator/recipient JSON routes, OAuth, HTML and internal cron. GraphQL transport has its own section. HTTP status, response wrapper and messages derive from controller calls. JSON requests use Content-Type: application/json. For all matched requests see global headers and error handling above.

### GET /api/v1/envelopes/:id/revisions/:revisionId/finalization

Finalization Status. Active user bearer; owner-scoped. Path: id UUID, revisionId UUID. Query: None. No idempotency key required.

```http
GET {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/revisions/{{revisionId}}/finalization
Authorization: Bearer {{accessToken}}
```
**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for invalid parameters, 404 NOT_FOUND for inaccessible artifacts or revision, 409 CONFLICT for non-retryable workflow conditions.

[server/src/modules/envelopes/envelope.routes.ts:15](../../../src/modules/envelopes/envelope.routes.ts#L15) · [server/src/modules/finalization/finalization.controller.ts:20](../../../src/modules/finalization/finalization.controller.ts#L20) · [server/src/modules/finalization/completion-link.test.ts](../../../src/modules/finalization/completion-link.test.ts) · [server/src/modules/finalization/finalization.resolvers.ts:17](../../../src/modules/finalization/finalization.resolvers.ts#L17) · [server/src/modules/finalization/finalization.service.test.ts](../../../src/modules/finalization/finalization.service.test.ts) · [server/src/modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) · [server/src/modules/finalization/pdf-job-policy.test.ts](../../../src/modules/finalization/pdf-job-policy.test.ts)

### GET /api/v1/envelopes/:id/revisions/:revisionId/artifacts

Envelope Artifacts. Active user bearer; owner-scoped. Path: id UUID, revisionId UUID. Query: None. No idempotency key required.

```http
GET {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/revisions/{{revisionId}}/artifacts
Authorization: Bearer {{accessToken}}
```
**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for invalid parameters, 404 NOT_FOUND for inaccessible artifacts or revision, 409 CONFLICT for non-retryable workflow conditions.

[server/src/modules/envelopes/envelope.routes.ts:16](../../../src/modules/envelopes/envelope.routes.ts#L16) · [server/src/modules/finalization/finalization.controller.ts:29](../../../src/modules/finalization/finalization.controller.ts#L29) · [server/src/modules/finalization/completion-link.test.ts](../../../src/modules/finalization/completion-link.test.ts) · [server/src/modules/finalization/finalization.resolvers.ts:21](../../../src/modules/finalization/finalization.resolvers.ts#L21) · [server/src/modules/finalization/finalization.service.test.ts](../../../src/modules/finalization/finalization.service.test.ts) · [server/src/modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) · [server/src/modules/finalization/pdf-job-policy.test.ts](../../../src/modules/finalization/pdf-job-policy.test.ts)

### GET /api/v1/envelopes/:id/revisions/:revisionId/signed-document

Signed Document Download Url. Active user bearer; owner-scoped. Path: id UUID, revisionId UUID. Query: attachment=true selects attachment; omission selects inline. No idempotency key required.

```http
GET {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/revisions/{{revisionId}}/signed-document
Authorization: Bearer {{accessToken}}
```
**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for invalid parameters, 404 NOT_FOUND for inaccessible artifacts or revision, 409 CONFLICT for non-retryable workflow conditions.

[server/src/modules/envelopes/envelope.routes.ts:17](../../../src/modules/envelopes/envelope.routes.ts#L17) · [server/src/modules/finalization/finalization.controller.ts:38](../../../src/modules/finalization/finalization.controller.ts#L38) · [server/src/modules/finalization/completion-link.test.ts](../../../src/modules/finalization/completion-link.test.ts) · [server/src/modules/finalization/finalization.resolvers.ts:25](../../../src/modules/finalization/finalization.resolvers.ts#L25) · [server/src/modules/finalization/finalization.service.test.ts](../../../src/modules/finalization/finalization.service.test.ts) · [server/src/modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) · [server/src/modules/finalization/pdf-job-policy.test.ts](../../../src/modules/finalization/pdf-job-policy.test.ts)

### GET /api/v1/envelopes/:id/revisions/:revisionId/audit-certificate

Audit Certificate Download Url. Active user bearer; owner-scoped. Path: id UUID, revisionId UUID. Query: attachment=true selects attachment; omission selects inline. No idempotency key required.

```http
GET {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/revisions/{{revisionId}}/audit-certificate
Authorization: Bearer {{accessToken}}
```
**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for invalid parameters, 404 NOT_FOUND for inaccessible artifacts or revision, 409 CONFLICT for non-retryable workflow conditions.

[server/src/modules/envelopes/envelope.routes.ts:18](../../../src/modules/envelopes/envelope.routes.ts#L18) · [server/src/modules/finalization/finalization.controller.ts:49](../../../src/modules/finalization/finalization.controller.ts#L49) · [server/src/modules/finalization/completion-link.test.ts](../../../src/modules/finalization/completion-link.test.ts) · [server/src/modules/finalization/finalization.resolvers.ts:35](../../../src/modules/finalization/finalization.resolvers.ts#L35) · [server/src/modules/finalization/finalization.service.test.ts](../../../src/modules/finalization/finalization.service.test.ts) · [server/src/modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) · [server/src/modules/finalization/pdf-job-policy.test.ts](../../../src/modules/finalization/pdf-job-policy.test.ts)

### POST /api/v1/envelopes/:id/revisions/:revisionId/finalization/retry

Retry Finalization. Active user bearer; owner-scoped. Path: id UUID, revisionId UUID. Query: None. Idempotency-Key required.

```http
POST {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/revisions/{{revisionId}}/finalization/retry
Authorization: Bearer {{accessToken}}
Idempotency-Key: {{idempotencyKey}}
```
**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for invalid parameters, 404 NOT_FOUND for inaccessible artifacts or revision, 409 CONFLICT for non-retryable workflow conditions.

[server/src/modules/envelopes/envelope.routes.ts:19](../../../src/modules/envelopes/envelope.routes.ts#L19) · [server/src/modules/finalization/finalization.controller.ts:60](../../../src/modules/finalization/finalization.controller.ts#L60) · [server/src/modules/finalization/completion-link.test.ts](../../../src/modules/finalization/completion-link.test.ts) · [server/src/modules/finalization/finalization.resolvers.ts:69](../../../src/modules/finalization/finalization.resolvers.ts#L69) · [server/src/modules/finalization/finalization.service.test.ts](../../../src/modules/finalization/finalization.service.test.ts) · [server/src/modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) · [server/src/modules/finalization/pdf-job-policy.test.ts](../../../src/modules/finalization/pdf-job-policy.test.ts)

### POST /api/v1/envelopes/:id/save-as-template

Save Envelope As Template. Active user bearer; owner-scoped. Path: id UUID. Query: None. Idempotency-Key required.

```http
POST {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/save-as-template
Authorization: Bearer {{accessToken}}
Content-Type: application/json
Idempotency-Key: {{idempotencyKey}}
```
```json
{
  "name": "Internship template"
}
```

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| name | String! | Yes | — | Trimmed nonempty; max 255 for documents/templates and 200 for recipients. |
| description | String | No | — | Trimmed nullable string, max 10,000. |

**Representative response** HTTP 201.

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


**Errors** 400 BAD_USER_INPUT for schema and cursor, 404 NOT_FOUND for inaccessible template, 409 CONFLICT for state/version or idempotency.

[server/src/modules/envelopes/envelope.routes.ts:20](../../../src/modules/envelopes/envelope.routes.ts#L20) · [server/src/modules/envelopes/envelope-template.controller.ts:9](../../../src/modules/envelopes/envelope-template.controller.ts#L9) · [server/src/modules/templates/template.resolvers.ts:78](../../../src/modules/templates/template.resolvers.ts#L78) · [server/src/modules/templates/template.service.ts:665](../../../src/modules/templates/template.service.ts#L665) · [server/src/modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts) · [server/src/modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts)

### POST /api/v1/envelopes/:id/validate

Validate Envelope. Active user bearer; owner-scoped. Path: id UUID. Query: None. No idempotency key required.

```http
POST {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/validate
Authorization: Bearer {{accessToken}}
```
**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for UUID/body/cursor, 404 NOT_FOUND for inaccessible revision/recipient, 409 CONFLICT for state/version/key conflicts, 422 BAD_USER_INPUT for incomplete send/reissue.

[server/src/modules/envelopes/envelope.routes.ts:21](../../../src/modules/envelopes/envelope.routes.ts#L21) · [server/src/modules/revisions/revision.controller.ts:10](../../../src/modules/revisions/revision.controller.ts#L10) · [server/src/modules/revisions/revision.resolvers.ts:51](../../../src/modules/revisions/revision.resolvers.ts#L51) · [server/src/modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [server/src/modules/revisions/revision.service.ts:259](../../../src/modules/revisions/revision.service.ts#L259) · [server/src/modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts) · [server/src/modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts)

### POST /api/v1/envelopes/:id/send

Send Envelope. Active user bearer; owner-scoped. Path: id UUID. Query: None. Idempotency-Key required.

```http
POST {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/send
Authorization: Bearer {{accessToken}}
Content-Type: application/json
Idempotency-Key: {{idempotencyKey}}
```
```json
{
  "expectedConfigurationVersion": {{configurationVersion}}
}
```

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| expectedConfigurationVersion | Int! | Yes | — | Positive integer matching the latest configuration version. |

**Representative response** HTTP 201.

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


**Errors** 400 BAD_USER_INPUT for UUID/body/cursor, 404 NOT_FOUND for inaccessible revision/recipient, 409 CONFLICT for state/version/key conflicts, 422 BAD_USER_INPUT for incomplete send/reissue.

[server/src/modules/envelopes/envelope.routes.ts:22](../../../src/modules/envelopes/envelope.routes.ts#L22) · [server/src/modules/revisions/revision.controller.ts:19](../../../src/modules/revisions/revision.controller.ts#L19) · [server/src/modules/revisions/revision.resolvers.ts:59](../../../src/modules/revisions/revision.resolvers.ts#L59) · [server/src/modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [server/src/modules/revisions/revision.service.ts:277](../../../src/modules/revisions/revision.service.ts#L277) · [server/src/modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts) · [server/src/modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts)

### POST /api/v1/envelopes/:id/reissue

Reissue Envelope. Active user bearer; owner-scoped. Path: id UUID. Query: None. Idempotency-Key required.

```http
POST {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/reissue
Authorization: Bearer {{accessToken}}
Content-Type: application/json
Idempotency-Key: {{idempotencyKey}}
```
```json
{
  "expectedConfigurationVersion": {{configurationVersion}},
  "expectedCurrentRevisionId": "{{revisionId}}",
  "reason": "Corrected agreement terms",
  "confirmReissue": true
}
```

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| expectedConfigurationVersion | Int! | Yes | — | Positive integer matching the latest configuration version. |
| expectedCurrentRevisionId | ID! | Yes | — | UUID matching the current issued revision. |
| reason | String! | Yes | — | Trimmed 1–500 characters when supplied. |
| confirmReissue | Boolean! | Yes | — | Literal true. |

**Representative response** HTTP 201.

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


**Errors** 400 BAD_USER_INPUT for UUID/body/cursor, 404 NOT_FOUND for inaccessible revision/recipient, 409 CONFLICT for state/version/key conflicts, 422 BAD_USER_INPUT for incomplete send/reissue.

[server/src/modules/envelopes/envelope.routes.ts:23](../../../src/modules/envelopes/envelope.routes.ts#L23) · [server/src/modules/revisions/revision.controller.ts:30](../../../src/modules/revisions/revision.controller.ts#L30) · [server/src/modules/revisions/revision.resolvers.ts:72](../../../src/modules/revisions/revision.resolvers.ts#L72) · [server/src/modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [server/src/modules/revisions/revision.service.ts:405](../../../src/modules/revisions/revision.service.ts#L405) · [server/src/modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts) · [server/src/modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts)

### GET /api/v1/envelopes/:id/revisions

Envelope Revisions. Active user bearer; owner-scoped. Path: id UUID. Query: first, after. No idempotency key required.

```http
GET {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/revisions?first=20
Authorization: Bearer {{accessToken}}
```
**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for UUID/body/cursor, 404 NOT_FOUND for inaccessible revision/recipient, 409 CONFLICT for state/version/key conflicts, 422 BAD_USER_INPUT for incomplete send/reissue.

[server/src/modules/envelopes/envelope.routes.ts:24](../../../src/modules/envelopes/envelope.routes.ts#L24) · [server/src/modules/revisions/revision.controller.ts:64](../../../src/modules/revisions/revision.controller.ts#L64) · [server/src/modules/revisions/revision.resolvers.ts:17](../../../src/modules/revisions/revision.resolvers.ts#L17) · [server/src/modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [server/src/modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) · [server/src/modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts) · [server/src/modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts)

### GET /api/v1/envelopes/:id/revisions/:revisionId

Envelope Revision. Active user bearer; owner-scoped. Path: id UUID, revisionId UUID. Query: None. No idempotency key required.

```http
GET {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/revisions/{{revisionId}}
Authorization: Bearer {{accessToken}}
```
**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for UUID/body/cursor, 404 NOT_FOUND for inaccessible revision/recipient, 409 CONFLICT for state/version/key conflicts, 422 BAD_USER_INPUT for incomplete send/reissue.

[server/src/modules/envelopes/envelope.routes.ts:25](../../../src/modules/envelopes/envelope.routes.ts#L25) · [server/src/modules/revisions/revision.controller.ts:74](../../../src/modules/revisions/revision.controller.ts#L74) · [server/src/modules/revisions/revision.resolvers.ts:25](../../../src/modules/revisions/revision.resolvers.ts#L25) · [server/src/modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [server/src/modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) · [server/src/modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts) · [server/src/modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts)

### POST /api/v1/envelopes/:id/recipients/:recipientId/resend

Resend Invitation. Active user bearer; owner-scoped. Path: id UUID, recipientId UUID. Query: None. Idempotency-Key required.

```http
POST {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/recipients/{{recipientId1}}/resend
Authorization: Bearer {{accessToken}}
Idempotency-Key: {{idempotencyKey}}
```
**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for UUID/body/cursor, 404 NOT_FOUND for inaccessible revision/recipient, 409 CONFLICT for state/version/key conflicts, 422 BAD_USER_INPUT for incomplete send/reissue.

[server/src/modules/envelopes/envelope.routes.ts:26](../../../src/modules/envelopes/envelope.routes.ts#L26) · [server/src/modules/revisions/revision.controller.ts:41](../../../src/modules/revisions/revision.controller.ts#L41) · [server/src/modules/revisions/revision.resolvers.ts:85](../../../src/modules/revisions/revision.resolvers.ts#L85) · [server/src/modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [server/src/modules/revisions/revision.service.ts:567](../../../src/modules/revisions/revision.service.ts#L567) · [server/src/modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts) · [server/src/modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts)

### POST /api/v1/envelopes/:id/void

Void Envelope. Active user bearer; owner-scoped. Path: id UUID. Query: None. Idempotency-Key required.

```http
POST {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/void
Authorization: Bearer {{accessToken}}
Content-Type: application/json
Idempotency-Key: {{idempotencyKey}}
```
```json
{
  "expectedCurrentRevisionId": "{{revisionId}}",
  "reason": "Test agreement withdrawn"
}
```

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| expectedCurrentRevisionId | ID! | Yes | — | UUID matching the current issued revision. |
| reason | String! | Yes | — | Trimmed 1–500 characters when supplied. |

**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for UUID/body/cursor, 404 NOT_FOUND for inaccessible revision/recipient, 409 CONFLICT for state/version/key conflicts, 422 BAD_USER_INPUT for incomplete send/reissue.

[server/src/modules/envelopes/envelope.routes.ts:27](../../../src/modules/envelopes/envelope.routes.ts#L27) · [server/src/modules/revisions/revision.controller.ts:53](../../../src/modules/revisions/revision.controller.ts#L53) · [server/src/modules/revisions/revision.resolvers.ts:99](../../../src/modules/revisions/revision.resolvers.ts#L99) · [server/src/modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [server/src/modules/revisions/revision.service.ts:685](../../../src/modules/revisions/revision.service.ts#L685) · [server/src/modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts) · [server/src/modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts)

### GET /api/v1/envelopes/:id/fields

Fields. Active user bearer; owner-scoped. Path: id UUID. Query: None. No idempotency key required.

```http
GET {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/fields
Authorization: Bearer {{accessToken}}
```
**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for geometry/page/recipient, 404 NOT_FOUND for missing resources, 409 CONFLICT for stale batch or document/lifecycle conflicts.

[server/src/modules/envelopes/envelope.routes.ts:29](../../../src/modules/envelopes/envelope.routes.ts#L29) · [server/src/modules/fields/field.controller.ts:10](../../../src/modules/fields/field.controller.ts#L10) · [server/src/modules/fields/field.resolvers.ts:23](../../../src/modules/fields/field.resolvers.ts#L23) · [server/src/modules/fields/field.service.test.ts](../../../src/modules/fields/field.service.test.ts) · [server/src/modules/fields/field.service.ts](../../../src/modules/fields/field.service.ts) · [server/src/modules/fields/field.validation.test.ts](../../../src/modules/fields/field.validation.test.ts) · [server/src/modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts)

### POST /api/v1/envelopes/:id/fields

Add Field. Active user bearer; owner-scoped. Path: id UUID. Query: None. Idempotency-Key required.

```http
POST {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/fields
Authorization: Bearer {{accessToken}}
Content-Type: application/json
Idempotency-Key: {{idempotencyKey}}
```
```json
{
  "recipientId": "{{recipientId1}}",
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
|---|---|---|---|---|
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

**Representative response** HTTP 201.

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


**Errors** 400 BAD_USER_INPUT for geometry/page/recipient, 404 NOT_FOUND for missing resources, 409 CONFLICT for stale batch or document/lifecycle conflicts.

[server/src/modules/envelopes/envelope.routes.ts:30](../../../src/modules/envelopes/envelope.routes.ts#L30) · [server/src/modules/fields/field.controller.ts:26](../../../src/modules/fields/field.controller.ts#L26) · [server/src/modules/fields/field.resolvers.ts:41](../../../src/modules/fields/field.resolvers.ts#L41) · [server/src/modules/fields/field.service.test.ts](../../../src/modules/fields/field.service.test.ts) · [server/src/modules/fields/field.service.ts:88](../../../src/modules/fields/field.service.ts#L88) · [server/src/modules/fields/field.validation.test.ts](../../../src/modules/fields/field.validation.test.ts) · [server/src/modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts)

### PUT /api/v1/envelopes/:id/fields/batch

Save Fields. Active user bearer; owner-scoped. Path: id UUID. Query: None. Idempotency-Key required.

```http
PUT {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/fields/batch
Authorization: Bearer {{accessToken}}
Content-Type: application/json
Idempotency-Key: {{idempotencyKey}}
```
```json
{
  "expectedStructuralVersion": {{structuralVersion}},
  "operations": [
    {
      "operation": "UPDATE",
      "field": {
        "recipientId": "{{recipientId1}}",
        "type": "SIGNATURE",
        "label": "HR signature",
        "pageNumber": 1,
        "x": 0.1,
        "y": 0.57,
        "width": 0.3,
        "height": 0.08,
        "required": true,
        "id": "{{fieldId1}}"
      }
    },
    {
      "operation": "UPDATE",
      "field": {
        "recipientId": "{{recipientId2}}",
        "type": "SIGNATURE",
        "label": "Intern signature",
        "pageNumber": 1,
        "x": 0.1,
        "y": 0.74,
        "width": 0.3,
        "height": 0.08,
        "required": true,
        "id": "{{fieldId2}}"
      }
    },
    {
      "operation": "CREATE",
      "field": {
        "recipientId": "{{recipientId2}}",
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
        "recipientId": "{{recipientId2}}",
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
|---|---|---|---|---|
| expectedStructuralVersion | Int! | Yes | — | Positive integer matching the latest structural version. |
| operations | [JSON!]! | Yes | — | Atomic discriminated CREATE/UPDATE/DELETE array; default max 100. |

**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for geometry/page/recipient, 404 NOT_FOUND for missing resources, 409 CONFLICT for stale batch or document/lifecycle conflicts.

[server/src/modules/envelopes/envelope.routes.ts:31](../../../src/modules/envelopes/envelope.routes.ts#L31) · [server/src/modules/fields/field.controller.ts:61](../../../src/modules/fields/field.controller.ts#L61) · [server/src/modules/fields/field.resolvers.ts:85](../../../src/modules/fields/field.resolvers.ts#L85) · [server/src/modules/fields/field.service.test.ts:79](../../../src/modules/fields/field.service.test.ts#L79) · [server/src/modules/fields/field.service.ts:244](../../../src/modules/fields/field.service.ts#L244) · [server/src/modules/fields/field.validation.test.ts](../../../src/modules/fields/field.validation.test.ts) · [server/src/modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts)

### GET /api/v1/envelopes/:id/fields/:fieldId

Field. Active user bearer; owner-scoped. Path: id UUID, fieldId UUID. Query: None. No idempotency key required.

```http
GET {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/fields/{{fieldId1}}
Authorization: Bearer {{accessToken}}
```
**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for geometry/page/recipient, 404 NOT_FOUND for missing resources, 409 CONFLICT for stale batch or document/lifecycle conflicts.

[server/src/modules/envelopes/envelope.routes.ts:32](../../../src/modules/envelopes/envelope.routes.ts#L32) · [server/src/modules/fields/field.controller.ts:16](../../../src/modules/fields/field.controller.ts#L16) · [server/src/modules/fields/field.resolvers.ts:31](../../../src/modules/fields/field.resolvers.ts#L31) · [server/src/modules/fields/field.service.test.ts](../../../src/modules/fields/field.service.test.ts) · [server/src/modules/fields/field.service.ts](../../../src/modules/fields/field.service.ts) · [server/src/modules/fields/field.validation.test.ts:29](../../../src/modules/fields/field.validation.test.ts#L29) · [server/src/modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts)

### PATCH /api/v1/envelopes/:id/fields/:fieldId

Update Field. Active user bearer; owner-scoped. Path: id UUID, fieldId UUID. Query: None. No idempotency key required.

```http
PATCH {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/fields/{{fieldId1}}
Authorization: Bearer {{accessToken}}
Content-Type: application/json
```
```json
{
  "y": 0.57
}
```

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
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

**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for geometry/page/recipient, 404 NOT_FOUND for missing resources, 409 CONFLICT for stale batch or document/lifecycle conflicts.

[server/src/modules/envelopes/envelope.routes.ts:33](../../../src/modules/envelopes/envelope.routes.ts#L33) · [server/src/modules/fields/field.controller.ts:38](../../../src/modules/fields/field.controller.ts#L38) · [server/src/modules/fields/field.resolvers.ts:56](../../../src/modules/fields/field.resolvers.ts#L56) · [server/src/modules/fields/field.service.test.ts:216](../../../src/modules/fields/field.service.test.ts#L216) · [server/src/modules/fields/field.service.ts:146](../../../src/modules/fields/field.service.ts#L146) · [server/src/modules/fields/field.validation.test.ts](../../../src/modules/fields/field.validation.test.ts) · [server/src/modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts)

### DELETE /api/v1/envelopes/:id/fields/:fieldId

Remove Field. Active user bearer; owner-scoped. Path: id UUID, fieldId UUID. Query: None. No idempotency key required.

```http
DELETE {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/fields/{{fieldId1}}
Authorization: Bearer {{accessToken}}
```
**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for geometry/page/recipient, 404 NOT_FOUND for missing resources, 409 CONFLICT for stale batch or document/lifecycle conflicts.

[server/src/modules/envelopes/envelope.routes.ts:34](../../../src/modules/envelopes/envelope.routes.ts#L34) · [server/src/modules/fields/field.controller.ts:50](../../../src/modules/fields/field.controller.ts#L50) · [server/src/modules/fields/field.resolvers.ts:71](../../../src/modules/fields/field.resolvers.ts#L71) · [server/src/modules/fields/field.service.test.ts](../../../src/modules/fields/field.service.test.ts) · [server/src/modules/fields/field.service.ts:198](../../../src/modules/fields/field.service.ts#L198) · [server/src/modules/fields/field.validation.test.ts](../../../src/modules/fields/field.validation.test.ts) · [server/src/modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts)

### POST /api/v1/envelopes/:id/document

Add Document. Active user bearer; owner-scoped. Path: id UUID. Query: None. Idempotency-Key required.

```http
POST {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/document
Authorization: Bearer {{accessToken}}
Content-Type: application/json
Idempotency-Key: {{idempotencyKey}}
```
```json
{
  "assetId": "{{assetId}}",
  "name": "{{pdfName}}"
}
```

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| assetId | ID! | Yes | — | UUID for the authorized asset and required purpose. |
| name | String! | Yes | — | Trimmed nonempty; max 255 for documents/templates and 200 for recipients. |

**Representative response** HTTP 201.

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


**Errors** 400 BAD_USER_INPUT for UUID/configuration, 404 NOT_FOUND for inaccessible envelope/source, 409 CONFLICT for existing document, lifecycle, fields requiring clear confirmation or stale version.

[server/src/modules/envelopes/envelope.routes.ts:36](../../../src/modules/envelopes/envelope.routes.ts#L36) · [server/src/modules/documents/document.controller.ts:10](../../../src/modules/documents/document.controller.ts#L10) · [server/src/modules/documents/document.resolvers.ts:24](../../../src/modules/documents/document.resolvers.ts#L24) · [server/src/modules/documents/document.service.test.ts](../../../src/modules/documents/document.service.test.ts) · [server/src/modules/documents/document.service.ts:53](../../../src/modules/documents/document.service.ts#L53) · [server/src/modules/documents/document.validation.test.ts](../../../src/modules/documents/document.validation.test.ts) · [server/src/modules/documents/document.validation.ts](../../../src/modules/documents/document.validation.ts)

### GET /api/v1/envelopes/:id/document

Document. Active user bearer; owner-scoped. Path: id UUID. Query: None. No idempotency key required.

```http
GET {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/document
Authorization: Bearer {{accessToken}}
```
**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for UUID/configuration, 404 NOT_FOUND for inaccessible envelope/source, 409 CONFLICT for existing document, lifecycle, fields requiring clear confirmation or stale version.

[server/src/modules/envelopes/envelope.routes.ts:37](../../../src/modules/envelopes/envelope.routes.ts#L37) · [server/src/modules/documents/document.controller.ts:22](../../../src/modules/documents/document.controller.ts#L22) · [server/src/modules/documents/document.resolvers.ts:14](../../../src/modules/documents/document.resolvers.ts#L14) · [server/src/modules/documents/document.service.test.ts](../../../src/modules/documents/document.service.test.ts) · [server/src/modules/documents/document.service.ts](../../../src/modules/documents/document.service.ts) · [server/src/modules/documents/document.validation.test.ts](../../../src/modules/documents/document.validation.test.ts) · [server/src/modules/documents/document.validation.ts](../../../src/modules/documents/document.validation.ts)

### PATCH /api/v1/envelopes/:id/document

Update Document. Active user bearer; owner-scoped. Path: id UUID. Query: None. No idempotency key required.

```http
PATCH {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/document
Authorization: Bearer {{accessToken}}
Content-Type: application/json
```
```json
{
  "name": "Internship Agreement – reviewed.pdf"
}
```

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| name | String! | Yes | — | Trimmed nonempty; max 255 for documents/templates and 200 for recipients. |

**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for UUID/configuration, 404 NOT_FOUND for inaccessible envelope/source, 409 CONFLICT for existing document, lifecycle, fields requiring clear confirmation or stale version.

[server/src/modules/envelopes/envelope.routes.ts:38](../../../src/modules/envelopes/envelope.routes.ts#L38) · [server/src/modules/documents/document.controller.ts:28](../../../src/modules/documents/document.controller.ts#L28) · [server/src/modules/documents/document.resolvers.ts:41](../../../src/modules/documents/document.resolvers.ts#L41) · [server/src/modules/documents/document.service.test.ts](../../../src/modules/documents/document.service.test.ts) · [server/src/modules/documents/document.service.ts:200](../../../src/modules/documents/document.service.ts#L200) · [server/src/modules/documents/document.validation.test.ts](../../../src/modules/documents/document.validation.test.ts) · [server/src/modules/documents/document.validation.ts](../../../src/modules/documents/document.validation.ts)

### POST /api/v1/envelopes/:id/document/replace

Replace Document. Active user bearer; owner-scoped. Path: id UUID. Query: None. No idempotency key required.

```http
POST {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/document/replace
Authorization: Bearer {{accessToken}}
Content-Type: application/json
```
```json
{
  "assetId": "{{replacementAssetId}}",
  "expectedConfigurationVersion": {{configurationVersion}},
  "clearExistingFields": false
}
```

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| assetId | ID! | Yes | — | UUID for the authorized asset and required purpose. |
| expectedConfigurationVersion | Int! | Yes | — | Positive integer matching the latest configuration version. |
| clearExistingFields | Boolean | No | false | Explicit true acknowledges removal of existing field configuration. |

**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for UUID/configuration, 404 NOT_FOUND for inaccessible envelope/source, 409 CONFLICT for existing document, lifecycle, fields requiring clear confirmation or stale version.

[server/src/modules/envelopes/envelope.routes.ts:39](../../../src/modules/envelopes/envelope.routes.ts#L39) · [server/src/modules/documents/document.controller.ts:39](../../../src/modules/documents/document.controller.ts#L39) · [server/src/modules/documents/document.resolvers.ts:57](../../../src/modules/documents/document.resolvers.ts#L57) · [server/src/modules/documents/document.service.test.ts](../../../src/modules/documents/document.service.test.ts) · [server/src/modules/documents/document.service.ts:258](../../../src/modules/documents/document.service.ts#L258) · [server/src/modules/documents/document.validation.test.ts](../../../src/modules/documents/document.validation.test.ts) · [server/src/modules/documents/document.validation.ts](../../../src/modules/documents/document.validation.ts)

### DELETE /api/v1/envelopes/:id/document

Remove Document. Active user bearer; owner-scoped. Path: id UUID. Query: None. No idempotency key required.

```http
DELETE {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/document
Authorization: Bearer {{accessToken}}
Content-Type: application/json
```
```json
{
  "clearExistingFields": false
}
```

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| clearExistingFields | Boolean | No | false | Explicit true acknowledges removal of existing field configuration. |

**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for UUID/configuration, 404 NOT_FOUND for inaccessible envelope/source, 409 CONFLICT for existing document, lifecycle, fields requiring clear confirmation or stale version.

[server/src/modules/envelopes/envelope.routes.ts:40](../../../src/modules/envelopes/envelope.routes.ts#L40) · [server/src/modules/documents/document.controller.ts:50](../../../src/modules/documents/document.controller.ts#L50) · [server/src/modules/documents/document.resolvers.ts:73](../../../src/modules/documents/document.resolvers.ts#L73) · [server/src/modules/documents/document.service.test.ts:55](../../../src/modules/documents/document.service.test.ts#L55) · [server/src/modules/documents/document.service.ts:372](../../../src/modules/documents/document.service.ts#L372) · [server/src/modules/documents/document.validation.test.ts](../../../src/modules/documents/document.validation.test.ts) · [server/src/modules/documents/document.validation.ts](../../../src/modules/documents/document.validation.ts)

### POST /api/v1/envelopes/:id/recipients

Add Recipient. Active user bearer; owner-scoped. Path: id UUID. Query: None. Idempotency-Key required.

```http
POST {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/recipients
Authorization: Bearer {{accessToken}}
Content-Type: application/json
Idempotency-Key: {{idempotencyKey}}
```
```json
{
  "name": "Maya Chen",
  "email": "{{recipientEmail1}}",
  "role": "SIGNER"
}
```

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| name | String! | Yes | — | Trimmed nonempty; max 255 for documents/templates and 200 for recipients. |
| email | String! | Yes | — | Valid trimmed email up to 254, normalized lowercase on write. |
| role | RecipientRole! | Yes | — | SIGNER, APPROVER or CC. |
| phone | String | No | — | Trimmed nullable phone up to 32. |
| company | String | No | — | Trimmed nullable company up to 255. |
| jobTitle | String | No | — | Trimmed nullable job title up to 255. |

**Representative response** HTTP 201.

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
      "updatedAt": "2026-12-08T08:00:00.000Z"
    },
    "configurationVersion": 3
  }
}
```


**Errors** 400 BAD_USER_INPUT for UUID/contact/order, 404 NOT_FOUND for inaccessible or missing recipient, 409 CONFLICT for stale version, lifecycle or field-clearing conflict.

[server/src/modules/envelopes/envelope.routes.ts:42](../../../src/modules/envelopes/envelope.routes.ts#L42) · [server/src/modules/recipients/recipient.controller.ts:10](../../../src/modules/recipients/recipient.controller.ts#L10) · [server/src/modules/recipients/recipient.resolvers.ts:37](../../../src/modules/recipients/recipient.resolvers.ts#L37) · [server/src/modules/recipients/recipient.service.ts:60](../../../src/modules/recipients/recipient.service.ts#L60) · [server/src/modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts) · [server/src/modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts)

### GET /api/v1/envelopes/:id/recipients

Recipients. Active user bearer; owner-scoped. Path: id UUID. Query: None. No idempotency key required.

```http
GET {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/recipients
Authorization: Bearer {{accessToken}}
```
**Representative response** HTTP 200.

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
      "updatedAt": "2026-12-08T08:00:00.000Z"
    }
  ]
}
```


**Errors** 400 BAD_USER_INPUT for UUID/contact/order, 404 NOT_FOUND for inaccessible or missing recipient, 409 CONFLICT for stale version, lifecycle or field-clearing conflict.

[server/src/modules/envelopes/envelope.routes.ts:43](../../../src/modules/envelopes/envelope.routes.ts#L43) · [server/src/modules/recipients/recipient.controller.ts:22](../../../src/modules/recipients/recipient.controller.ts#L22) · [server/src/modules/recipients/recipient.resolvers.ts:15](../../../src/modules/recipients/recipient.resolvers.ts#L15) · [server/src/modules/recipients/recipient.service.ts](../../../src/modules/recipients/recipient.service.ts) · [server/src/modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts) · [server/src/modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts)

### PATCH /api/v1/envelopes/:id/recipients/order

Update Signing Order. Active user bearer; owner-scoped. Path: id UUID. Query: None. No idempotency key required.

```http
PATCH {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/recipients/order
Authorization: Bearer {{accessToken}}
Content-Type: application/json
```
```json
{
  "signingMode": "SEQUENTIAL",
  "recipientIds": [
    "{{recipientId1}}",
    "{{recipientId2}}"
  ],
  "expectedConfigurationVersion": {{configurationVersion}}
}
```

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| signingMode | EnvelopeSigningMode! | Yes | — | SEQUENTIAL or PARALLEL; default SEQUENTIAL for creation. Structural update requires current configuration version. |
| recipientIds | [ID!] | No | — | Unique UUID list, max 100; required for SEQUENTIAL and complete if supplied. |
| expectedConfigurationVersion | Int! | Yes | — | Positive integer matching the latest configuration version. |

**Representative response** HTTP 200.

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
```


**Errors** 400 BAD_USER_INPUT for UUID/contact/order, 404 NOT_FOUND for inaccessible or missing recipient, 409 CONFLICT for stale version, lifecycle or field-clearing conflict.

[server/src/modules/envelopes/envelope.routes.ts:44](../../../src/modules/envelopes/envelope.routes.ts#L44) · [server/src/modules/recipients/recipient.controller.ts:62](../../../src/modules/recipients/recipient.controller.ts#L62) · [server/src/modules/recipients/recipient.resolvers.ts:88](../../../src/modules/recipients/recipient.resolvers.ts#L88) · [server/src/modules/recipients/recipient.service.ts:432](../../../src/modules/recipients/recipient.service.ts#L432) · [server/src/modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts) · [server/src/modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts)

### GET /api/v1/envelopes/:id/recipients/:recipientId

Recipient. Active user bearer; owner-scoped. Path: id UUID, recipientId UUID. Query: None. No idempotency key required.

```http
GET {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/recipients/{{recipientId1}}
Authorization: Bearer {{accessToken}}
```
**Representative response** HTTP 200.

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
    "updatedAt": "2026-12-08T08:00:00.000Z"
  }
}
```


**Errors** 400 BAD_USER_INPUT for UUID/contact/order, 404 NOT_FOUND for inaccessible or missing recipient, 409 CONFLICT for stale version, lifecycle or field-clearing conflict.

[server/src/modules/envelopes/envelope.routes.ts:45](../../../src/modules/envelopes/envelope.routes.ts#L45) · [server/src/modules/recipients/recipient.controller.ts:28](../../../src/modules/recipients/recipient.controller.ts#L28) · [server/src/modules/recipients/recipient.resolvers.ts:23](../../../src/modules/recipients/recipient.resolvers.ts#L23) · [server/src/modules/recipients/recipient.service.ts](../../../src/modules/recipients/recipient.service.ts) · [server/src/modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts) · [server/src/modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts)

### PATCH /api/v1/envelopes/:id/recipients/:recipientId

Update Recipient. Active user bearer; owner-scoped. Path: id UUID, recipientId UUID. Query: None. No idempotency key required.

```http
PATCH {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/recipients/{{recipientId1}}
Authorization: Bearer {{accessToken}}
Content-Type: application/json
```
```json
{
  "jobTitle": "HR Manager"
}
```

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| name | String | No | — | Trimmed nonempty; max 255 for documents/templates and 200 for recipients. |
| email | String | No | — | Valid trimmed email up to 254, normalized lowercase on write. |
| phone | String | No | — | Trimmed nullable phone up to 32. |
| company | String | No | — | Trimmed nullable company up to 255. |
| jobTitle | String | No | — | Trimmed nullable job title up to 255. |
| role | RecipientRole | No | — | SIGNER, APPROVER or CC. |
| expectedConfigurationVersion | Int | No | — | Positive integer matching the latest configuration version. |
| clearAssignedFields | Boolean | No | false | Explicit true acknowledges clearing a recipient’s assigned fields. |

**Representative response** HTTP 200.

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
      "updatedAt": "2026-12-08T08:00:00.000Z"
    },
    "configurationVersion": 3
  }
}
```


**Errors** 400 BAD_USER_INPUT for UUID/contact/order, 404 NOT_FOUND for inaccessible or missing recipient, 409 CONFLICT for stale version, lifecycle or field-clearing conflict.

[server/src/modules/envelopes/envelope.routes.ts:46](../../../src/modules/envelopes/envelope.routes.ts#L46) · [server/src/modules/recipients/recipient.controller.ts:38](../../../src/modules/recipients/recipient.controller.ts#L38) · [server/src/modules/recipients/recipient.resolvers.ts:54](../../../src/modules/recipients/recipient.resolvers.ts#L54) · [server/src/modules/recipients/recipient.service.ts:196](../../../src/modules/recipients/recipient.service.ts#L196) · [server/src/modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts) · [server/src/modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts)

### DELETE /api/v1/envelopes/:id/recipients/:recipientId

Remove Recipient. Active user bearer; owner-scoped. Path: id UUID, recipientId UUID. Query: None. No idempotency key required.

```http
DELETE {{baseUrl}}/api/v1/envelopes/{{envelopeId}}/recipients/{{recipientId1}}
Authorization: Bearer {{accessToken}}
Content-Type: application/json
```
```json
{
  "clearAssignedFields": false
}
```

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| clearAssignedFields | Boolean | No | false | Explicit true acknowledges clearing a recipient’s assigned fields. |

**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for UUID/contact/order, 404 NOT_FOUND for inaccessible or missing recipient, 409 CONFLICT for stale version, lifecycle or field-clearing conflict.

[server/src/modules/envelopes/envelope.routes.ts:47](../../../src/modules/envelopes/envelope.routes.ts#L47) · [server/src/modules/recipients/recipient.controller.ts:50](../../../src/modules/recipients/recipient.controller.ts#L50) · [server/src/modules/recipients/recipient.resolvers.ts:71](../../../src/modules/recipients/recipient.resolvers.ts#L71) · [server/src/modules/recipients/recipient.service.ts:338](../../../src/modules/recipients/recipient.service.ts#L338) · [server/src/modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts) · [server/src/modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts)

### POST /api/v1/envelopes

Create Envelope. Active user bearer; owner-scoped. Path: None. Query: None. Idempotency-Key required.

```http
POST {{baseUrl}}/api/v1/envelopes
Authorization: Bearer {{accessToken}}
Content-Type: application/json
Idempotency-Key: {{idempotencyKey}}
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
|---|---|---|---|---|
| title | String! | Yes | — | Trimmed 1–255. |
| subject | String! | Yes | — | Trimmed 1–255. |
| message | String | No | — | Trimmed nullable string, max 10,000. |
| signingMode | EnvelopeSigningMode | No | — | SEQUENTIAL or PARALLEL; default SEQUENTIAL for creation. Structural update requires current configuration version. |

**Representative response** HTTP 201.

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


**Errors** 400 BAD_USER_INPUT for UUID/input/cursor, 404 NOT_FOUND for ownership and lookup, 409 CONFLICT for stale version, idempotency or lifecycle on mutations.

[server/src/modules/envelopes/envelope.routes.ts:49](../../../src/modules/envelopes/envelope.routes.ts#L49) · [server/src/modules/envelopes/envelope.controller.ts:10](../../../src/modules/envelopes/envelope.controller.ts#L10) · [server/src/modules/envelopes/envelope.repository.test.ts](../../../src/modules/envelopes/envelope.repository.test.ts) · [server/src/modules/envelopes/envelope.resolvers.ts:40](../../../src/modules/envelopes/envelope.resolvers.ts#L40) · [server/src/modules/envelopes/envelope.service.test.ts:90](../../../src/modules/envelopes/envelope.service.test.ts#L90) · [server/src/modules/envelopes/envelope.service.ts:58](../../../src/modules/envelopes/envelope.service.ts#L58) · [server/src/modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts) · [server/src/modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts)

### GET /api/v1/envelopes

My Envelopes. Active user bearer; owner-scoped. Path: None. Query: first, after, status, search. No idempotency key required.

```http
GET {{baseUrl}}/api/v1/envelopes?first=20
Authorization: Bearer {{accessToken}}
```
**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for UUID/input/cursor, 404 NOT_FOUND for ownership and lookup, 409 CONFLICT for stale version, idempotency or lifecycle on mutations.

[server/src/modules/envelopes/envelope.routes.ts:50](../../../src/modules/envelopes/envelope.routes.ts#L50) · [server/src/modules/envelopes/envelope.controller.ts:21](../../../src/modules/envelopes/envelope.controller.ts#L21) · [server/src/modules/envelopes/envelope.repository.test.ts](../../../src/modules/envelopes/envelope.repository.test.ts) · [server/src/modules/envelopes/envelope.resolvers.ts:22](../../../src/modules/envelopes/envelope.resolvers.ts#L22) · [server/src/modules/envelopes/envelope.service.test.ts](../../../src/modules/envelopes/envelope.service.test.ts) · [server/src/modules/envelopes/envelope.service.ts](../../../src/modules/envelopes/envelope.service.ts) · [server/src/modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts) · [server/src/modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts)

### GET /api/v1/envelopes/:id

Envelope. Active user bearer; owner-scoped. Path: id UUID. Query: None. No idempotency key required.

```http
GET {{baseUrl}}/api/v1/envelopes/{{envelopeId}}
Authorization: Bearer {{accessToken}}
```
**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for UUID/input/cursor, 404 NOT_FOUND for ownership and lookup, 409 CONFLICT for stale version, idempotency or lifecycle on mutations.

[server/src/modules/envelopes/envelope.routes.ts:51](../../../src/modules/envelopes/envelope.routes.ts#L51) · [server/src/modules/envelopes/envelope.controller.ts:32](../../../src/modules/envelopes/envelope.controller.ts#L32) · [server/src/modules/envelopes/envelope.repository.test.ts](../../../src/modules/envelopes/envelope.repository.test.ts) · [server/src/modules/envelopes/envelope.resolvers.ts:30](../../../src/modules/envelopes/envelope.resolvers.ts#L30) · [server/src/modules/envelopes/envelope.service.test.ts](../../../src/modules/envelopes/envelope.service.test.ts) · [server/src/modules/envelopes/envelope.service.ts](../../../src/modules/envelopes/envelope.service.ts) · [server/src/modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts) · [server/src/modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts)

### PATCH /api/v1/envelopes/:id

Update Envelope. Active user bearer; owner-scoped. Path: id UUID. Query: None. No idempotency key required.

```http
PATCH {{baseUrl}}/api/v1/envelopes/{{envelopeId}}
Authorization: Bearer {{accessToken}}
Content-Type: application/json
```
```json
{
  "expectedConfigurationVersion": {{configurationVersion}},
  "expiresAt": "{{expirationAt}}",
  "message": "Maya and Eli, please review and sign the attached agreement."
}
```

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| title | String | No | — | Trimmed 1–255. |
| subject | String | No | — | Trimmed 1–255. |
| message | String | No | — | Trimmed nullable string, max 10,000. |
| signingMode | EnvelopeSigningMode | No | — | SEQUENTIAL or PARALLEL; default SEQUENTIAL for creation. Structural update requires current configuration version. |
| expiresAt | String | No | — | ISO datetime with offset or null; requires matching expectedConfigurationVersion on envelope update. |
| expectedConfigurationVersion | Int | No | — | Positive integer matching the latest configuration version. |

**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for UUID/input/cursor, 404 NOT_FOUND for ownership and lookup, 409 CONFLICT for stale version, idempotency or lifecycle on mutations.

[server/src/modules/envelopes/envelope.routes.ts:52](../../../src/modules/envelopes/envelope.routes.ts#L52) · [server/src/modules/envelopes/envelope.controller.ts:38](../../../src/modules/envelopes/envelope.controller.ts#L38) · [server/src/modules/envelopes/envelope.repository.test.ts](../../../src/modules/envelopes/envelope.repository.test.ts) · [server/src/modules/envelopes/envelope.resolvers.ts:53](../../../src/modules/envelopes/envelope.resolvers.ts#L53) · [server/src/modules/envelopes/envelope.service.test.ts](../../../src/modules/envelopes/envelope.service.test.ts) · [server/src/modules/envelopes/envelope.service.ts:145](../../../src/modules/envelopes/envelope.service.ts#L145) · [server/src/modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts) · [server/src/modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts)

### DELETE /api/v1/envelopes/:id

Delete Envelope. Active user bearer; owner-scoped. Path: id UUID. Query: None. No idempotency key required.

```http
DELETE {{baseUrl}}/api/v1/envelopes/{{envelopeId}}
Authorization: Bearer {{accessToken}}
```
**Representative response** HTTP 204.

No response body.

**Errors** 400 BAD_USER_INPUT for UUID/input/cursor, 404 NOT_FOUND for ownership and lookup, 409 CONFLICT for stale version, idempotency or lifecycle on mutations.

[server/src/modules/envelopes/envelope.routes.ts:53](../../../src/modules/envelopes/envelope.routes.ts#L53) · [server/src/modules/envelopes/envelope.controller.ts:49](../../../src/modules/envelopes/envelope.controller.ts#L49) · [server/src/modules/envelopes/envelope.repository.test.ts](../../../src/modules/envelopes/envelope.repository.test.ts) · [server/src/modules/envelopes/envelope.resolvers.ts:66](../../../src/modules/envelopes/envelope.resolvers.ts#L66) · [server/src/modules/envelopes/envelope.service.test.ts](../../../src/modules/envelopes/envelope.service.test.ts) · [server/src/modules/envelopes/envelope.service.ts:227](../../../src/modules/envelopes/envelope.service.ts#L227) · [server/src/modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts) · [server/src/modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts)

### POST /api/v1/files/uploads

Request File Upload. Active user bearer; owner-scoped. Path: None. Query: None. No idempotency key required.

```http
POST {{baseUrl}}/api/v1/files/uploads
Authorization: Bearer {{accessToken}}
Content-Type: application/json
```
```json
{
  "filename": "{{pdfName}}",
  "mimeType": "application/pdf",
  "sizeBytes": {{pdfSizeBytes}},
  "purpose": "SOURCE_PDF"
}
```

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| filename | String! | Yes | — | Trimmed 1–255 characters; no slash, backslash or control characters. |
| mimeType | String! | Yes | — | Exactly application/pdf for SOURCE_PDF. |
| sizeBytes | Int! | Yes | — | Positive integer; creator maximum 50 MiB at schema layer and 25 MiB by default at service layer; signing PNG maximum 5 MiB. |
| purpose | FilePurpose! | Yes | — | SOURCE_PDF for creator uploads. |

**Representative response** HTTP 201.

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


**Errors** 400 BAD_USER_INPUT for metadata, 404 NOT_FOUND for ownership/lookup, 409 CONFLICT for invalid upload lifecycle, 413 PAYLOAD_TOO_LARGE at configured limit, 503 SERVICE_UNAVAILABLE for storage.

[server/src/modules/files/file.routes.ts:8](../../../src/modules/files/file.routes.ts#L8) · [server/src/modules/files/file.controller.ts:10](../../../src/modules/files/file.controller.ts#L10) · [server/src/modules/files/file.cleanup.service.ts](../../../src/modules/files/file.cleanup.service.ts) · [server/src/modules/files/file.resolvers.ts:24](../../../src/modules/files/file.resolvers.ts#L24) · [server/src/modules/files/file.service.test.ts](../../../src/modules/files/file.service.test.ts) · [server/src/modules/files/file.service.ts](../../../src/modules/files/file.service.ts) · [server/src/modules/files/file.validation.test.ts](../../../src/modules/files/file.validation.test.ts) · [server/src/modules/files/file.validation.ts](../../../src/modules/files/file.validation.ts)

### POST /api/v1/files/:id/confirm

Confirm File Upload. Active user bearer; owner-scoped. Path: id UUID. Query: None. No idempotency key required.

```http
POST {{baseUrl}}/api/v1/files/{{assetId}}/confirm
Authorization: Bearer {{accessToken}}
```
**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for metadata, 404 NOT_FOUND for ownership/lookup, 409 CONFLICT for invalid upload lifecycle, 413 PAYLOAD_TOO_LARGE at configured limit, 503 SERVICE_UNAVAILABLE for storage.

[server/src/modules/files/file.routes.ts:9](../../../src/modules/files/file.routes.ts#L9) · [server/src/modules/files/file.controller.ts:20](../../../src/modules/files/file.controller.ts#L20) · [server/src/modules/files/file.cleanup.service.ts](../../../src/modules/files/file.cleanup.service.ts) · [server/src/modules/files/file.resolvers.ts:36](../../../src/modules/files/file.resolvers.ts#L36) · [server/src/modules/files/file.service.test.ts](../../../src/modules/files/file.service.test.ts) · [server/src/modules/files/file.service.ts](../../../src/modules/files/file.service.ts) · [server/src/modules/files/file.validation.test.ts](../../../src/modules/files/file.validation.test.ts) · [server/src/modules/files/file.validation.ts](../../../src/modules/files/file.validation.ts)

### GET /api/v1/files/:id

File Asset. Active user bearer; owner-scoped. Path: id UUID. Query: None. No idempotency key required.

```http
GET {{baseUrl}}/api/v1/files/{{assetId}}
Authorization: Bearer {{accessToken}}
```
**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for metadata, 404 NOT_FOUND for ownership/lookup, 409 CONFLICT for invalid upload lifecycle, 413 PAYLOAD_TOO_LARGE at configured limit, 503 SERVICE_UNAVAILABLE for storage.

[server/src/modules/files/file.routes.ts:10](../../../src/modules/files/file.routes.ts#L10) · [server/src/modules/files/file.controller.ts:31](../../../src/modules/files/file.controller.ts#L31) · [server/src/modules/files/file.cleanup.service.ts](../../../src/modules/files/file.cleanup.service.ts) · [server/src/modules/files/file.resolvers.ts:14](../../../src/modules/files/file.resolvers.ts#L14) · [server/src/modules/files/file.service.test.ts](../../../src/modules/files/file.service.test.ts) · [server/src/modules/files/file.service.ts](../../../src/modules/files/file.service.ts) · [server/src/modules/files/file.validation.test.ts](../../../src/modules/files/file.validation.test.ts) · [server/src/modules/files/file.validation.ts](../../../src/modules/files/file.validation.ts)

### POST /api/v1/files/:id/download

Request File Download. Active user bearer; owner-scoped. Path: id UUID. Query: None. No idempotency key required.

```http
POST {{baseUrl}}/api/v1/files/{{assetId}}/download
Authorization: Bearer {{accessToken}}
```
**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for metadata, 404 NOT_FOUND for ownership/lookup, 409 CONFLICT for invalid upload lifecycle, 413 PAYLOAD_TOO_LARGE at configured limit, 503 SERVICE_UNAVAILABLE for storage.

[server/src/modules/files/file.routes.ts:11](../../../src/modules/files/file.routes.ts#L11) · [server/src/modules/files/file.controller.ts:37](../../../src/modules/files/file.controller.ts#L37) · [server/src/modules/files/file.cleanup.service.ts](../../../src/modules/files/file.cleanup.service.ts) · [server/src/modules/files/file.resolvers.ts:48](../../../src/modules/files/file.resolvers.ts#L48) · [server/src/modules/files/file.service.test.ts](../../../src/modules/files/file.service.test.ts) · [server/src/modules/files/file.service.ts](../../../src/modules/files/file.service.ts) · [server/src/modules/files/file.validation.test.ts](../../../src/modules/files/file.validation.test.ts) · [server/src/modules/files/file.validation.ts](../../../src/modules/files/file.validation.ts)

### DELETE /api/v1/files/:id/upload

Cancel File Upload. Active user bearer; owner-scoped. Path: id UUID. Query: None. No idempotency key required.

```http
DELETE {{baseUrl}}/api/v1/files/{{assetId}}/upload
Authorization: Bearer {{accessToken}}
```
**Representative response** HTTP 204.

No response body.

**Errors** 400 BAD_USER_INPUT for metadata, 404 NOT_FOUND for ownership/lookup, 409 CONFLICT for invalid upload lifecycle, 413 PAYLOAD_TOO_LARGE at configured limit, 503 SERVICE_UNAVAILABLE for storage.

[server/src/modules/files/file.routes.ts:12](../../../src/modules/files/file.routes.ts#L12) · [server/src/modules/files/file.controller.ts:48](../../../src/modules/files/file.controller.ts#L48) · [server/src/modules/files/file.cleanup.service.ts](../../../src/modules/files/file.cleanup.service.ts) · [server/src/modules/files/file.resolvers.ts:60](../../../src/modules/files/file.resolvers.ts#L60) · [server/src/modules/files/file.service.test.ts](../../../src/modules/files/file.service.test.ts) · [server/src/modules/files/file.service.ts](../../../src/modules/files/file.service.ts) · [server/src/modules/files/file.validation.test.ts](../../../src/modules/files/file.validation.test.ts) · [server/src/modules/files/file.validation.ts](../../../src/modules/files/file.validation.ts)

### GET /api/v1/templates

My Templates. Active user bearer; owner-scoped. Path: None. Query: first, after, status, search. No idempotency key required.

```http
GET {{baseUrl}}/api/v1/templates?first=20
Authorization: Bearer {{accessToken}}
```
**Representative response** HTTP 200.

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
        "updatedAt": "2026-12-08T08:00:00.000Z"
      }
    ],
    "pageInfo": {
      "hasNextPage": false,
      "endCursor": null
    }
  }
}
```


**Errors** 400 BAD_USER_INPUT for schema and cursor, 404 NOT_FOUND for inaccessible template, 409 CONFLICT for state/version or idempotency.

[server/src/modules/templates/template.routes.ts:10](../../../src/modules/templates/template.routes.ts#L10) · [server/src/modules/templates/template.controller.ts:9](../../../src/modules/templates/template.controller.ts#L9) · [server/src/modules/templates/template.resolvers.ts:18](../../../src/modules/templates/template.resolvers.ts#L18) · [server/src/modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [server/src/modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts) · [server/src/modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts)

### POST /api/v1/templates

Create Template. Active user bearer; owner-scoped. Path: None. Query: None. Idempotency-Key required.

```http
POST {{baseUrl}}/api/v1/templates
Authorization: Bearer {{accessToken}}
Content-Type: application/json
Idempotency-Key: {{idempotencyKey}}
```
```json
{
  "name": "Internship template",
  "subject": "Please sign the internship agreement"
}
```

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| name | String! | Yes | — | Trimmed nonempty; max 255 for documents/templates and 200 for recipients. |
| description | String | No | — | Trimmed nullable string, max 10,000. |
| subject | String! | Yes | — | Trimmed 1–255. |
| message | String | No | — | Trimmed nullable string, max 10,000. |
| signingMode | EnvelopeSigningMode | No | "SEQUENTIAL" | SEQUENTIAL or PARALLEL; default SEQUENTIAL for creation. Structural update requires current configuration version. |

**Representative response** HTTP 201.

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


**Errors** 400 BAD_USER_INPUT for schema and cursor, 404 NOT_FOUND for inaccessible template, 409 CONFLICT for state/version or idempotency.

[server/src/modules/templates/template.routes.ts:11](../../../src/modules/templates/template.routes.ts#L11) · [server/src/modules/templates/template.controller.ts:24](../../../src/modules/templates/template.controller.ts#L24) · [server/src/modules/templates/template.resolvers.ts:28](../../../src/modules/templates/template.resolvers.ts#L28) · [server/src/modules/templates/template.service.ts:221](../../../src/modules/templates/template.service.ts#L221) · [server/src/modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts) · [server/src/modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts)

### GET /api/v1/templates/:id

Template. Active user bearer; owner-scoped. Path: id UUID. Query: None. No idempotency key required.

```http
GET {{baseUrl}}/api/v1/templates/{{templateId}}
Authorization: Bearer {{accessToken}}
```
**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for schema and cursor, 404 NOT_FOUND for inaccessible template, 409 CONFLICT for state/version or idempotency.

[server/src/modules/templates/template.routes.ts:12](../../../src/modules/templates/template.routes.ts#L12) · [server/src/modules/templates/template.controller.ts:19](../../../src/modules/templates/template.controller.ts#L19) · [server/src/modules/templates/template.resolvers.ts:22](../../../src/modules/templates/template.resolvers.ts#L22) · [server/src/modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [server/src/modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts) · [server/src/modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts)

### PATCH /api/v1/templates/:id

Update Template. Active user bearer; owner-scoped. Path: id UUID. Query: None. No idempotency key required.

```http
PATCH {{baseUrl}}/api/v1/templates/{{templateId}}
Authorization: Bearer {{accessToken}}
Content-Type: application/json
```
```json
{
  "description": "Internship program"
}
```

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| name | String | No | — | Trimmed nonempty; max 255 for documents/templates and 200 for recipients. |
| description | String | No | — | Trimmed nullable string, max 10,000. |
| subject | String | No | — | Trimmed 1–255. |
| message | String | No | — | Trimmed nullable string, max 10,000. |
| signingMode | EnvelopeSigningMode | No | — | SEQUENTIAL or PARALLEL; default SEQUENTIAL for creation. Structural update requires current configuration version. |
| status | TemplateStatus | No | — | Declared lifecycle enum. |
| expectedConfigurationVersion | Int | No | — | Positive integer matching the latest configuration version. |

**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for schema and cursor, 404 NOT_FOUND for inaccessible template, 409 CONFLICT for state/version or idempotency.

[server/src/modules/templates/template.routes.ts:13](../../../src/modules/templates/template.routes.ts#L13) · [server/src/modules/templates/template.controller.ts:34](../../../src/modules/templates/template.controller.ts#L34) · [server/src/modules/templates/template.resolvers.ts:37](../../../src/modules/templates/template.resolvers.ts#L37) · [server/src/modules/templates/template.service.ts:264](../../../src/modules/templates/template.service.ts#L264) · [server/src/modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts) · [server/src/modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts)

### DELETE /api/v1/templates/:id

Delete Template. Active user bearer; owner-scoped. Path: id UUID. Query: None. No idempotency key required.

```http
DELETE {{baseUrl}}/api/v1/templates/{{templateId}}
Authorization: Bearer {{accessToken}}
```
**Representative response** HTTP 204.

No response body.

**Errors** 400 BAD_USER_INPUT for schema and cursor, 404 NOT_FOUND for inaccessible template, 409 CONFLICT for state/version or idempotency.

[server/src/modules/templates/template.routes.ts:14](../../../src/modules/templates/template.routes.ts#L14) · [server/src/modules/templates/template.controller.ts:44](../../../src/modules/templates/template.controller.ts#L44) · [server/src/modules/templates/template.resolvers.ts:46](../../../src/modules/templates/template.resolvers.ts#L46) · [server/src/modules/templates/template.service.ts:314](../../../src/modules/templates/template.service.ts#L314) · [server/src/modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts) · [server/src/modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts)

### POST /api/v1/templates/:id/duplicate

Duplicate Template. Active user bearer; owner-scoped. Path: id UUID. Query: None. Idempotency-Key required.

```http
POST {{baseUrl}}/api/v1/templates/{{templateId}}/duplicate
Authorization: Bearer {{accessToken}}
Content-Type: application/json
Idempotency-Key: {{idempotencyKey}}
```
```json
{
  "name": "Internship template copy"
}
```

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| name | String | No | — | Trimmed nonempty; max 255 for documents/templates and 200 for recipients. |

**Representative response** HTTP 201.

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


**Errors** 400 BAD_USER_INPUT for schema and cursor, 404 NOT_FOUND for inaccessible template, 409 CONFLICT for state/version or idempotency.

[server/src/modules/templates/template.routes.ts:15](../../../src/modules/templates/template.routes.ts#L15) · [server/src/modules/templates/template.controller.ts:49](../../../src/modules/templates/template.controller.ts#L49) · [server/src/modules/templates/template.resolvers.ts:55](../../../src/modules/templates/template.resolvers.ts#L55) · [server/src/modules/templates/template.service.ts:415](../../../src/modules/templates/template.service.ts#L415) · [server/src/modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts) · [server/src/modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts)

### POST /api/v1/templates/:id/validate

Validate Template. Active user bearer; owner-scoped. Path: id UUID. Query: None. No idempotency key required.

```http
POST {{baseUrl}}/api/v1/templates/{{templateId}}/validate
Authorization: Bearer {{accessToken}}
```
**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for schema and cursor, 404 NOT_FOUND for inaccessible template, 409 CONFLICT for state/version or idempotency.

[server/src/modules/templates/template.routes.ts:16](../../../src/modules/templates/template.routes.ts#L16) · [server/src/modules/templates/template.controller.ts:60](../../../src/modules/templates/template.controller.ts#L60) · [server/src/modules/templates/template.resolvers.ts:65](../../../src/modules/templates/template.resolvers.ts#L65) · [server/src/modules/templates/template.service.ts:333](../../../src/modules/templates/template.service.ts#L333) · [server/src/modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts) · [server/src/modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts)

### POST /api/v1/templates/:id/envelopes

Create Envelope From Template. Active user bearer; owner-scoped. Path: id UUID. Query: None. Idempotency-Key required.

```http
POST {{baseUrl}}/api/v1/templates/{{templateId}}/envelopes
Authorization: Bearer {{accessToken}}
Content-Type: application/json
Idempotency-Key: {{idempotencyKey}}
```
```json
{
  "expectedConfigurationVersion": {{configurationVersion}},
  "title": "Internship Agreement"
}
```

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| expectedConfigurationVersion | Int! | Yes | — | Positive integer matching the latest configuration version. |
| title | String! | Yes | — | Trimmed 1–255. |
| subject | String | No | — | Trimmed 1–255. |
| message | String | No | — | Trimmed nullable string, max 10,000. |
| recipientAssignments | [TemplateRecipientAssignmentInput!] | No | [] | See the exact input definition and service scope. |

**Representative response** HTTP 201.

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


**Errors** 400 BAD_USER_INPUT for schema and cursor, 404 NOT_FOUND for inaccessible template, 409 CONFLICT for state/version or idempotency.

[server/src/modules/templates/template.routes.ts:17](../../../src/modules/templates/template.routes.ts#L17) · [server/src/modules/templates/template.controller.ts:65](../../../src/modules/templates/template.controller.ts#L65) · [server/src/modules/templates/template.resolvers.ts:69](../../../src/modules/templates/template.resolvers.ts#L69) · [server/src/modules/templates/template.service.ts:524](../../../src/modules/templates/template.service.ts#L524) · [server/src/modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts) · [server/src/modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts)

### POST /api/v1/signing/exchange

Exchange Signing Invitation. Public browser OAuth with signed state validation on callbacks. Path: None. Query: None. No idempotency key required.

```http
POST {{baseUrl}}/api/v1/signing/exchange
Content-Type: application/json
```
```json
{
  "invitationToken": "{{invitationToken}}"
}
```

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| invitationToken | String! | Yes | — | Trimmed opaque string of 32–256 characters. |

**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for malformed inputs, 401 UNAUTHENTICATED for invalid credentials, 403 FORBIDDEN for missing consent or disallowed recipient action, 409 CONFLICT for immutable/closed state, 410 CONFLICT where expiry is detected.

[server/src/modules/signing/signing.routes.ts:7](../../../src/modules/signing/signing.routes.ts#L7) · [server/src/modules/signing/signing.controller.ts:10](../../../src/modules/signing/signing.controller.ts#L10) · [server/src/modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [server/src/modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [server/src/modules/signing/signing-field-values.test.ts](../../../src/modules/signing/signing-field-values.test.ts) · [server/src/modules/signing/signing.resolvers.ts:26](../../../src/modules/signing/signing.resolvers.ts#L26) · [server/src/modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [server/src/modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [server/src/modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts) · [server/src/modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts)

### GET /api/v1/signing/context

Signing Context. Restricted X-Signing-Credential (JSON fallback when applicable). Path: None. Query: None. No idempotency key required.

```http
GET {{baseUrl}}/api/v1/signing/context
X-Signing-Credential: {{signingCredential}}
```
**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for malformed inputs, 401 UNAUTHENTICATED for invalid credentials, 403 FORBIDDEN for missing consent or disallowed recipient action, 409 CONFLICT for immutable/closed state, 410 CONFLICT where expiry is detected.

[server/src/modules/signing/signing.routes.ts:8](../../../src/modules/signing/signing.routes.ts#L8) · [server/src/modules/signing/signing.controller.ts:14](../../../src/modules/signing/signing.controller.ts#L14) · [server/src/modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [server/src/modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [server/src/modules/signing/signing-field-values.test.ts](../../../src/modules/signing/signing-field-values.test.ts) · [server/src/modules/signing/signing.resolvers.ts:12](../../../src/modules/signing/signing.resolvers.ts#L12) · [server/src/modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [server/src/modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [server/src/modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts) · [server/src/modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts)

### GET /api/v1/signing/fields

Signing Fields. Restricted X-Signing-Credential (JSON fallback when applicable). Path: None. Query: None. No idempotency key required.

```http
GET {{baseUrl}}/api/v1/signing/fields
X-Signing-Credential: {{signingCredential}}
```
**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for malformed inputs, 401 UNAUTHENTICATED for invalid credentials, 403 FORBIDDEN for missing consent or disallowed recipient action, 409 CONFLICT for immutable/closed state, 410 CONFLICT where expiry is detected.

[server/src/modules/signing/signing.routes.ts:9](../../../src/modules/signing/signing.routes.ts#L9) · [server/src/modules/signing/signing.controller.ts:18](../../../src/modules/signing/signing.controller.ts#L18) · [server/src/modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [server/src/modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [server/src/modules/signing/signing-field-values.test.ts](../../../src/modules/signing/signing-field-values.test.ts) · [server/src/modules/signing/signing.resolvers.ts:15](../../../src/modules/signing/signing.resolvers.ts#L15) · [server/src/modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [server/src/modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [server/src/modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts) · [server/src/modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts)

### POST /api/v1/signing/consent

Accept Electronic Consent. Restricted X-Signing-Credential (JSON fallback when applicable). Path: None. Query: None. No idempotency key required.

```http
POST {{baseUrl}}/api/v1/signing/consent
Content-Type: application/json
X-Signing-Credential: {{signingCredential}}
```
```json
{
  "confirmElectronicConsent": true
}
```

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| confirmElectronicConsent | Boolean! | Yes | — | Literal true. |

**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for malformed inputs, 401 UNAUTHENTICATED for invalid credentials, 403 FORBIDDEN for missing consent or disallowed recipient action, 409 CONFLICT for immutable/closed state, 410 CONFLICT where expiry is detected.

[server/src/modules/signing/signing.routes.ts:10](../../../src/modules/signing/signing.routes.ts#L10) · [server/src/modules/signing/signing.controller.ts:22](../../../src/modules/signing/signing.controller.ts#L22) · [server/src/modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [server/src/modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [server/src/modules/signing/signing-field-values.test.ts](../../../src/modules/signing/signing-field-values.test.ts) · [server/src/modules/signing/signing.resolvers.ts:29](../../../src/modules/signing/signing.resolvers.ts#L29) · [server/src/modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [server/src/modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [server/src/modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts) · [server/src/modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts)

### POST /api/v1/signing/signatures

Create Signature. Restricted X-Signing-Credential (JSON fallback when applicable). Path: None. Query: None. Idempotency-Key required.

```http
POST {{baseUrl}}/api/v1/signing/signatures
Content-Type: application/json
Idempotency-Key: {{idempotencyKey}}
X-Signing-Credential: {{signingCredential}}
```
```json
{
  "fieldId": "{{fieldId1}}",
  "method": "TYPED",
  "adoptedText": "Maya Chen",
  "styleId": "SCRIPT_2"
}
```

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| method | SignatureArtifactMethod! | Yes | — | TYPED, DRAWN or UPLOADED. |
| fieldId | ID | No | — | UUID scoped to the active document or authorized recipient as applicable. |
| adoptedText | String | No | — | Required for TYPED; trimmed 1–200. |
| styleId | String | No | — | Required for TYPED; trimmed 1–100. |
| assetId | ID | No | — | UUID for the authorized asset and required purpose. |

**Representative response** HTTP 201.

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


**Errors** 400 BAD_USER_INPUT for malformed inputs, 401 UNAUTHENTICATED for invalid credentials, 403 FORBIDDEN for missing consent or disallowed recipient action, 409 CONFLICT for immutable/closed state, 410 CONFLICT where expiry is detected.

[server/src/modules/signing/signing.routes.ts:11](../../../src/modules/signing/signing.routes.ts#L11) · [server/src/modules/signing/signing.controller.ts:29](../../../src/modules/signing/signing.controller.ts#L29) · [server/src/modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [server/src/modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [server/src/modules/signing/signing-field-values.test.ts](../../../src/modules/signing/signing-field-values.test.ts) · [server/src/modules/signing/signing.resolvers.ts:38](../../../src/modules/signing/signing.resolvers.ts#L38) · [server/src/modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [server/src/modules/signing/signing.service.test.ts:102](../../../src/modules/signing/signing.service.test.ts#L102) · [server/src/modules/signing/signing.service.ts:480](../../../src/modules/signing/signing.service.ts#L480) · [server/src/modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts) · [server/src/modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts)

### PATCH /api/v1/signing/fields/batch

Save Signing Fields. Restricted X-Signing-Credential (JSON fallback when applicable). Path: None. Query: None. Idempotency-Key required.

```http
PATCH {{baseUrl}}/api/v1/signing/fields/batch
Content-Type: application/json
Idempotency-Key: {{idempotencyKey}}
X-Signing-Credential: {{signingCredential}}
```
```json
{
  "updates": [
    {
      "fieldId": "{{fieldId1}}",
      "signatureArtifactId": "{{signatureArtifactId}}"
    }
  ]
}
```

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| updates | [SigningFieldUpdateInput!]! | Yes | — | 1–500 unique field IDs. Each supplies a value or artifact reference. |

**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for malformed inputs, 401 UNAUTHENTICATED for invalid credentials, 403 FORBIDDEN for missing consent or disallowed recipient action, 409 CONFLICT for immutable/closed state, 410 CONFLICT where expiry is detected.

[server/src/modules/signing/signing.routes.ts:12](../../../src/modules/signing/signing.routes.ts#L12) · [server/src/modules/signing/signing.controller.ts:37](../../../src/modules/signing/signing.controller.ts#L37) · [server/src/modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [server/src/modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [server/src/modules/signing/signing-field-values.test.ts](../../../src/modules/signing/signing-field-values.test.ts) · [server/src/modules/signing/signing.resolvers.ts:41](../../../src/modules/signing/signing.resolvers.ts#L41) · [server/src/modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [server/src/modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [server/src/modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts) · [server/src/modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts)

### POST /api/v1/signing/validate

Validate Signing Submission. Restricted X-Signing-Credential (JSON fallback when applicable). Path: None. Query: None. No idempotency key required.

```http
POST {{baseUrl}}/api/v1/signing/validate
X-Signing-Credential: {{signingCredential}}
```
**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for malformed inputs, 401 UNAUTHENTICATED for invalid credentials, 403 FORBIDDEN for missing consent or disallowed recipient action, 409 CONFLICT for immutable/closed state, 410 CONFLICT where expiry is detected.

[server/src/modules/signing/signing.routes.ts:13](../../../src/modules/signing/signing.routes.ts#L13) · [server/src/modules/signing/signing.controller.ts:44](../../../src/modules/signing/signing.controller.ts#L44) · [server/src/modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [server/src/modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [server/src/modules/signing/signing-field-values.test.ts](../../../src/modules/signing/signing-field-values.test.ts) · [server/src/modules/signing/signing.resolvers.ts:21](../../../src/modules/signing/signing.resolvers.ts#L21) · [server/src/modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [server/src/modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [server/src/modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts) · [server/src/modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts)

### POST /api/v1/signing/submit

Submit Signature. Restricted X-Signing-Credential (JSON fallback when applicable). Path: None. Query: None. Idempotency-Key required.

```http
POST {{baseUrl}}/api/v1/signing/submit
Content-Type: application/json
Idempotency-Key: {{idempotencyKey}}
X-Signing-Credential: {{signingCredential}}
```
```json
{
  "revisionId": "{{revisionId}}",
  "confirmSigningIntent": true
}
```

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| revisionId | ID! | Yes | — | See the exact input definition and service scope. |
| confirmSigningIntent | Boolean! | Yes | — | Literal true. |

**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for malformed inputs, 401 UNAUTHENTICATED for invalid credentials, 403 FORBIDDEN for missing consent or disallowed recipient action, 409 CONFLICT for immutable/closed state, 410 CONFLICT where expiry is detected.

[server/src/modules/signing/signing.routes.ts:14](../../../src/modules/signing/signing.routes.ts#L14) · [server/src/modules/signing/signing.controller.ts:48](../../../src/modules/signing/signing.controller.ts#L48) · [server/src/modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [server/src/modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [server/src/modules/signing/signing-field-values.test.ts](../../../src/modules/signing/signing-field-values.test.ts) · [server/src/modules/signing/signing.resolvers.ts:44](../../../src/modules/signing/signing.resolvers.ts#L44) · [server/src/modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [server/src/modules/signing/signing.service.test.ts:215](../../../src/modules/signing/signing.service.test.ts#L215) · [server/src/modules/signing/signing.service.ts:758](../../../src/modules/signing/signing.service.ts#L758) · [server/src/modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts) · [server/src/modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts)

### POST /api/v1/signing/approve

Approve Envelope. Restricted X-Signing-Credential (JSON fallback when applicable). Path: None. Query: None. Idempotency-Key required.

```http
POST {{baseUrl}}/api/v1/signing/approve
Content-Type: application/json
Idempotency-Key: {{idempotencyKey}}
X-Signing-Credential: {{signingCredential}}
```
```json
{
  "revisionId": "{{revisionId}}",
  "confirmApproval": true
}
```

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| revisionId | ID! | Yes | — | See the exact input definition and service scope. |
| confirmApproval | Boolean! | Yes | — | Literal true. |

**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for malformed inputs, 401 UNAUTHENTICATED for invalid credentials, 403 FORBIDDEN for missing consent or disallowed recipient action, 409 CONFLICT for immutable/closed state, 410 CONFLICT where expiry is detected.

[server/src/modules/signing/signing.routes.ts:15](../../../src/modules/signing/signing.routes.ts#L15) · [server/src/modules/signing/signing.controller.ts:60](../../../src/modules/signing/signing.controller.ts#L60) · [server/src/modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [server/src/modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [server/src/modules/signing/signing-field-values.test.ts](../../../src/modules/signing/signing-field-values.test.ts) · [server/src/modules/signing/signing.resolvers.ts:47](../../../src/modules/signing/signing.resolvers.ts#L47) · [server/src/modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [server/src/modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [server/src/modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts) · [server/src/modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts)

### POST /api/v1/signing/decline

Decline Envelope. Restricted X-Signing-Credential (JSON fallback when applicable). Path: None. Query: None. Idempotency-Key required.

```http
POST {{baseUrl}}/api/v1/signing/decline
Content-Type: application/json
Idempotency-Key: {{idempotencyKey}}
X-Signing-Credential: {{signingCredential}}
```
```json
{
  "revisionId": "{{revisionId}}",
  "confirmDecline": true,
  "reason": "Terms require correction"
}
```

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| revisionId | ID! | Yes | — | See the exact input definition and service scope. |
| confirmDecline | Boolean! | Yes | — | Literal true. |
| reason | String | No | — | Trimmed 1–500 characters when supplied. |

**Representative response** HTTP 200.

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


**Errors** 400 BAD_USER_INPUT for malformed inputs, 401 UNAUTHENTICATED for invalid credentials, 403 FORBIDDEN for missing consent or disallowed recipient action, 409 CONFLICT for immutable/closed state, 410 CONFLICT where expiry is detected.

[server/src/modules/signing/signing.routes.ts:16](../../../src/modules/signing/signing.routes.ts#L16) · [server/src/modules/signing/signing.controller.ts:72](../../../src/modules/signing/signing.controller.ts#L72) · [server/src/modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [server/src/modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [server/src/modules/signing/signing-field-values.test.ts](../../../src/modules/signing/signing-field-values.test.ts) · [server/src/modules/signing/signing.resolvers.ts:50](../../../src/modules/signing/signing.resolvers.ts#L50) · [server/src/modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [server/src/modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [server/src/modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts) · [server/src/modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts)

### POST /api/v1/signing/session/end

End Signing Session. Restricted X-Signing-Credential (JSON fallback when applicable). Path: None. Query: None. No idempotency key required.

```http
POST {{baseUrl}}/api/v1/signing/session/end
X-Signing-Credential: {{signingCredential}}
```
**Representative response** HTTP 200.

```json
{
  "success": true,
  "message": "Signing session ended",
  "data": {
    "ended": true
  }
}
```


**Errors** 400 BAD_USER_INPUT for malformed inputs, 401 UNAUTHENTICATED for invalid credentials, 403 FORBIDDEN for missing consent or disallowed recipient action, 409 CONFLICT for immutable/closed state, 410 CONFLICT where expiry is detected.

[server/src/modules/signing/signing.routes.ts:17](../../../src/modules/signing/signing.routes.ts#L17) · [server/src/modules/signing/signing.controller.ts:85](../../../src/modules/signing/signing.controller.ts#L85) · [server/src/modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [server/src/modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [server/src/modules/signing/signing-field-values.test.ts](../../../src/modules/signing/signing-field-values.test.ts) · [server/src/modules/signing/signing.resolvers.ts:53](../../../src/modules/signing/signing.resolvers.ts#L53) · [server/src/modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [server/src/modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [server/src/modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts) · [server/src/modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts)

### GET /auth/google

Begin provider OAuth authorization. Public browser OAuth with signed state validation on callbacks. Path: None. Query: None. No idempotency key required.

```http
GET {{baseUrl}}/auth/google
```
**Representative response** HTTP 302.

302 Location. Entry redirects to provider with signed state parameter; successful callback redirects to configured frontend and sets refresh cookie. Controller failures use REST error handling.

**Errors** 503 SERVICE_UNAVAILABLE when provider configuration is absent. Missing callback parameters and unclassified provider errors become 500 INTERNAL_SERVER_ERROR through the error normalizer.

server/src/modules/auth/auth.routes.ts:21 (historical path: `../../src/modules/auth/auth.routes.ts`)

### GET /auth/google/callback

Finish provider OAuth exchange. Public browser OAuth with signed state validation on callbacks. Path: None. Query: code, state (OAuth provider callback); optional trusted returnTo. No idempotency key required.

```http
GET {{baseUrl}}/auth/google/callback?code={{oauthCode}}&state={{oauthState}}
```
**Representative response** HTTP 302.

302 Location. Entry redirects to provider with signed state parameter; successful callback redirects to configured frontend and sets refresh cookie. Controller failures use REST error handling.

**Errors** 503 SERVICE_UNAVAILABLE when provider configuration is absent. Missing callback parameters and unclassified provider errors become 500 INTERNAL_SERVER_ERROR through the error normalizer.

server/src/modules/auth/auth.routes.ts:40 (historical path: `../../src/modules/auth/auth.routes.ts`)

### GET /auth/github

Begin provider OAuth authorization. Public browser OAuth with signed state validation on callbacks. Path: None. Query: None. No idempotency key required.

```http
GET {{baseUrl}}/auth/github
```
**Representative response** HTTP 302.

302 Location. Entry redirects to provider with signed state parameter; successful callback redirects to configured frontend and sets refresh cookie. Controller failures use REST error handling.

**Errors** 503 SERVICE_UNAVAILABLE when provider configuration is absent. Missing callback parameters and unclassified provider errors become 500 INTERNAL_SERVER_ERROR through the error normalizer.

server/src/modules/auth/auth.routes.ts:89 (historical path: `../../src/modules/auth/auth.routes.ts`)

### GET /auth/github/callback

Finish provider OAuth exchange. Public browser OAuth with signed state validation on callbacks. Path: None. Query: code, state (OAuth provider callback); optional trusted returnTo. No idempotency key required.

```http
GET {{baseUrl}}/auth/github/callback?code={{oauthCode}}&state={{oauthState}}
```
**Representative response** HTTP 302.

302 Location. Entry redirects to provider with signed state parameter; successful callback redirects to configured frontend and sets refresh cookie. Controller failures use REST error handling.

**Errors** 503 SERVICE_UNAVAILABLE when provider configuration is absent. Missing callback parameters and unclassified provider errors become 500 INTERNAL_SERVER_ERROR through the error normalizer.

server/src/modules/auth/auth.routes.ts:106 (historical path: `../../src/modules/auth/auth.routes.ts`)

### GET /health

Health. Public browser OAuth with signed state validation on callbacks. Path: None. Query: None. No idempotency key required.

```http
GET {{baseUrl}}/health
```
**Representative response** HTTP 200.

```json
{
  "success": true,
  "message": "Zep Docx server is running successfully",
  "data": {
    "uptime": 120,
    "timestamp": "2026-12-08T08:00:00.000Z"
  }
}
```


**Errors** Public response; a disabled development dashboard is unregistered.

[server/src/modules/health/health.routes.ts:15](../../../src/modules/health/health.routes.ts#L15)

### GET /health/dashboard

Development-only metrics HTML. Public browser OAuth with signed state validation on callbacks. Path: None. Query: None. No idempotency key required.

```http
GET {{baseUrl}}/health/dashboard
```
**Representative response** HTTP 200.

HTML document; Cache-Control: no-store.

**Errors** Public response; a disabled development dashboard is unregistered.

[server/src/modules/health/health.routes.ts:31](../../../src/modules/health/health.routes.ts#L31)

### GET /

API landing HTML. Public browser OAuth with signed state validation on callbacks. Path: None. Query: None. No idempotency key required.

```http
GET {{baseUrl}}/
```
**Representative response** HTTP 200.

HTML document; Cache-Control: no-store.

**Errors** Public response; a disabled development dashboard is unregistered.

[server/src/modules/home/home.routes.ts:9](../../../src/modules/home/home.routes.ts#L9)

### GET /api/internal/outbox

Process internal PDF and email work. Configured cron bearer secret. Path: None. Query: None. No idempotency key required.

```http
GET {{baseUrl}}/api/internal/outbox
Authorization: Bearer {{cronSecret}}
```
**Representative response** HTTP 200.

```json
{
  "success": true,
  "message": "Workflow batch processed",
  "data": {
    "processed": 0
  }
}
```


**Errors** 401 incorrect/missing bearer; 503 unconfigured.

server/src/modules/outbox/outbox-cron.routes.ts:15 (historical path: `../../src/modules/outbox/outbox-cron.routes.ts`)


## GraphQL operation reference

POST {{graphqlUrl}} as application/json. The exact definitions are embedded below. Two internal _empty SDL placeholders, one on each root, default-resolve to null and are excluded from operation counts.

### query health

Return type `Health!`. Public or scoped token in input where declared.

**Postman JSON**

```json
{
  "query": "query Health {\n  health {\n    success\n    message\n    uptime\n    timestamp\n  }\n}",
  "operationName": "Health",
  "variables": {}
}
```
**Representative success**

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
**Applicable error family** Authentication, application validation and availability failures use the transport conventions above.

[server/src/modules/health/health.schema.ts:10](../../../src/modules/health/health.schema.ts#L10) · [server/src/modules/health/health.resolver.ts](../../../src/modules/health/health.resolver.ts) · [server/src/modules/health/health.service.ts](../../../src/modules/health/health.service.ts)

### query me

Return type `User!`. Bearer access token for the active platform user and session; scoped to owner or self.

**Postman JSON**

```json
{
  "query": "query Me {\n  me {\n    id\n    email\n    firstName\n    lastName\n    avatarUrl\n    role\n    status\n    emailVerifiedAt\n    lastLoginAt\n    createdAt\n    updatedAt\n  }\n}",
  "operationName": "Me",
  "variables": {}
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for validation and 401 UNAUTHENTICATED when protected.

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
[server/src/modules/users/user.schema.ts:50](../../../src/modules/users/user.schema.ts#L50) · [server/src/modules/users/user.resolver.ts:22](../../../src/modules/users/user.resolver.ts#L22) · [server/src/modules/users/user.service.ts](../../../src/modules/users/user.service.ts) · [server/src/modules/users/user.validation.ts](../../../src/modules/users/user.validation.ts)

### query mySessions

Return type `[AuthSession!]!`. Bearer access token for the active platform user and session; scoped to owner or self.

**Postman JSON**

```json
{
  "query": "query MySessions {\n  mySessions {\n    id\n    ipAddress\n    userAgent\n    createdAt\n    expiresAt\n  }\n}",
  "operationName": "MySessions",
  "variables": {}
}
```
**Representative success**

```json
{
  "data": {
    "mySessions": [
      {
        "id": "ca15f911-d016-47da-8a30-000000000015",
        "ipAddress": null,
        "userAgent": null,
        "createdAt": "2026-12-08T08:00:00.000Z",
        "expiresAt": "2026-12-08T08:00:00.000Z"
      }
    ]
  }
}
```
**Applicable error family** 400 validation; 401 invalid login/expired session; 403 inactive user; 409 existing email; 429 login limit; 503 mail/auth provider unavailable where applicable.

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "mySessions"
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
server/src/modules/auth/auth.schema.ts:66 (historical path: `../../src/modules/auth/auth.schema.ts`) · server/src/modules/auth/auth.resolver.ts:8 (historical path: `../../src/modules/auth/auth.resolver.ts`) · server/src/modules/auth/auth.service.rate-limit.test.ts (historical path: `../../src/modules/auth/auth.service.rate-limit.test.ts`) · server/src/modules/auth/auth.service.ts:277 (historical path: `../../src/modules/auth/auth.service.ts`) · server/src/modules/auth/auth.validation.test.ts (historical path: `../../src/modules/auth/auth.validation.test.ts`) · server/src/modules/auth/auth.validation.ts (historical path: `../../src/modules/auth/auth.validation.ts`)

### query myAuthIdentities

Return type `[AuthIdentity!]!`. Bearer access token for the active platform user and session; scoped to owner or self.

**Postman JSON**

```json
{
  "query": "query MyAuthIdentities {\n  myAuthIdentities {\n    id\n    provider\n    createdAt\n  }\n}",
  "operationName": "MyAuthIdentities",
  "variables": {}
}
```
**Representative success**

```json
{
  "data": {
    "myAuthIdentities": [
      {
        "id": "ca15f911-d016-47da-8a30-000000000001",
        "provider": "LOCAL",
        "createdAt": "2026-12-08T08:00:00.000Z"
      }
    ]
  }
}
```
**Applicable error family** 400 validation; 401 invalid login/expired session; 403 inactive user; 409 existing email; 429 login limit; 503 mail/auth provider unavailable where applicable.

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "myAuthIdentities"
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
server/src/modules/auth/auth.schema.ts:67 (historical path: `../../src/modules/auth/auth.schema.ts`) · server/src/modules/auth/auth.resolver.ts:12 (historical path: `../../src/modules/auth/auth.resolver.ts`) · server/src/modules/auth/auth.service.rate-limit.test.ts (historical path: `../../src/modules/auth/auth.service.rate-limit.test.ts`) · server/src/modules/auth/auth.service.ts:288 (historical path: `../../src/modules/auth/auth.service.ts`) · server/src/modules/auth/auth.validation.test.ts (historical path: `../../src/modules/auth/auth.validation.test.ts`) · server/src/modules/auth/auth.validation.ts (historical path: `../../src/modules/auth/auth.validation.ts`)

### query fileAsset

Return type `FileAsset!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| id | ID! | Yes | — | See the exact input definition and service scope. |

**Postman JSON**

```json
{
  "query": "query FileAsset($id: ID!) {\n  fileAsset(id: $id) {\n    id\n    ownerId\n    originalFilename\n    mimeType\n    sizeBytes\n    checksum\n    pageCount\n    purpose\n    status\n    verifiedAt\n    uploadExpiresAt\n    createdAt\n  }\n}",
  "operationName": "FileAsset",
  "variables": {
    "id": "{{assetId}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for metadata, 404 NOT_FOUND for ownership/lookup, 409 CONFLICT for invalid upload lifecycle, 413 PAYLOAD_TOO_LARGE at configured limit, 503 SERVICE_UNAVAILABLE for storage.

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
[server/src/modules/files/file.schema.ts:55](../../../src/modules/files/file.schema.ts#L55) · [server/src/modules/files/file.cleanup.service.ts](../../../src/modules/files/file.cleanup.service.ts) · [server/src/modules/files/file.resolvers.ts:14](../../../src/modules/files/file.resolvers.ts#L14) · [server/src/modules/files/file.service.test.ts](../../../src/modules/files/file.service.test.ts) · [server/src/modules/files/file.service.ts](../../../src/modules/files/file.service.ts) · [server/src/modules/files/file.validation.test.ts](../../../src/modules/files/file.validation.test.ts) · [server/src/modules/files/file.validation.ts](../../../src/modules/files/file.validation.ts)

### query myEnvelopes

Return type `EnvelopePage!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| first | Int | No | 20 | Page size; default 20. Envelopes and templates 1–100. |
| after | String | No | — | Opaque cursor; same filters and order when paging. |
| status | EnvelopeStatus | No | — | Declared lifecycle enum. |
| search | String | No | — | Trimmed string max 100 for envelope/template lists. |
| sort | EnvelopeSort | No | — | See the exact input definition and service scope. |
| createdFrom | String | No | — | See the exact input definition and service scope. |
| createdBefore | String | No | — | See the exact input definition and service scope. |
| includeTotal | Boolean | No | — | See the exact input definition and service scope. |

**Postman JSON**

```json
{
  "query": "query MyEnvelopes($first: Int, $includeTotal: Boolean) {\n  myEnvelopes(first: $first, includeTotal: $includeTotal) {\n    items {\n      id\n      creatorId\n      title\n      subject\n      message\n      status\n      signingMode\n      configurationVersion\n      structuralVersion\n      issuedConfigurationVersion\n      currentRevisionId\n      workingConfigurationDiffersFromIssuedRevision\n      expiresAt\n      sentAt\n      completedAt\n      voidedAt\n      createdAt\n      updatedAt\n    }\n    pageInfo {\n      hasNextPage\n      endCursor\n    }\n    totalCount\n  }\n}",
  "operationName": "MyEnvelopes",
  "variables": {
    "first": 20,
    "includeTotal": true
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for UUID/input/cursor, 404 NOT_FOUND for ownership and lookup, 409 CONFLICT for stale version, idempotency or lifecycle on mutations.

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
[server/src/modules/envelopes/envelope.schema.ts:74](../../../src/modules/envelopes/envelope.schema.ts#L74) · [server/src/modules/envelopes/envelope.repository.test.ts](../../../src/modules/envelopes/envelope.repository.test.ts) · [server/src/modules/envelopes/envelope.resolvers.ts:22](../../../src/modules/envelopes/envelope.resolvers.ts#L22) · [server/src/modules/envelopes/envelope.service.test.ts](../../../src/modules/envelopes/envelope.service.test.ts) · [server/src/modules/envelopes/envelope.service.ts](../../../src/modules/envelopes/envelope.service.ts) · [server/src/modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts) · [server/src/modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts)

### query envelope

Return type `Envelope!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| id | ID! | Yes | — | See the exact input definition and service scope. |

**Postman JSON**

```json
{
  "query": "query Envelope($id: ID!) {\n  envelope(id: $id) {\n    id\n    creatorId\n    title\n    subject\n    message\n    status\n    signingMode\n    configurationVersion\n    structuralVersion\n    issuedConfigurationVersion\n    currentRevisionId\n    workingConfigurationDiffersFromIssuedRevision\n    expiresAt\n    sentAt\n    completedAt\n    voidedAt\n    createdAt\n    updatedAt\n  }\n}",
  "operationName": "Envelope",
  "variables": {
    "id": "{{envelopeId}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for UUID/input/cursor, 404 NOT_FOUND for ownership and lookup, 409 CONFLICT for stale version, idempotency or lifecycle on mutations.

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
[server/src/modules/envelopes/envelope.schema.ts:84](../../../src/modules/envelopes/envelope.schema.ts#L84) · [server/src/modules/envelopes/envelope.repository.test.ts](../../../src/modules/envelopes/envelope.repository.test.ts) · [server/src/modules/envelopes/envelope.resolvers.ts:30](../../../src/modules/envelopes/envelope.resolvers.ts#L30) · [server/src/modules/envelopes/envelope.service.test.ts](../../../src/modules/envelopes/envelope.service.test.ts) · [server/src/modules/envelopes/envelope.service.ts](../../../src/modules/envelopes/envelope.service.ts) · [server/src/modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts) · [server/src/modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts)

### query document

Return type `EnvelopeDocument`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |

**Postman JSON**

```json
{
  "query": "query Document($envelopeId: ID!) {\n  document(envelopeId: $envelopeId) {\n    id\n    envelopeId\n    sourceAssetId\n    name\n    pageCount\n    sourceAsset {\n      id\n      originalFilename\n      mimeType\n      sizeBytes\n      checksum\n      verifiedAt\n    }\n    fields {\n      id\n      envelopeId\n      documentId\n      recipientId\n      type\n      label\n      placeholder\n      pageNumber\n      x\n      y\n      width\n      height\n      required\n      readOnly\n      valueSource\n      configuration\n      radioGroupId\n      createdAt\n      updatedAt\n    }\n    createdAt\n    updatedAt\n  }\n}",
  "operationName": "Document",
  "variables": {
    "envelopeId": "{{envelopeId}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for UUID/configuration, 404 NOT_FOUND for inaccessible envelope/source, 409 CONFLICT for existing document, lifecycle, fields requiring clear confirmation or stale version.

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
  "data": {
    "document": null
  }
}
```
[server/src/modules/documents/document.schema.ts:24](../../../src/modules/documents/document.schema.ts#L24) · [server/src/modules/documents/document.resolvers.ts:14](../../../src/modules/documents/document.resolvers.ts#L14) · [server/src/modules/documents/document.service.test.ts](../../../src/modules/documents/document.service.test.ts) · [server/src/modules/documents/document.service.ts](../../../src/modules/documents/document.service.ts) · [server/src/modules/documents/document.validation.test.ts](../../../src/modules/documents/document.validation.test.ts) · [server/src/modules/documents/document.validation.ts](../../../src/modules/documents/document.validation.ts)

### query recipients

Return type `[EnvelopeRecipient!]!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |

**Postman JSON**

```json
{
  "query": "query Recipients($envelopeId: ID!) {\n  recipients(envelopeId: $envelopeId) {\n    id\n    envelopeId\n    name\n    email\n    phone\n    company\n    jobTitle\n    role\n    signingOrder\n    status\n    viewedAt\n    signedAt\n    declinedAt\n    createdAt\n    updatedAt\n  }\n}",
  "operationName": "Recipients",
  "variables": {
    "envelopeId": "{{envelopeId}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for UUID/contact/order, 404 NOT_FOUND for inaccessible or missing recipient, 409 CONFLICT for stale version, lifecycle or field-clearing conflict.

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
[server/src/modules/recipients/recipient.schema.ts:43](../../../src/modules/recipients/recipient.schema.ts#L43) · [server/src/modules/recipients/recipient.resolvers.ts:15](../../../src/modules/recipients/recipient.resolvers.ts#L15) · [server/src/modules/recipients/recipient.service.ts](../../../src/modules/recipients/recipient.service.ts) · [server/src/modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts) · [server/src/modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts)

### query recipient

Return type `EnvelopeRecipient!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| recipientId | ID! | Yes | — | UUID of an active recipient of the envelope. |

**Postman JSON**

```json
{
  "query": "query Recipient($envelopeId: ID!, $recipientId: ID!) {\n  recipient(envelopeId: $envelopeId, recipientId: $recipientId) {\n    id\n    envelopeId\n    name\n    email\n    phone\n    company\n    jobTitle\n    role\n    signingOrder\n    status\n    viewedAt\n    signedAt\n    declinedAt\n    createdAt\n    updatedAt\n  }\n}",
  "operationName": "Recipient",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "recipientId": "{{recipientId1}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for UUID/contact/order, 404 NOT_FOUND for inaccessible or missing recipient, 409 CONFLICT for stale version, lifecycle or field-clearing conflict.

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
[server/src/modules/recipients/recipient.schema.ts:36](../../../src/modules/recipients/recipient.schema.ts#L36) · [server/src/modules/recipients/recipient.resolvers.ts:23](../../../src/modules/recipients/recipient.resolvers.ts#L23) · [server/src/modules/recipients/recipient.service.ts](../../../src/modules/recipients/recipient.service.ts) · [server/src/modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts) · [server/src/modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts)

### query fields

Return type `[DocumentField!]!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |

**Postman JSON**

```json
{
  "query": "query Fields($envelopeId: ID!) {\n  fields(envelopeId: $envelopeId) {\n    id\n    envelopeId\n    documentId\n    recipientId\n    type\n    label\n    placeholder\n    pageNumber\n    x\n    y\n    width\n    height\n    required\n    readOnly\n    valueSource\n    configuration\n    radioGroupId\n    createdAt\n    updatedAt\n  }\n}",
  "operationName": "Fields",
  "variables": {
    "envelopeId": "{{envelopeId}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for geometry/page/recipient, 404 NOT_FOUND for missing resources, 409 CONFLICT for stale batch or document/lifecycle conflicts.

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
[server/src/modules/fields/field.schema.ts:49](../../../src/modules/fields/field.schema.ts#L49) · [server/src/modules/fields/field.resolvers.ts:23](../../../src/modules/fields/field.resolvers.ts#L23) · [server/src/modules/fields/field.service.test.ts](../../../src/modules/fields/field.service.test.ts) · [server/src/modules/fields/field.service.ts](../../../src/modules/fields/field.service.ts) · [server/src/modules/fields/field.validation.test.ts](../../../src/modules/fields/field.validation.test.ts) · [server/src/modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts)

### query field

Return type `DocumentField!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| fieldId | ID! | Yes | — | UUID scoped to the active document or authorized recipient as applicable. |

**Postman JSON**

```json
{
  "query": "query Field($envelopeId: ID!, $fieldId: ID!) {\n  field(envelopeId: $envelopeId, fieldId: $fieldId) {\n    id\n    envelopeId\n    documentId\n    recipientId\n    type\n    label\n    placeholder\n    pageNumber\n    x\n    y\n    width\n    height\n    required\n    readOnly\n    valueSource\n    configuration\n    radioGroupId\n    createdAt\n    updatedAt\n  }\n}",
  "operationName": "Field",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "fieldId": "{{fieldId1}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for geometry/page/recipient, 404 NOT_FOUND for missing resources, 409 CONFLICT for stale batch or document/lifecycle conflicts.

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
[server/src/modules/fields/field.schema.ts:94](../../../src/modules/fields/field.schema.ts#L94) · [server/src/modules/fields/field.resolvers.ts:31](../../../src/modules/fields/field.resolvers.ts#L31) · [server/src/modules/fields/field.service.test.ts](../../../src/modules/fields/field.service.test.ts) · [server/src/modules/fields/field.service.ts](../../../src/modules/fields/field.service.ts) · [server/src/modules/fields/field.validation.test.ts:29](../../../src/modules/fields/field.validation.test.ts#L29) · [server/src/modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts)

### query envelopeRevisions

Return type `EnvelopeRevisionPage!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| first | Int | No | 20 | Page size; default 20. Envelopes and templates 1–100. |
| after | String | No | — | Opaque cursor; same filters and order when paging. |

**Postman JSON**

```json
{
  "query": "query EnvelopeRevisions($envelopeId: ID!, $first: Int) {\n  envelopeRevisions(envelopeId: $envelopeId, first: $first) {\n    items {\n      id\n      revisionNumber\n      configurationVersion\n      issuedAt\n      contentHash\n      snapshotHash\n      createdById\n      workflowStatus\n      isCurrent\n    }\n    pageInfo {\n      hasNextPage\n      endCursor\n    }\n  }\n}",
  "operationName": "EnvelopeRevisions",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "first": 20
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for UUID/body/cursor, 404 NOT_FOUND for inaccessible revision/recipient, 409 CONFLICT for state/version/key conflicts, 422 BAD_USER_INPUT for incomplete send/reissue.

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
[server/src/modules/revisions/revision.schema.ts:173](../../../src/modules/revisions/revision.schema.ts#L173) · [server/src/modules/revisions/revision.resolvers.ts:17](../../../src/modules/revisions/revision.resolvers.ts#L17) · [server/src/modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [server/src/modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) · [server/src/modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts) · [server/src/modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts)

### query envelopeRevision

Return type `EnvelopeRevisionDetail!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| revisionId | ID! | Yes | — | See the exact input definition and service scope. |

**Postman JSON**

```json
{
  "query": "query EnvelopeRevision($envelopeId: ID!, $revisionId: ID!) {\n  envelopeRevision(envelopeId: $envelopeId, revisionId: $revisionId) {\n    id\n    envelopeId\n    revisionNumber\n    configurationVersion\n    issuedAt\n    reason\n    contentHash\n    snapshotHash\n    snapshot\n    workflowStatus\n    recipients {\n      id\n      recipientId\n      name\n      email\n      role\n      signingOrder\n      status\n      invitationEmailStatus\n      invitationEmailAcceptedAt\n      invitationEmailRetryAt\n      invitedAt\n      viewedAt\n      completedAt\n      declinedAt\n    }\n  }\n}",
  "operationName": "EnvelopeRevision",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "revisionId": "{{revisionId}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for UUID/body/cursor, 404 NOT_FOUND for inaccessible revision/recipient, 409 CONFLICT for state/version/key conflicts, 422 BAD_USER_INPUT for incomplete send/reissue.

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
[server/src/modules/revisions/revision.schema.ts:174](../../../src/modules/revisions/revision.schema.ts#L174) · [server/src/modules/revisions/revision.resolvers.ts:25](../../../src/modules/revisions/revision.resolvers.ts#L25) · [server/src/modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [server/src/modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) · [server/src/modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts) · [server/src/modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts)

### query creatorSigningPreview

Return type `CreatorSigningPreview!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| revisionId | ID! | Yes | — | See the exact input definition and service scope. |

**Postman JSON**

```json
{
  "query": "query CreatorSigningPreview($envelopeId: ID!, $revisionId: ID!) {\n  creatorSigningPreview(envelopeId: $envelopeId, revisionId: $revisionId) {\n    revisionId\n    revisionNumber\n    sourceAssetId\n    envelopeStatus\n    recipients {\n      recipientId\n      name\n      role\n      status\n      completedAt\n    }\n    fields {\n      fieldId\n      recipientId\n      type\n      label\n      pageNumber\n      x\n      y\n      width\n      height\n      required\n      configuration\n      radioGroupId\n      value\n      submittedAt\n      signatureMethod\n      signatureText\n      signatureStyleId\n      signaturePreviewUrl\n    }\n  }\n}",
  "operationName": "CreatorSigningPreview",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "revisionId": "{{revisionId}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for UUID/body/cursor, 404 NOT_FOUND for inaccessible revision/recipient, 409 CONFLICT for state/version/key conflicts, 422 BAD_USER_INPUT for incomplete send/reissue.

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
[server/src/modules/revisions/revision.schema.ts:175](../../../src/modules/revisions/revision.schema.ts#L175) · [server/src/modules/revisions/revision.resolvers.ts:37](../../../src/modules/revisions/revision.resolvers.ts#L37) · [server/src/modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [server/src/modules/revisions/revision.service.ts](../../../src/modules/revisions/revision.service.ts) · [server/src/modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts) · [server/src/modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts)

### query myTemplates

Return type `TemplatePage!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| first | Int | No | 20 | Page size; default 20. Envelopes and templates 1–100. |
| after | String | No | — | Opaque cursor; same filters and order when paging. |
| status | TemplateStatus | No | — | Declared lifecycle enum. |
| search | String | No | — | Trimmed string max 100 for envelope/template lists. |

**Postman JSON**

```json
{
  "query": "query MyTemplates($first: Int) {\n  myTemplates(first: $first) {\n    items {\n      id\n      name\n      description\n      subject\n      message\n      signingMode\n      status\n      configurationVersion\n      structuralVersion\n      createdAt\n      updatedAt\n    }\n    pageInfo {\n      hasNextPage\n      endCursor\n    }\n  }\n}",
  "operationName": "MyTemplates",
  "variables": {
    "first": 20
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for schema and cursor, 404 NOT_FOUND for inaccessible template, 409 CONFLICT for state/version or idempotency.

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
[server/src/modules/templates/template.schema.ts:95](../../../src/modules/templates/template.schema.ts#L95) · [server/src/modules/templates/template.resolvers.ts:18](../../../src/modules/templates/template.resolvers.ts#L18) · [server/src/modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [server/src/modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts) · [server/src/modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts)

### query template

Return type `Template!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| id | ID! | Yes | — | See the exact input definition and service scope. |

**Postman JSON**

```json
{
  "query": "query Template($id: ID!) {\n  template(id: $id) {\n    id\n    name\n    description\n    subject\n    message\n    signingMode\n    status\n    configurationVersion\n    structuralVersion\n    createdAt\n    updatedAt\n  }\n}",
  "operationName": "Template",
  "variables": {
    "id": "{{templateId}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for schema and cursor, 404 NOT_FOUND for inaccessible template, 409 CONFLICT for state/version or idempotency.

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
[server/src/modules/templates/template.schema.ts:96](../../../src/modules/templates/template.schema.ts#L96) · [server/src/modules/templates/template.resolvers.ts:22](../../../src/modules/templates/template.resolvers.ts#L22) · [server/src/modules/templates/template.service.ts](../../../src/modules/templates/template.service.ts) · [server/src/modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts) · [server/src/modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts)

### query signingContext

Return type `SigningContextView!`. Restricted signing credential, current revision/recipient, role and consent checks where applicable.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| signingCredential | String! | Yes | — | 43–64 base64url characters; restricted to recipient and revision. |

**Postman JSON**

```json
{
  "query": "query SigningContext($signingCredential: String!) {\n  signingContext(signingCredential: $signingCredential) {\n    revisionId\n    revisionNumber\n    title\n    senderName\n    recipient {\n      name\n      email\n      role\n      status\n    }\n    document {\n      name\n      pageCount\n    }\n    consentRequired\n    consentAccepted\n    consentPolicyVersion\n    consentText\n    permissions {\n      canView\n      canEditDraftFields\n      canSubmit\n      canDecline\n      canApprove\n    }\n    progress {\n      requiredFields\n      completedRequiredFields\n    }\n  }\n}",
  "operationName": "SigningContext",
  "variables": {
    "signingCredential": "{{signingCredential}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for malformed inputs, 401 UNAUTHENTICATED for invalid credentials, 403 FORBIDDEN for missing consent or disallowed recipient action, 409 CONFLICT for immutable/closed state, 410 CONFLICT where expiry is detected.

[server/src/modules/signing/signing.schema.ts:212](../../../src/modules/signing/signing.schema.ts#L212) · [server/src/modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [server/src/modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [server/src/modules/signing/signing-field-values.test.ts](../../../src/modules/signing/signing-field-values.test.ts) · [server/src/modules/signing/signing.resolvers.ts:12](../../../src/modules/signing/signing.resolvers.ts#L12) · [server/src/modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [server/src/modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [server/src/modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts) · [server/src/modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts)

### query signingFields

Return type `[SigningFieldView!]!`. Restricted signing credential, current revision/recipient, role and consent checks where applicable.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| signingCredential | String! | Yes | — | 43–64 base64url characters; restricted to recipient and revision. |

**Postman JSON**

```json
{
  "query": "query SigningFields($signingCredential: String!) {\n  signingFields(signingCredential: $signingCredential) {\n    fieldId\n    recipientId\n    assignedToViewer\n    type\n    label\n    placeholder\n    pageNumber\n    x\n    y\n    width\n    height\n    required\n    readOnly\n    valueSource\n    configuration\n    radioGroupId\n    value\n    status\n    signatureArtifactId\n    signatureMethod\n    signatureText\n    signatureStyleId\n    signaturePreviewUrl\n  }\n}",
  "operationName": "SigningFields",
  "variables": {
    "signingCredential": "{{signingCredential}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for malformed inputs, 401 UNAUTHENTICATED for invalid credentials, 403 FORBIDDEN for missing consent or disallowed recipient action, 409 CONFLICT for immutable/closed state, 410 CONFLICT where expiry is detected.

[server/src/modules/signing/signing.schema.ts:213](../../../src/modules/signing/signing.schema.ts#L213) · [server/src/modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [server/src/modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [server/src/modules/signing/signing-field-values.test.ts](../../../src/modules/signing/signing-field-values.test.ts) · [server/src/modules/signing/signing.resolvers.ts:15](../../../src/modules/signing/signing.resolvers.ts#L15) · [server/src/modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [server/src/modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [server/src/modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts) · [server/src/modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts)

### query signingDocumentDownloadUrl

Return type `SigningDocumentDownloadView!`. Restricted signing credential, current revision/recipient, role and consent checks where applicable.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| signingCredential | String! | Yes | — | 43–64 base64url characters; restricted to recipient and revision. |

**Postman JSON**

```json
{
  "query": "query SigningDocumentDownloadUrl($signingCredential: String!) {\n  signingDocumentDownloadUrl(signingCredential: $signingCredential) {\n    downloadUrl\n    expiresAt\n  }\n}",
  "operationName": "SigningDocumentDownloadUrl",
  "variables": {
    "signingCredential": "{{signingCredential}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for malformed inputs, 401 UNAUTHENTICATED for invalid credentials, 403 FORBIDDEN for missing consent or disallowed recipient action, 409 CONFLICT for immutable/closed state, 410 CONFLICT where expiry is detected.

[server/src/modules/signing/signing.schema.ts:214](../../../src/modules/signing/signing.schema.ts#L214) · [server/src/modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [server/src/modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [server/src/modules/signing/signing-field-values.test.ts](../../../src/modules/signing/signing-field-values.test.ts) · [server/src/modules/signing/signing.resolvers.ts:18](../../../src/modules/signing/signing.resolvers.ts#L18) · [server/src/modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [server/src/modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [server/src/modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts) · [server/src/modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts)

### query validateSigningSubmission

Return type `SigningValidationView!`. Restricted signing credential, current revision/recipient, role and consent checks where applicable.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| signingCredential | String! | Yes | — | 43–64 base64url characters; restricted to recipient and revision. |

**Postman JSON**

```json
{
  "query": "query ValidateSigningSubmission($signingCredential: String!) {\n  validateSigningSubmission(signingCredential: $signingCredential) {\n    valid\n    requiredFieldCount\n    completedRequiredFieldCount\n    errors {\n      code\n      fieldId\n      pageNumber\n      message\n    }\n  }\n}",
  "operationName": "ValidateSigningSubmission",
  "variables": {
    "signingCredential": "{{signingCredential}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for malformed inputs, 401 UNAUTHENTICATED for invalid credentials, 403 FORBIDDEN for missing consent or disallowed recipient action, 409 CONFLICT for immutable/closed state, 410 CONFLICT where expiry is detected.

[server/src/modules/signing/signing.schema.ts:215](../../../src/modules/signing/signing.schema.ts#L215) · [server/src/modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [server/src/modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [server/src/modules/signing/signing-field-values.test.ts](../../../src/modules/signing/signing-field-values.test.ts) · [server/src/modules/signing/signing.resolvers.ts:21](../../../src/modules/signing/signing.resolvers.ts#L21) · [server/src/modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [server/src/modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [server/src/modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts) · [server/src/modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts)

### query finalizationStatus

Return type `FinalizationStatusView!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| revisionId | ID! | Yes | — | See the exact input definition and service scope. |

**Postman JSON**

```json
{
  "query": "query FinalizationStatus($envelopeId: ID!, $revisionId: ID!) {\n  finalizationStatus(envelopeId: $envelopeId, revisionId: $revisionId) {\n    revisionId\n    signingStatus\n    finalizationStatus\n    requiredRecipientCount\n    completedRecipientCount\n    signedDocumentAvailable\n    auditCertificateAvailable\n    progressPercent\n    processingStage\n    processingMessage\n    attemptCount\n    startedAt\n    updatedAt\n    canRetry\n    errorCode\n  }\n}",
  "operationName": "FinalizationStatus",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "revisionId": "{{revisionId}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for invalid parameters, 404 NOT_FOUND for inaccessible artifacts or revision, 409 CONFLICT for non-retryable workflow conditions.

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
[server/src/modules/finalization/finalization.schema.ts:19](../../../src/modules/finalization/finalization.schema.ts#L19) · [server/src/modules/finalization/completion-link.test.ts](../../../src/modules/finalization/completion-link.test.ts) · [server/src/modules/finalization/finalization.resolvers.ts:17](../../../src/modules/finalization/finalization.resolvers.ts#L17) · [server/src/modules/finalization/finalization.service.test.ts](../../../src/modules/finalization/finalization.service.test.ts) · [server/src/modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) · [server/src/modules/finalization/pdf-job-policy.test.ts](../../../src/modules/finalization/pdf-job-policy.test.ts)

### query envelopeArtifacts

Return type `[FinalizationArtifactView!]!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| revisionId | ID! | Yes | — | See the exact input definition and service scope. |

**Postman JSON**

```json
{
  "query": "query EnvelopeArtifacts($envelopeId: ID!, $revisionId: ID!) {\n  envelopeArtifacts(envelopeId: $envelopeId, revisionId: $revisionId) {\n    artifactType\n    filename\n    mimeType\n    sizeBytes\n    pageCount\n    checksumSha256\n    renderingVersion\n    publishedAt\n  }\n}",
  "operationName": "EnvelopeArtifacts",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "revisionId": "{{revisionId}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for invalid parameters, 404 NOT_FOUND for inaccessible artifacts or revision, 409 CONFLICT for non-retryable workflow conditions.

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
[server/src/modules/finalization/finalization.schema.ts:90](../../../src/modules/finalization/finalization.schema.ts#L90) · [server/src/modules/finalization/completion-link.test.ts](../../../src/modules/finalization/completion-link.test.ts) · [server/src/modules/finalization/finalization.resolvers.ts:21](../../../src/modules/finalization/finalization.resolvers.ts#L21) · [server/src/modules/finalization/finalization.service.test.ts](../../../src/modules/finalization/finalization.service.test.ts) · [server/src/modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) · [server/src/modules/finalization/pdf-job-policy.test.ts](../../../src/modules/finalization/pdf-job-policy.test.ts)

### query signedDocumentDownloadUrl

Return type `ArtifactDownloadView!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| revisionId | ID! | Yes | — | See the exact input definition and service scope. |
| attachment | Boolean | No | false | Boolean for GraphQL; REST uses attachment=true. Creator default false; completion default true. |

**Postman JSON**

```json
{
  "query": "query SignedDocumentDownloadUrl($envelopeId: ID!, $revisionId: ID!, $attachment: Boolean) {\n  signedDocumentDownloadUrl(\n    envelopeId: $envelopeId\n    revisionId: $revisionId\n    attachment: $attachment\n  ) {\n    url\n    filename\n    mimeType\n    expiresAt\n  }\n}",
  "operationName": "SignedDocumentDownloadUrl",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "revisionId": "{{revisionId}}",
    "attachment": false
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for invalid parameters, 404 NOT_FOUND for inaccessible artifacts or revision, 409 CONFLICT for non-retryable workflow conditions.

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
[server/src/modules/finalization/finalization.schema.ts:91](../../../src/modules/finalization/finalization.schema.ts#L91) · [server/src/modules/finalization/completion-link.test.ts](../../../src/modules/finalization/completion-link.test.ts) · [server/src/modules/finalization/finalization.resolvers.ts:25](../../../src/modules/finalization/finalization.resolvers.ts#L25) · [server/src/modules/finalization/finalization.service.test.ts](../../../src/modules/finalization/finalization.service.test.ts) · [server/src/modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) · [server/src/modules/finalization/pdf-job-policy.test.ts](../../../src/modules/finalization/pdf-job-policy.test.ts)

### query auditCertificateDownloadUrl

Return type `ArtifactDownloadView!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| revisionId | ID! | Yes | — | See the exact input definition and service scope. |
| attachment | Boolean | No | false | Boolean for GraphQL; REST uses attachment=true. Creator default false; completion default true. |

**Postman JSON**

```json
{
  "query": "query AuditCertificateDownloadUrl($envelopeId: ID!, $revisionId: ID!, $attachment: Boolean) {\n  auditCertificateDownloadUrl(\n    envelopeId: $envelopeId\n    revisionId: $revisionId\n    attachment: $attachment\n  ) {\n    url\n    filename\n    mimeType\n    expiresAt\n  }\n}",
  "operationName": "AuditCertificateDownloadUrl",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "revisionId": "{{revisionId}}",
    "attachment": false
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for invalid parameters, 404 NOT_FOUND for inaccessible artifacts or revision, 409 CONFLICT for non-retryable workflow conditions.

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
[server/src/modules/finalization/finalization.schema.ts:92](../../../src/modules/finalization/finalization.schema.ts#L92) · [server/src/modules/finalization/completion-link.test.ts](../../../src/modules/finalization/completion-link.test.ts) · [server/src/modules/finalization/finalization.resolvers.ts:35](../../../src/modules/finalization/finalization.resolvers.ts#L35) · [server/src/modules/finalization/finalization.service.test.ts](../../../src/modules/finalization/finalization.service.test.ts) · [server/src/modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) · [server/src/modules/finalization/pdf-job-policy.test.ts](../../../src/modules/finalization/pdf-job-policy.test.ts)

### query verifyDocumentIntegrity

Return type `IntegrityView!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| revisionId | ID! | Yes | — | See the exact input definition and service scope. |
| artifactType | FinalizationArtifactType! | Yes | — | See the exact input definition and service scope. |
| sha256 | String! | Yes | — | 64 hexadecimal characters. |

**Postman JSON**

```json
{
  "query": "query VerifyDocumentIntegrity($envelopeId: ID!, $revisionId: ID!, $artifactType: FinalizationArtifactType!, $sha256: String!) {\n  verifyDocumentIntegrity(\n    envelopeId: $envelopeId\n    revisionId: $revisionId\n    artifactType: $artifactType\n    sha256: $sha256\n  ) {\n    matches\n    algorithm\n    artifactType\n    revisionNumber\n  }\n}",
  "operationName": "VerifyDocumentIntegrity",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "revisionId": "{{revisionId}}",
    "artifactType": "SIGNED_PDF",
    "sha256": "{{sha256}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for invalid parameters, 404 NOT_FOUND for inaccessible artifacts or revision, 409 CONFLICT for non-retryable workflow conditions.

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
[server/src/modules/finalization/finalization.schema.ts:93](../../../src/modules/finalization/finalization.schema.ts#L93) · [server/src/modules/finalization/completion-link.test.ts](../../../src/modules/finalization/completion-link.test.ts) · [server/src/modules/finalization/finalization.resolvers.ts:45](../../../src/modules/finalization/finalization.resolvers.ts#L45) · [server/src/modules/finalization/finalization.service.test.ts](../../../src/modules/finalization/finalization.service.test.ts) · [server/src/modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) · [server/src/modules/finalization/pdf-job-policy.test.ts](../../../src/modules/finalization/pdf-job-policy.test.ts)

### query completionLinkInfo

Return type `CompletionLinkInfoView!`. Public or scoped token in input where declared.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| accessToken | String! | Yes | — | Completion token for completion APIs; separate from JWT. |

**Postman JSON**

```json
{
  "query": "query CompletionLinkInfo($accessToken: String!) {\n  completionLinkInfo(accessToken: $accessToken) {\n    title\n    revisionNumber\n    canDownloadAuditCertificate\n    signedDocumentAvailable\n    auditCertificateAvailable\n    finalizationStatus\n    requiredRecipientCount\n    completedRecipientCount\n    progressPercent\n    processingStage\n    processingMessage\n    attemptCount\n    startedAt\n    updatedAt\n  }\n}",
  "operationName": "CompletionLinkInfo",
  "variables": {
    "accessToken": "{{completionAccessToken}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for invalid parameters, 404 NOT_FOUND for inaccessible artifacts or revision, 409 CONFLICT for non-retryable workflow conditions.

[server/src/modules/finalization/finalization.schema.ts:94](../../../src/modules/finalization/finalization.schema.ts#L94) · [server/src/modules/finalization/completion-link.test.ts](../../../src/modules/finalization/completion-link.test.ts) · [server/src/modules/finalization/finalization.resolvers.ts:55](../../../src/modules/finalization/finalization.resolvers.ts#L55) · [server/src/modules/finalization/finalization.service.test.ts](../../../src/modules/finalization/finalization.service.test.ts) · [server/src/modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) · [server/src/modules/finalization/pdf-job-policy.test.ts](../../../src/modules/finalization/pdf-job-policy.test.ts)

### query completionArtifactDownloadUrl

Return type `ArtifactDownloadView!`. Public or scoped token in input where declared.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| accessToken | String! | Yes | — | Completion token for completion APIs; separate from JWT. |
| artifactType | FinalizationArtifactType! | Yes | — | See the exact input definition and service scope. |
| attachment | Boolean | No | true | Boolean for GraphQL; REST uses attachment=true. Creator default false; completion default true. |

**Postman JSON**

```json
{
  "query": "query CompletionArtifactDownloadUrl($accessToken: String!, $artifactType: FinalizationArtifactType!, $attachment: Boolean) {\n  completionArtifactDownloadUrl(\n    accessToken: $accessToken\n    artifactType: $artifactType\n    attachment: $attachment\n  ) {\n    url\n    filename\n    mimeType\n    expiresAt\n  }\n}",
  "operationName": "CompletionArtifactDownloadUrl",
  "variables": {
    "accessToken": "{{completionAccessToken}}",
    "artifactType": "SIGNED_PDF",
    "attachment": false
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for invalid parameters, 404 NOT_FOUND for inaccessible artifacts or revision, 409 CONFLICT for non-retryable workflow conditions.

[server/src/modules/finalization/finalization.schema.ts:95](../../../src/modules/finalization/finalization.schema.ts#L95) · [server/src/modules/finalization/completion-link.test.ts](../../../src/modules/finalization/completion-link.test.ts) · [server/src/modules/finalization/finalization.resolvers.ts:59](../../../src/modules/finalization/finalization.resolvers.ts#L59) · [server/src/modules/finalization/finalization.service.test.ts](../../../src/modules/finalization/finalization.service.test.ts) · [server/src/modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) · [server/src/modules/finalization/pdf-job-policy.test.ts](../../../src/modules/finalization/pdf-job-policy.test.ts)

### query envelopeActivity

Return type `EnvelopeActivityPage!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| first | Int | No | 20 | Page size; default 20. Envelopes and templates 1–100. |
| after | String | No | — | Opaque cursor; same filters and order when paging. |
| filter | EnvelopeActivityFilter | No | — | See the exact input definition and service scope. |

**Postman JSON**

```json
{
  "query": "query EnvelopeActivity($envelopeId: ID!, $first: Int, $filter: EnvelopeActivityFilter) {\n  envelopeActivity(envelopeId: $envelopeId, first: $first, filter: $filter) {\n    items {\n      id\n      envelopeId\n      eventType\n      actorType\n      actorName\n      createdAt\n      revisionId\n      revisionNumber\n      recipientId\n      recipientName\n      entityType\n      entityId\n      metadata\n      ipAddress\n      userAgent\n    }\n    pageInfo {\n      hasNextPage\n      endCursor\n    }\n  }\n}",
  "operationName": "EnvelopeActivity",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "first": 20,
    "filter": {
      "order": "NEWEST_FIRST"
    }
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for invalid filter/cursor and 404 NOT_FOUND for inaccessible envelope.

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
[server/src/modules/activity/activity.schema.ts:45](../../../src/modules/activity/activity.schema.ts#L45) · [server/src/modules/activity/activity.resolvers.ts:14](../../../src/modules/activity/activity.resolvers.ts#L14) · [server/src/modules/activity/activity.service.test.ts](../../../src/modules/activity/activity.service.test.ts) · [server/src/modules/activity/activity.service.ts](../../../src/modules/activity/activity.service.ts)

### mutation updateMyProfile

Return type `User!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| input | UpdateUserProfileInput! | Yes | — | See the exact input definition and service scope. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| firstName | String | No | — | Trimmed non-empty; max 50 for registration, 100 for update. |
| lastName | String | No | — | Nullable or omitted; trimmed non-empty if supplied; max 50 for registration, 100 for update. |
| avatarUrl | String | No | — | Nullable HTTPS URL, max 2048. |

**Postman JSON**

```json
{
  "query": "mutation UpdateMyProfile($input: UpdateUserProfileInput!) {\n  updateMyProfile(input: $input) {\n    id\n    email\n    firstName\n    lastName\n    avatarUrl\n    role\n    status\n    emailVerifiedAt\n    lastLoginAt\n    createdAt\n    updatedAt\n  }\n}",
  "operationName": "UpdateMyProfile",
  "variables": {
    "input": {
      "firstName": "Maya"
    }
  }
}
```
**Representative success**

```json
{
  "data": {
    "updateMyProfile": {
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
**Applicable error family** 400 BAD_USER_INPUT for validation and 401 UNAUTHENTICATED when protected.

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "updateMyProfile"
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
[server/src/modules/users/user.schema.ts:57](../../../src/modules/users/user.schema.ts#L57) · [server/src/modules/users/user.resolver.ts:36](../../../src/modules/users/user.resolver.ts#L36) · [server/src/modules/users/user.service.ts:83](../../../src/modules/users/user.service.ts#L83) · [server/src/modules/users/user.validation.ts](../../../src/modules/users/user.validation.ts)

### mutation register

Return type `AuthPayload!`. Public or scoped token in input where declared.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| input | RegisterInput! | Yes | — | See the exact input definition and service scope. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| email | String! | Yes | — | Valid trimmed email up to 254, normalized lowercase on write. |
| password | String! | Yes | — | Registration requires 8–128 Unicode code points and passes a strength check. Login accepts 1–128 Unicode code points. |
| firstName | String! | Yes | — | Trimmed non-empty; max 50 for registration, 100 for update. |
| lastName | String | No | — | Nullable or omitted; trimmed non-empty if supplied; max 50 for registration, 100 for update. |

**Postman JSON**

```json
{
  "query": "mutation Register($input: RegisterInput!) {\n  register(input: $input) {\n    accessToken\n    user {\n      id\n      email\n      firstName\n      lastName\n      avatarUrl\n      role\n      status\n      emailVerifiedAt\n      lastLoginAt\n      createdAt\n      updatedAt\n    }\n    emailDeliveryStatus\n  }\n}",
  "operationName": "Register",
  "variables": {
    "input": {
      "firstName": "{{creatorFirstName}}",
      "lastName": "{{creatorLastName}}",
      "email": "{{creatorEmail}}",
      "password": "{{creatorPassword}}"
    }
  }
}
```
**Representative success**

```json
{
  "data": {
    "register": {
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
      "emailDeliveryStatus": "ACCEPTED"
    }
  }
}
```
**Applicable error family** 400 validation; 401 invalid login/expired session; 403 inactive user; 409 existing email; 429 login limit; 503 mail/auth provider unavailable where applicable.

server/src/modules/auth/auth.schema.ts:51 (historical path: `../../src/modules/auth/auth.schema.ts`) · server/src/modules/auth/auth.resolver.ts:18 (historical path: `../../src/modules/auth/auth.resolver.ts`) · server/src/modules/auth/auth.service.rate-limit.test.ts (historical path: `../../src/modules/auth/auth.service.rate-limit.test.ts`) · server/src/modules/auth/auth.service.ts:129 (historical path: `../../src/modules/auth/auth.service.ts`) · server/src/modules/auth/auth.validation.test.ts (historical path: `../../src/modules/auth/auth.validation.test.ts`) · server/src/modules/auth/auth.validation.ts (historical path: `../../src/modules/auth/auth.validation.ts`)

### mutation login

Return type `AuthPayload!`. Public or scoped token in input where declared.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| input | LoginInput! | Yes | — | See the exact input definition and service scope. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| email | String! | Yes | — | Valid trimmed email up to 254, normalized lowercase on write. |
| password | String! | Yes | — | Registration requires 8–128 Unicode code points and passes a strength check. Login accepts 1–128 Unicode code points. |

**Postman JSON**

```json
{
  "query": "mutation Login($input: LoginInput!) {\n  login(input: $input) {\n    accessToken\n    user {\n      id\n      email\n      firstName\n      lastName\n      avatarUrl\n      role\n      status\n      emailVerifiedAt\n      lastLoginAt\n      createdAt\n      updatedAt\n    }\n    emailDeliveryStatus\n  }\n}",
  "operationName": "Login",
  "variables": {
    "input": {
      "email": "{{creatorEmail}}",
      "password": "{{creatorPassword}}"
    }
  }
}
```
**Representative success**

```json
{
  "data": {
    "login": {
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
**Applicable error family** 400 validation; 401 invalid login/expired session; 403 inactive user; 409 existing email; 429 login limit; 503 mail/auth provider unavailable where applicable.

server/src/modules/auth/auth.schema.ts:52 (historical path: `../../src/modules/auth/auth.schema.ts`) · server/src/modules/auth/auth.resolver.ts:22 (historical path: `../../src/modules/auth/auth.resolver.ts`) · server/src/modules/auth/auth.service.rate-limit.test.ts:41 (historical path: `../../src/modules/auth/auth.service.rate-limit.test.ts`) · server/src/modules/auth/auth.service.ts:189 (historical path: `../../src/modules/auth/auth.service.ts`) · server/src/modules/auth/auth.validation.test.ts (historical path: `../../src/modules/auth/auth.validation.test.ts`) · server/src/modules/auth/auth.validation.ts (historical path: `../../src/modules/auth/auth.validation.ts`)

### mutation refreshToken

Return type `AuthPayload!`. Refresh cookie required.

**Postman JSON**

```json
{
  "query": "mutation RefreshToken {\n  refreshToken {\n    accessToken\n    user {\n      id\n      email\n      firstName\n      lastName\n      avatarUrl\n      role\n      status\n      emailVerifiedAt\n      lastLoginAt\n      createdAt\n      updatedAt\n    }\n    emailDeliveryStatus\n  }\n}",
  "operationName": "RefreshToken",
  "variables": {}
}
```
**Representative success**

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
**Applicable error family** 400 validation; 401 invalid login/expired session; 403 inactive user; 409 existing email; 429 login limit; 503 mail/auth provider unavailable where applicable.

server/src/modules/auth/auth.schema.ts:53 (historical path: `../../src/modules/auth/auth.schema.ts`) · server/src/modules/auth/auth.resolver.ts:26 (historical path: `../../src/modules/auth/auth.resolver.ts`) · server/src/modules/auth/auth.service.rate-limit.test.ts (historical path: `../../src/modules/auth/auth.service.rate-limit.test.ts`) · server/src/modules/auth/auth.service.ts (historical path: `../../src/modules/auth/auth.service.ts`) · server/src/modules/auth/auth.validation.test.ts (historical path: `../../src/modules/auth/auth.validation.test.ts`) · server/src/modules/auth/auth.validation.ts (historical path: `../../src/modules/auth/auth.validation.ts`)

### mutation verifyEmail

Return type `Boolean!`. Public or scoped token in input where declared.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| token | String! | Yes | — | Verification/reset opaque string of 32–256 characters. |

**Postman JSON**

```json
{
  "query": "mutation VerifyEmail($token: String!) {\n  verifyEmail(token: $token)\n}",
  "operationName": "VerifyEmail",
  "variables": {
    "token": "{{verificationToken}}"
  }
}
```
**Representative success**

```json
{
  "data": {
    "verifyEmail": true
  }
}
```
**Applicable error family** 400 validation; 401 invalid login/expired session; 403 inactive user; 409 existing email; 429 login limit; 503 mail/auth provider unavailable where applicable.

server/src/modules/auth/auth.schema.ts:54 (historical path: `../../src/modules/auth/auth.schema.ts`) · server/src/modules/auth/auth.resolver.ts:29 (historical path: `../../src/modules/auth/auth.resolver.ts`) · server/src/modules/auth/auth.service.rate-limit.test.ts (historical path: `../../src/modules/auth/auth.service.rate-limit.test.ts`) · server/src/modules/auth/auth.service.ts:302 (historical path: `../../src/modules/auth/auth.service.ts`) · server/src/modules/auth/auth.validation.test.ts (historical path: `../../src/modules/auth/auth.validation.test.ts`) · server/src/modules/auth/auth.validation.ts (historical path: `../../src/modules/auth/auth.validation.ts`)

### mutation resendVerificationEmail

Return type `Boolean!`. Bearer access token for the active platform user and session; scoped to owner or self.

**Postman JSON**

```json
{
  "query": "mutation ResendVerificationEmail {\n  resendVerificationEmail\n}",
  "operationName": "ResendVerificationEmail",
  "variables": {}
}
```
**Representative success**

```json
{
  "data": {
    "resendVerificationEmail": true
  }
}
```
**Applicable error family** 400 validation; 401 invalid login/expired session; 403 inactive user; 409 existing email; 429 login limit; 503 mail/auth provider unavailable where applicable.

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "resendVerificationEmail"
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
server/src/modules/auth/auth.schema.ts:55 (historical path: `../../src/modules/auth/auth.schema.ts`) · server/src/modules/auth/auth.resolver.ts:34 (historical path: `../../src/modules/auth/auth.resolver.ts`) · server/src/modules/auth/auth.service.rate-limit.test.ts (historical path: `../../src/modules/auth/auth.service.rate-limit.test.ts`) · server/src/modules/auth/auth.service.ts:317 (historical path: `../../src/modules/auth/auth.service.ts`) · server/src/modules/auth/auth.validation.test.ts (historical path: `../../src/modules/auth/auth.validation.test.ts`) · server/src/modules/auth/auth.validation.ts (historical path: `../../src/modules/auth/auth.validation.ts`)

### mutation forgotPassword

Return type `String!`. Public or scoped token in input where declared.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| email | String! | Yes | — | Valid trimmed email up to 254, normalized lowercase on write. |

**Postman JSON**

```json
{
  "query": "mutation ForgotPassword($email: String!) {\n  forgotPassword(email: $email)\n}",
  "operationName": "ForgotPassword",
  "variables": {
    "email": "{{creatorEmail}}"
  }
}
```
**Representative success**

```json
{
  "data": {
    "forgotPassword": "If an account exists for that email, password reset instructions have been requested."
  }
}
```
**Applicable error family** 400 validation; 401 invalid login/expired session; 403 inactive user; 409 existing email; 429 login limit; 503 mail/auth provider unavailable where applicable.

server/src/modules/auth/auth.schema.ts:56 (historical path: `../../src/modules/auth/auth.schema.ts`) · server/src/modules/auth/auth.resolver.ts:39 (historical path: `../../src/modules/auth/auth.resolver.ts`) · server/src/modules/auth/auth.service.rate-limit.test.ts (historical path: `../../src/modules/auth/auth.service.rate-limit.test.ts`) · server/src/modules/auth/auth.service.ts:345 (historical path: `../../src/modules/auth/auth.service.ts`) · server/src/modules/auth/auth.validation.test.ts (historical path: `../../src/modules/auth/auth.validation.test.ts`) · server/src/modules/auth/auth.validation.ts (historical path: `../../src/modules/auth/auth.validation.ts`)

### mutation resetPassword

Return type `Boolean!`. Public or scoped token in input where declared.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| input | ResetPasswordInput! | Yes | — | See the exact input definition and service scope. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| token | String! | Yes | — | Verification/reset opaque string of 32–256 characters. |
| newPassword | String! | Yes | — | 8–128 Unicode code points and passes a strength check. |

**Postman JSON**

```json
{
  "query": "mutation ResetPassword($input: ResetPasswordInput!) {\n  resetPassword(input: $input)\n}",
  "operationName": "ResetPassword",
  "variables": {
    "input": {
      "token": "{{resetToken}}",
      "newPassword": "{{creatorPassword}}"
    }
  }
}
```
**Representative success**

```json
{
  "data": {
    "resetPassword": true
  }
}
```
**Applicable error family** 400 validation; 401 invalid login/expired session; 403 inactive user; 409 existing email; 429 login limit; 503 mail/auth provider unavailable where applicable.

server/src/modules/auth/auth.schema.ts:57 (historical path: `../../src/modules/auth/auth.schema.ts`) · server/src/modules/auth/auth.resolver.ts:43 (historical path: `../../src/modules/auth/auth.resolver.ts`) · server/src/modules/auth/auth.service.rate-limit.test.ts (historical path: `../../src/modules/auth/auth.service.rate-limit.test.ts`) · server/src/modules/auth/auth.service.ts:366 (historical path: `../../src/modules/auth/auth.service.ts`) · server/src/modules/auth/auth.validation.test.ts (historical path: `../../src/modules/auth/auth.validation.test.ts`) · server/src/modules/auth/auth.validation.ts (historical path: `../../src/modules/auth/auth.validation.ts`)

### mutation logout

Return type `Boolean!`. Bearer access token for the active platform user and session; scoped to owner or self.

**Postman JSON**

```json
{
  "query": "mutation Logout {\n  logout\n}",
  "operationName": "Logout",
  "variables": {}
}
```
**Representative success**

```json
{
  "data": {
    "logout": true
  }
}
```
**Applicable error family** 400 validation; 401 invalid login/expired session; 403 inactive user; 409 existing email; 429 login limit; 503 mail/auth provider unavailable where applicable.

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
server/src/modules/auth/auth.schema.ts:58 (historical path: `../../src/modules/auth/auth.schema.ts`) · server/src/modules/auth/auth.resolver.ts:48 (historical path: `../../src/modules/auth/auth.resolver.ts`) · server/src/modules/auth/auth.service.rate-limit.test.ts (historical path: `../../src/modules/auth/auth.service.rate-limit.test.ts`) · server/src/modules/auth/auth.service.ts:267 (historical path: `../../src/modules/auth/auth.service.ts`) · server/src/modules/auth/auth.validation.test.ts (historical path: `../../src/modules/auth/auth.validation.test.ts`) · server/src/modules/auth/auth.validation.ts (historical path: `../../src/modules/auth/auth.validation.ts`)

### mutation logoutAll

Return type `Boolean!`. Bearer access token for the active platform user and session; scoped to owner or self.

**Postman JSON**

```json
{
  "query": "mutation LogoutAll {\n  logoutAll\n}",
  "operationName": "LogoutAll",
  "variables": {}
}
```
**Representative success**

```json
{
  "data": {
    "logoutAll": true
  }
}
```
**Applicable error family** 400 validation; 401 invalid login/expired session; 403 inactive user; 409 existing email; 429 login limit; 503 mail/auth provider unavailable where applicable.

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "logoutAll"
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
server/src/modules/auth/auth.schema.ts:59 (historical path: `../../src/modules/auth/auth.schema.ts`) · server/src/modules/auth/auth.resolver.ts:53 (historical path: `../../src/modules/auth/auth.resolver.ts`) · server/src/modules/auth/auth.service.rate-limit.test.ts (historical path: `../../src/modules/auth/auth.service.rate-limit.test.ts`) · server/src/modules/auth/auth.service.ts:272 (historical path: `../../src/modules/auth/auth.service.ts`) · server/src/modules/auth/auth.validation.test.ts (historical path: `../../src/modules/auth/auth.validation.test.ts`) · server/src/modules/auth/auth.validation.ts (historical path: `../../src/modules/auth/auth.validation.ts`)

### mutation revokeSession

Return type `Boolean!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| sessionId | ID! | Yes | — | See the exact input definition and service scope. |

**Postman JSON**

```json
{
  "query": "mutation RevokeSession($sessionId: ID!) {\n  revokeSession(sessionId: $sessionId)\n}",
  "operationName": "RevokeSession",
  "variables": {
    "sessionId": "{{sessionId}}"
  }
}
```
**Representative success**

```json
{
  "data": {
    "revokeSession": true
  }
}
```
**Applicable error family** 400 validation; 401 invalid login/expired session; 403 inactive user; 409 existing email; 429 login limit; 503 mail/auth provider unavailable where applicable.

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "revokeSession"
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
server/src/modules/auth/auth.schema.ts:60 (historical path: `../../src/modules/auth/auth.schema.ts`) · server/src/modules/auth/auth.resolver.ts:58 (historical path: `../../src/modules/auth/auth.resolver.ts`) · server/src/modules/auth/auth.service.rate-limit.test.ts (historical path: `../../src/modules/auth/auth.service.rate-limit.test.ts`) · server/src/modules/auth/auth.service.ts:268 (historical path: `../../src/modules/auth/auth.service.ts`) · server/src/modules/auth/auth.validation.test.ts (historical path: `../../src/modules/auth/auth.validation.test.ts`) · server/src/modules/auth/auth.validation.ts (historical path: `../../src/modules/auth/auth.validation.ts`)

### mutation changePassword

Return type `Boolean!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| input | ChangePasswordInput! | Yes | — | See the exact input definition and service scope. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| currentPassword | String! | Yes | — | Nonempty, max 128. |
| newPassword | String! | Yes | — | 8–128 Unicode code points and passes a strength check. |

**Postman JSON**

```json
{
  "query": "mutation ChangePassword($input: ChangePasswordInput!) {\n  changePassword(input: $input)\n}",
  "operationName": "ChangePassword",
  "variables": {
    "input": {
      "currentPassword": "{{creatorPassword}}",
      "newPassword": "{{creatorPassword}}"
    }
  }
}
```
**Representative success**

```json
{
  "data": {
    "changePassword": true
  }
}
```
**Applicable error family** 400 validation; 401 invalid login/expired session; 403 inactive user; 409 existing email; 429 login limit; 503 mail/auth provider unavailable where applicable.

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "changePassword"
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
server/src/modules/auth/auth.schema.ts:61 (historical path: `../../src/modules/auth/auth.schema.ts`) · server/src/modules/auth/auth.resolver.ts:64 (historical path: `../../src/modules/auth/auth.resolver.ts`) · server/src/modules/auth/auth.service.rate-limit.test.ts (historical path: `../../src/modules/auth/auth.service.rate-limit.test.ts`) · server/src/modules/auth/auth.service.ts:383 (historical path: `../../src/modules/auth/auth.service.ts`) · server/src/modules/auth/auth.validation.test.ts (historical path: `../../src/modules/auth/auth.validation.test.ts`) · server/src/modules/auth/auth.validation.ts (historical path: `../../src/modules/auth/auth.validation.ts`)

### mutation unlinkIdentity

Return type `Boolean!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| provider | String! | Yes | — | GOOGLE, GITHUB, MICROSOFT or COGNITO for unlink; OAuth routes exist for Google and GitHub. |

**Postman JSON**

```json
{
  "query": "mutation UnlinkIdentity($provider: String!) {\n  unlinkIdentity(provider: $provider)\n}",
  "operationName": "UnlinkIdentity",
  "variables": {
    "provider": "GOOGLE"
  }
}
```
**Representative success**

```json
{
  "data": {
    "unlinkIdentity": true
  }
}
```
**Applicable error family** 400 validation; 401 invalid login/expired session; 403 inactive user; 409 existing email; 429 login limit; 503 mail/auth provider unavailable where applicable.

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "path": [
        "unlinkIdentity"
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
server/src/modules/auth/auth.schema.ts:62 (historical path: `../../src/modules/auth/auth.schema.ts`) · server/src/modules/auth/auth.resolver.ts:70 (historical path: `../../src/modules/auth/auth.resolver.ts`) · server/src/modules/auth/auth.service.rate-limit.test.ts (historical path: `../../src/modules/auth/auth.service.rate-limit.test.ts`) · server/src/modules/auth/auth.service.ts:397 (historical path: `../../src/modules/auth/auth.service.ts`) · server/src/modules/auth/auth.validation.test.ts (historical path: `../../src/modules/auth/auth.validation.test.ts`) · server/src/modules/auth/auth.validation.ts (historical path: `../../src/modules/auth/auth.validation.ts`)

### mutation requestFileUpload

Return type `FileUploadRequest!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| input | RequestFileUploadInput! | Yes | — | See the exact input definition and service scope. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| filename | String! | Yes | — | Trimmed 1–255 characters; no slash, backslash or control characters. |
| mimeType | String! | Yes | — | Exactly application/pdf for SOURCE_PDF. |
| sizeBytes | Int! | Yes | — | Positive integer; creator maximum 50 MiB at schema layer and 25 MiB by default at service layer; signing PNG maximum 5 MiB. |
| purpose | FilePurpose! | Yes | — | SOURCE_PDF for creator uploads. |

**Postman JSON**

```json
{
  "query": "mutation RequestFileUpload($input: RequestFileUploadInput!) {\n  requestFileUpload(input: $input) {\n    asset {\n      id\n      ownerId\n      originalFilename\n      mimeType\n      sizeBytes\n      checksum\n      pageCount\n      purpose\n      status\n      verifiedAt\n      uploadExpiresAt\n      createdAt\n    }\n    uploadUrl\n    method\n    requiredHeaders {\n      name\n      value\n    }\n    expiresAt\n  }\n}",
  "operationName": "RequestFileUpload",
  "variables": {
    "input": {
      "filename": "{{pdfName}}",
      "mimeType": "application/pdf",
      "sizeBytes": {{pdfSizeBytes}},
      "purpose": "SOURCE_PDF"
    }
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for metadata, 404 NOT_FOUND for ownership/lookup, 409 CONFLICT for invalid upload lifecycle, 413 PAYLOAD_TOO_LARGE at configured limit, 503 SERVICE_UNAVAILABLE for storage.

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
[server/src/modules/files/file.schema.ts:59](../../../src/modules/files/file.schema.ts#L59) · [server/src/modules/files/file.cleanup.service.ts](../../../src/modules/files/file.cleanup.service.ts) · [server/src/modules/files/file.resolvers.ts:24](../../../src/modules/files/file.resolvers.ts#L24) · [server/src/modules/files/file.service.test.ts](../../../src/modules/files/file.service.test.ts) · [server/src/modules/files/file.service.ts](../../../src/modules/files/file.service.ts) · [server/src/modules/files/file.validation.test.ts](../../../src/modules/files/file.validation.test.ts) · [server/src/modules/files/file.validation.ts](../../../src/modules/files/file.validation.ts)

### mutation confirmFileUpload

Return type `FileAsset!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| assetId | ID! | Yes | — | UUID for the authorized asset and required purpose. |

**Postman JSON**

```json
{
  "query": "mutation ConfirmFileUpload($assetId: ID!) {\n  confirmFileUpload(assetId: $assetId) {\n    id\n    ownerId\n    originalFilename\n    mimeType\n    sizeBytes\n    checksum\n    pageCount\n    purpose\n    status\n    verifiedAt\n    uploadExpiresAt\n    createdAt\n  }\n}",
  "operationName": "ConfirmFileUpload",
  "variables": {
    "assetId": "{{assetId}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for metadata, 404 NOT_FOUND for ownership/lookup, 409 CONFLICT for invalid upload lifecycle, 413 PAYLOAD_TOO_LARGE at configured limit, 503 SERVICE_UNAVAILABLE for storage.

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
[server/src/modules/files/file.schema.ts:60](../../../src/modules/files/file.schema.ts#L60) · [server/src/modules/files/file.cleanup.service.ts](../../../src/modules/files/file.cleanup.service.ts) · [server/src/modules/files/file.resolvers.ts:36](../../../src/modules/files/file.resolvers.ts#L36) · [server/src/modules/files/file.service.test.ts](../../../src/modules/files/file.service.test.ts) · [server/src/modules/files/file.service.ts](../../../src/modules/files/file.service.ts) · [server/src/modules/files/file.validation.test.ts](../../../src/modules/files/file.validation.test.ts) · [server/src/modules/files/file.validation.ts](../../../src/modules/files/file.validation.ts)

### mutation requestFileDownload

Return type `FileDownloadRequest!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| assetId | ID! | Yes | — | UUID for the authorized asset and required purpose. |

**Postman JSON**

```json
{
  "query": "mutation RequestFileDownload($assetId: ID!) {\n  requestFileDownload(assetId: $assetId) {\n    downloadUrl\n    expiresAt\n  }\n}",
  "operationName": "RequestFileDownload",
  "variables": {
    "assetId": "{{assetId}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for metadata, 404 NOT_FOUND for ownership/lookup, 409 CONFLICT for invalid upload lifecycle, 413 PAYLOAD_TOO_LARGE at configured limit, 503 SERVICE_UNAVAILABLE for storage.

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
[server/src/modules/files/file.schema.ts:61](../../../src/modules/files/file.schema.ts#L61) · [server/src/modules/files/file.cleanup.service.ts](../../../src/modules/files/file.cleanup.service.ts) · [server/src/modules/files/file.resolvers.ts:48](../../../src/modules/files/file.resolvers.ts#L48) · [server/src/modules/files/file.service.test.ts](../../../src/modules/files/file.service.test.ts) · [server/src/modules/files/file.service.ts](../../../src/modules/files/file.service.ts) · [server/src/modules/files/file.validation.test.ts](../../../src/modules/files/file.validation.test.ts) · [server/src/modules/files/file.validation.ts](../../../src/modules/files/file.validation.ts)

### mutation cancelFileUpload

Return type `Boolean!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| assetId | ID! | Yes | — | UUID for the authorized asset and required purpose. |

**Postman JSON**

```json
{
  "query": "mutation CancelFileUpload($assetId: ID!) {\n  cancelFileUpload(assetId: $assetId)\n}",
  "operationName": "CancelFileUpload",
  "variables": {
    "assetId": "{{assetId}}"
  }
}
```
**Representative success**

```json
{
  "data": {
    "cancelFileUpload": true
  }
}
```
**Applicable error family** 400 BAD_USER_INPUT for metadata, 404 NOT_FOUND for ownership/lookup, 409 CONFLICT for invalid upload lifecycle, 413 PAYLOAD_TOO_LARGE at configured limit, 503 SERVICE_UNAVAILABLE for storage.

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
[server/src/modules/files/file.schema.ts:62](../../../src/modules/files/file.schema.ts#L62) · [server/src/modules/files/file.cleanup.service.ts](../../../src/modules/files/file.cleanup.service.ts) · [server/src/modules/files/file.resolvers.ts:60](../../../src/modules/files/file.resolvers.ts#L60) · [server/src/modules/files/file.service.test.ts](../../../src/modules/files/file.service.test.ts) · [server/src/modules/files/file.service.ts](../../../src/modules/files/file.service.ts) · [server/src/modules/files/file.validation.test.ts](../../../src/modules/files/file.validation.test.ts) · [server/src/modules/files/file.validation.ts](../../../src/modules/files/file.validation.ts)

### mutation createEnvelope

Return type `Envelope!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| input | CreateEnvelopeInput! | Yes | — | See the exact input definition and service scope. |
| idempotencyKey | String! | Yes | — | 8–255 visible, non-space ASCII characters. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| title | String! | Yes | — | Trimmed 1–255. |
| subject | String! | Yes | — | Trimmed 1–255. |
| message | String | No | — | Trimmed nullable string, max 10,000. |
| signingMode | EnvelopeSigningMode | No | — | SEQUENTIAL or PARALLEL; default SEQUENTIAL for creation. Structural update requires current configuration version. |

**Postman JSON**

```json
{
  "query": "mutation CreateEnvelope($input: CreateEnvelopeInput!, $idempotencyKey: String!) {\n  createEnvelope(input: $input, idempotencyKey: $idempotencyKey) {\n    id\n    creatorId\n    title\n    subject\n    message\n    status\n    signingMode\n    configurationVersion\n    structuralVersion\n    issuedConfigurationVersion\n    currentRevisionId\n    workingConfigurationDiffersFromIssuedRevision\n    expiresAt\n    sentAt\n    completedAt\n    voidedAt\n    createdAt\n    updatedAt\n  }\n}",
  "operationName": "CreateEnvelope",
  "variables": {
    "input": {
      "title": "Internship Agreement",
      "subject": "Please sign the internship agreement",
      "message": "Maya and Eli, please review and sign the attached agreement.",
      "signingMode": "SEQUENTIAL"
    },
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for UUID/input/cursor, 404 NOT_FOUND for ownership and lookup, 409 CONFLICT for stale version, idempotency or lifecycle on mutations.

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
[server/src/modules/envelopes/envelope.schema.ts:88](../../../src/modules/envelopes/envelope.schema.ts#L88) · [server/src/modules/envelopes/envelope.repository.test.ts](../../../src/modules/envelopes/envelope.repository.test.ts) · [server/src/modules/envelopes/envelope.resolvers.ts:40](../../../src/modules/envelopes/envelope.resolvers.ts#L40) · [server/src/modules/envelopes/envelope.service.test.ts:90](../../../src/modules/envelopes/envelope.service.test.ts#L90) · [server/src/modules/envelopes/envelope.service.ts:58](../../../src/modules/envelopes/envelope.service.ts#L58) · [server/src/modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts) · [server/src/modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts)

### mutation updateEnvelope

Return type `Envelope!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| id | ID! | Yes | — | See the exact input definition and service scope. |
| input | UpdateEnvelopeInput! | Yes | — | See the exact input definition and service scope. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| title | String | No | — | Trimmed 1–255. |
| subject | String | No | — | Trimmed 1–255. |
| message | String | No | — | Trimmed nullable string, max 10,000. |
| signingMode | EnvelopeSigningMode | No | — | SEQUENTIAL or PARALLEL; default SEQUENTIAL for creation. Structural update requires current configuration version. |
| expiresAt | String | No | — | ISO datetime with offset or null; requires matching expectedConfigurationVersion on envelope update. |
| expectedConfigurationVersion | Int | No | — | Positive integer matching the latest configuration version. |

**Postman JSON**

```json
{
  "query": "mutation UpdateEnvelope($id: ID!, $input: UpdateEnvelopeInput!) {\n  updateEnvelope(id: $id, input: $input) {\n    id\n    creatorId\n    title\n    subject\n    message\n    status\n    signingMode\n    configurationVersion\n    structuralVersion\n    issuedConfigurationVersion\n    currentRevisionId\n    workingConfigurationDiffersFromIssuedRevision\n    expiresAt\n    sentAt\n    completedAt\n    voidedAt\n    createdAt\n    updatedAt\n  }\n}",
  "operationName": "UpdateEnvelope",
  "variables": {
    "id": "{{envelopeId}}",
    "input": {
      "expectedConfigurationVersion": {{configurationVersion}},
      "expiresAt": "{{expirationAt}}",
      "message": "Maya and Eli, please review and sign the attached agreement."
    }
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for UUID/input/cursor, 404 NOT_FOUND for ownership and lookup, 409 CONFLICT for stale version, idempotency or lifecycle on mutations.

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
[server/src/modules/envelopes/envelope.schema.ts:92](../../../src/modules/envelopes/envelope.schema.ts#L92) · [server/src/modules/envelopes/envelope.repository.test.ts](../../../src/modules/envelopes/envelope.repository.test.ts) · [server/src/modules/envelopes/envelope.resolvers.ts:53](../../../src/modules/envelopes/envelope.resolvers.ts#L53) · [server/src/modules/envelopes/envelope.service.test.ts](../../../src/modules/envelopes/envelope.service.test.ts) · [server/src/modules/envelopes/envelope.service.ts:145](../../../src/modules/envelopes/envelope.service.ts#L145) · [server/src/modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts) · [server/src/modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts)

### mutation deleteEnvelope

Return type `Boolean!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| id | ID! | Yes | — | See the exact input definition and service scope. |

**Postman JSON**

```json
{
  "query": "mutation DeleteEnvelope($id: ID!) {\n  deleteEnvelope(id: $id)\n}",
  "operationName": "DeleteEnvelope",
  "variables": {
    "id": "{{envelopeId}}"
  }
}
```
**Representative success**

```json
{
  "data": {
    "deleteEnvelope": true
  }
}
```
**Applicable error family** 400 BAD_USER_INPUT for UUID/input/cursor, 404 NOT_FOUND for ownership and lookup, 409 CONFLICT for stale version, idempotency or lifecycle on mutations.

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
[server/src/modules/envelopes/envelope.schema.ts:93](../../../src/modules/envelopes/envelope.schema.ts#L93) · [server/src/modules/envelopes/envelope.repository.test.ts](../../../src/modules/envelopes/envelope.repository.test.ts) · [server/src/modules/envelopes/envelope.resolvers.ts:66](../../../src/modules/envelopes/envelope.resolvers.ts#L66) · [server/src/modules/envelopes/envelope.service.test.ts](../../../src/modules/envelopes/envelope.service.test.ts) · [server/src/modules/envelopes/envelope.service.ts:227](../../../src/modules/envelopes/envelope.service.ts#L227) · [server/src/modules/envelopes/envelope.validation.test.ts](../../../src/modules/envelopes/envelope.validation.test.ts) · [server/src/modules/envelopes/envelope.validation.ts](../../../src/modules/envelopes/envelope.validation.ts)

### mutation addDocument

Return type `DocumentMutationResult!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| input | AddDocumentInput! | Yes | — | See the exact input definition and service scope. |
| idempotencyKey | String! | Yes | — | 8–255 visible, non-space ASCII characters. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| assetId | ID! | Yes | — | UUID for the authorized asset and required purpose. |
| name | String! | Yes | — | Trimmed nonempty; max 255 for documents/templates and 200 for recipients. |

**Postman JSON**

```json
{
  "query": "mutation AddDocument($envelopeId: ID!, $input: AddDocumentInput!, $idempotencyKey: String!) {\n  addDocument(\n    envelopeId: $envelopeId\n    input: $input\n    idempotencyKey: $idempotencyKey\n  ) {\n    document {\n      id\n      envelopeId\n      sourceAssetId\n      name\n      pageCount\n      sourceAsset {\n        id\n        originalFilename\n        mimeType\n        sizeBytes\n        checksum\n        verifiedAt\n      }\n      fields {\n        id\n        envelopeId\n        documentId\n        recipientId\n        type\n        label\n        placeholder\n        pageNumber\n        x\n        y\n        width\n        height\n        required\n        readOnly\n        valueSource\n        configuration\n        radioGroupId\n        createdAt\n        updatedAt\n      }\n      createdAt\n      updatedAt\n    }\n    configurationVersion\n  }\n}",
  "operationName": "AddDocument",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "input": {
      "assetId": "{{assetId}}",
      "name": "{{pdfName}}"
    },
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for UUID/configuration, 404 NOT_FOUND for inaccessible envelope/source, 409 CONFLICT for existing document, lifecycle, fields requiring clear confirmation or stale version.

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
[server/src/modules/documents/document.schema.ts:52](../../../src/modules/documents/document.schema.ts#L52) · [server/src/modules/documents/document.resolvers.ts:24](../../../src/modules/documents/document.resolvers.ts#L24) · [server/src/modules/documents/document.service.test.ts](../../../src/modules/documents/document.service.test.ts) · [server/src/modules/documents/document.service.ts:53](../../../src/modules/documents/document.service.ts#L53) · [server/src/modules/documents/document.validation.test.ts](../../../src/modules/documents/document.validation.test.ts) · [server/src/modules/documents/document.validation.ts](../../../src/modules/documents/document.validation.ts)

### mutation updateDocument

Return type `DocumentMutationResult!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| input | UpdateDocumentInput! | Yes | — | See the exact input definition and service scope. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| name | String! | Yes | — | Trimmed nonempty; max 255 for documents/templates and 200 for recipients. |

**Postman JSON**

```json
{
  "query": "mutation UpdateDocument($envelopeId: ID!, $input: UpdateDocumentInput!) {\n  updateDocument(envelopeId: $envelopeId, input: $input) {\n    document {\n      id\n      envelopeId\n      sourceAssetId\n      name\n      pageCount\n      sourceAsset {\n        id\n        originalFilename\n        mimeType\n        sizeBytes\n        checksum\n        verifiedAt\n      }\n      fields {\n        id\n        envelopeId\n        documentId\n        recipientId\n        type\n        label\n        placeholder\n        pageNumber\n        x\n        y\n        width\n        height\n        required\n        readOnly\n        valueSource\n        configuration\n        radioGroupId\n        createdAt\n        updatedAt\n      }\n      createdAt\n      updatedAt\n    }\n    configurationVersion\n  }\n}",
  "operationName": "UpdateDocument",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "input": {
      "name": "Internship Agreement – reviewed.pdf"
    }
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for UUID/configuration, 404 NOT_FOUND for inaccessible envelope/source, 409 CONFLICT for existing document, lifecycle, fields requiring clear confirmation or stale version.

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
[server/src/modules/documents/document.schema.ts:57](../../../src/modules/documents/document.schema.ts#L57) · [server/src/modules/documents/document.resolvers.ts:41](../../../src/modules/documents/document.resolvers.ts#L41) · [server/src/modules/documents/document.service.test.ts](../../../src/modules/documents/document.service.test.ts) · [server/src/modules/documents/document.service.ts:200](../../../src/modules/documents/document.service.ts#L200) · [server/src/modules/documents/document.validation.test.ts](../../../src/modules/documents/document.validation.test.ts) · [server/src/modules/documents/document.validation.ts](../../../src/modules/documents/document.validation.ts)

### mutation replaceDocument

Return type `DocumentMutationResult!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| input | ReplaceDocumentInput! | Yes | — | See the exact input definition and service scope. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| assetId | ID! | Yes | — | UUID for the authorized asset and required purpose. |
| expectedConfigurationVersion | Int! | Yes | — | Positive integer matching the latest configuration version. |
| clearExistingFields | Boolean | No | false | Explicit true acknowledges removal of existing field configuration. |

**Postman JSON**

```json
{
  "query": "mutation ReplaceDocument($envelopeId: ID!, $input: ReplaceDocumentInput!) {\n  replaceDocument(envelopeId: $envelopeId, input: $input) {\n    document {\n      id\n      envelopeId\n      sourceAssetId\n      name\n      pageCount\n      sourceAsset {\n        id\n        originalFilename\n        mimeType\n        sizeBytes\n        checksum\n        verifiedAt\n      }\n      fields {\n        id\n        envelopeId\n        documentId\n        recipientId\n        type\n        label\n        placeholder\n        pageNumber\n        x\n        y\n        width\n        height\n        required\n        readOnly\n        valueSource\n        configuration\n        radioGroupId\n        createdAt\n        updatedAt\n      }\n      createdAt\n      updatedAt\n    }\n    configurationVersion\n  }\n}",
  "operationName": "ReplaceDocument",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "input": {
      "assetId": "{{replacementAssetId}}",
      "expectedConfigurationVersion": {{configurationVersion}},
      "clearExistingFields": false
    }
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for UUID/configuration, 404 NOT_FOUND for inaccessible envelope/source, 409 CONFLICT for existing document, lifecycle, fields requiring clear confirmation or stale version.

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
[server/src/modules/documents/document.schema.ts:58](../../../src/modules/documents/document.schema.ts#L58) · [server/src/modules/documents/document.resolvers.ts:57](../../../src/modules/documents/document.resolvers.ts#L57) · [server/src/modules/documents/document.service.test.ts](../../../src/modules/documents/document.service.test.ts) · [server/src/modules/documents/document.service.ts:258](../../../src/modules/documents/document.service.ts#L258) · [server/src/modules/documents/document.validation.test.ts](../../../src/modules/documents/document.validation.test.ts) · [server/src/modules/documents/document.validation.ts](../../../src/modules/documents/document.validation.ts)

### mutation removeDocument

Return type `DocumentMutationResult!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| input | RemoveDocumentInput | No | — | See the exact input definition and service scope. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| clearExistingFields | Boolean | No | false | Explicit true acknowledges removal of existing field configuration. |

**Postman JSON**

```json
{
  "query": "mutation RemoveDocument($envelopeId: ID!, $input: RemoveDocumentInput) {\n  removeDocument(envelopeId: $envelopeId, input: $input) {\n    document {\n      id\n      envelopeId\n      sourceAssetId\n      name\n      pageCount\n      sourceAsset {\n        id\n        originalFilename\n        mimeType\n        sizeBytes\n        checksum\n        verifiedAt\n      }\n      fields {\n        id\n        envelopeId\n        documentId\n        recipientId\n        type\n        label\n        placeholder\n        pageNumber\n        x\n        y\n        width\n        height\n        required\n        readOnly\n        valueSource\n        configuration\n        radioGroupId\n        createdAt\n        updatedAt\n      }\n      createdAt\n      updatedAt\n    }\n    configurationVersion\n  }\n}",
  "operationName": "RemoveDocument",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "input": {
      "clearExistingFields": false
    }
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for UUID/configuration, 404 NOT_FOUND for inaccessible envelope/source, 409 CONFLICT for existing document, lifecycle, fields requiring clear confirmation or stale version.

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
[server/src/modules/documents/document.schema.ts:59](../../../src/modules/documents/document.schema.ts#L59) · [server/src/modules/documents/document.resolvers.ts:73](../../../src/modules/documents/document.resolvers.ts#L73) · [server/src/modules/documents/document.service.test.ts:55](../../../src/modules/documents/document.service.test.ts#L55) · [server/src/modules/documents/document.service.ts:372](../../../src/modules/documents/document.service.ts#L372) · [server/src/modules/documents/document.validation.test.ts](../../../src/modules/documents/document.validation.test.ts) · [server/src/modules/documents/document.validation.ts](../../../src/modules/documents/document.validation.ts)

### mutation addRecipient

Return type `RecipientMutationResult!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| input | AddRecipientInput! | Yes | — | See the exact input definition and service scope. |
| idempotencyKey | String! | Yes | — | 8–255 visible, non-space ASCII characters. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| name | String! | Yes | — | Trimmed nonempty; max 255 for documents/templates and 200 for recipients. |
| email | String! | Yes | — | Valid trimmed email up to 254, normalized lowercase on write. |
| role | RecipientRole! | Yes | — | SIGNER, APPROVER or CC. |
| phone | String | No | — | Trimmed nullable phone up to 32. |
| company | String | No | — | Trimmed nullable company up to 255. |
| jobTitle | String | No | — | Trimmed nullable job title up to 255. |

**Postman JSON**

```json
{
  "query": "mutation AddRecipient($envelopeId: ID!, $input: AddRecipientInput!, $idempotencyKey: String!) {\n  addRecipient(\n    envelopeId: $envelopeId\n    input: $input\n    idempotencyKey: $idempotencyKey\n  ) {\n    recipient {\n      id\n      envelopeId\n      name\n      email\n      phone\n      company\n      jobTitle\n      role\n      signingOrder\n      status\n      viewedAt\n      signedAt\n      declinedAt\n      createdAt\n      updatedAt\n    }\n    configurationVersion\n  }\n}",
  "operationName": "AddRecipient",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "input": {
      "name": "Maya Chen",
      "email": "{{recipientEmail1}}",
      "role": "SIGNER"
    },
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for UUID/contact/order, 404 NOT_FOUND for inaccessible or missing recipient, 409 CONFLICT for stale version, lifecycle or field-clearing conflict.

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
[server/src/modules/recipients/recipient.schema.ts:82](../../../src/modules/recipients/recipient.schema.ts#L82) · [server/src/modules/recipients/recipient.resolvers.ts:37](../../../src/modules/recipients/recipient.resolvers.ts#L37) · [server/src/modules/recipients/recipient.service.ts:60](../../../src/modules/recipients/recipient.service.ts#L60) · [server/src/modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts) · [server/src/modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts)

### mutation updateRecipient

Return type `RecipientMutationResult!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| recipientId | ID! | Yes | — | UUID of an active recipient of the envelope. |
| input | UpdateRecipientInput! | Yes | — | See the exact input definition and service scope. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| name | String | No | — | Trimmed nonempty; max 255 for documents/templates and 200 for recipients. |
| email | String | No | — | Valid trimmed email up to 254, normalized lowercase on write. |
| phone | String | No | — | Trimmed nullable phone up to 32. |
| company | String | No | — | Trimmed nullable company up to 255. |
| jobTitle | String | No | — | Trimmed nullable job title up to 255. |
| role | RecipientRole | No | — | SIGNER, APPROVER or CC. |
| expectedConfigurationVersion | Int | No | — | Positive integer matching the latest configuration version. |
| clearAssignedFields | Boolean | No | false | Explicit true acknowledges clearing a recipient’s assigned fields. |

**Postman JSON**

```json
{
  "query": "mutation UpdateRecipient($envelopeId: ID!, $recipientId: ID!, $input: UpdateRecipientInput!) {\n  updateRecipient(\n    envelopeId: $envelopeId\n    recipientId: $recipientId\n    input: $input\n  ) {\n    recipient {\n      id\n      envelopeId\n      name\n      email\n      phone\n      company\n      jobTitle\n      role\n      signingOrder\n      status\n      viewedAt\n      signedAt\n      declinedAt\n      createdAt\n      updatedAt\n    }\n    configurationVersion\n  }\n}",
  "operationName": "UpdateRecipient",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "recipientId": "{{recipientId1}}",
    "input": {
      "jobTitle": "HR Manager"
    }
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for UUID/contact/order, 404 NOT_FOUND for inaccessible or missing recipient, 409 CONFLICT for stale version, lifecycle or field-clearing conflict.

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
[server/src/modules/recipients/recipient.schema.ts:87](../../../src/modules/recipients/recipient.schema.ts#L87) · [server/src/modules/recipients/recipient.resolvers.ts:54](../../../src/modules/recipients/recipient.resolvers.ts#L54) · [server/src/modules/recipients/recipient.service.ts:196](../../../src/modules/recipients/recipient.service.ts#L196) · [server/src/modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts) · [server/src/modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts)

### mutation removeRecipient

Return type `RecipientMutationResult!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| recipientId | ID! | Yes | — | UUID of an active recipient of the envelope. |
| input | RemoveRecipientInput | No | — | See the exact input definition and service scope. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| clearAssignedFields | Boolean | No | false | Explicit true acknowledges clearing a recipient’s assigned fields. |

**Postman JSON**

```json
{
  "query": "mutation RemoveRecipient($envelopeId: ID!, $recipientId: ID!, $input: RemoveRecipientInput) {\n  removeRecipient(\n    envelopeId: $envelopeId\n    recipientId: $recipientId\n    input: $input\n  ) {\n    recipient {\n      id\n      envelopeId\n      name\n      email\n      phone\n      company\n      jobTitle\n      role\n      signingOrder\n      status\n      viewedAt\n      signedAt\n      declinedAt\n      createdAt\n      updatedAt\n    }\n    configurationVersion\n  }\n}",
  "operationName": "RemoveRecipient",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "recipientId": "{{recipientId1}}",
    "input": {
      "clearAssignedFields": false
    }
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for UUID/contact/order, 404 NOT_FOUND for inaccessible or missing recipient, 409 CONFLICT for stale version, lifecycle or field-clearing conflict.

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
[server/src/modules/recipients/recipient.schema.ts:92](../../../src/modules/recipients/recipient.schema.ts#L92) · [server/src/modules/recipients/recipient.resolvers.ts:71](../../../src/modules/recipients/recipient.resolvers.ts#L71) · [server/src/modules/recipients/recipient.service.ts:338](../../../src/modules/recipients/recipient.service.ts#L338) · [server/src/modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts) · [server/src/modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts)

### mutation updateSigningOrder

Return type `SigningOrderResult!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| input | UpdateSigningOrderInput! | Yes | — | See the exact input definition and service scope. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| signingMode | EnvelopeSigningMode! | Yes | — | SEQUENTIAL or PARALLEL; default SEQUENTIAL for creation. Structural update requires current configuration version. |
| recipientIds | [ID!] | No | — | Unique UUID list, max 100; required for SEQUENTIAL and complete if supplied. |
| expectedConfigurationVersion | Int! | Yes | — | Positive integer matching the latest configuration version. |

**Postman JSON**

```json
{
  "query": "mutation UpdateSigningOrder($envelopeId: ID!, $input: UpdateSigningOrderInput!) {\n  updateSigningOrder(envelopeId: $envelopeId, input: $input) {\n    signingMode\n    configurationVersion\n    recipients {\n      id\n      envelopeId\n      name\n      email\n      phone\n      company\n      jobTitle\n      role\n      signingOrder\n      status\n      viewedAt\n      signedAt\n      declinedAt\n      createdAt\n      updatedAt\n    }\n  }\n}",
  "operationName": "UpdateSigningOrder",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "input": {
      "signingMode": "SEQUENTIAL",
      "recipientIds": [
        "{{recipientId1}}",
        "{{recipientId2}}"
      ],
      "expectedConfigurationVersion": {{configurationVersion}}
    }
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for UUID/contact/order, 404 NOT_FOUND for inaccessible or missing recipient, 409 CONFLICT for stale version, lifecycle or field-clearing conflict.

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
[server/src/modules/recipients/recipient.schema.ts:97](../../../src/modules/recipients/recipient.schema.ts#L97) · [server/src/modules/recipients/recipient.resolvers.ts:88](../../../src/modules/recipients/recipient.resolvers.ts#L88) · [server/src/modules/recipients/recipient.service.ts:432](../../../src/modules/recipients/recipient.service.ts#L432) · [server/src/modules/recipients/recipient.validation.test.ts](../../../src/modules/recipients/recipient.validation.test.ts) · [server/src/modules/recipients/recipient.validation.ts](../../../src/modules/recipients/recipient.validation.ts)

### mutation addField

Return type `FieldMutationResult!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| input | DocumentFieldInput! | Yes | — | See the exact input definition and service scope. |
| idempotencyKey | String! | Yes | — | 8–255 visible, non-space ASCII characters. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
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

**Postman JSON**

```json
{
  "query": "mutation AddField($envelopeId: ID!, $input: DocumentFieldInput!, $idempotencyKey: String!) {\n  addField(\n    envelopeId: $envelopeId\n    input: $input\n    idempotencyKey: $idempotencyKey\n  ) {\n    fields {\n      id\n      envelopeId\n      documentId\n      recipientId\n      type\n      label\n      placeholder\n      pageNumber\n      x\n      y\n      width\n      height\n      required\n      readOnly\n      valueSource\n      configuration\n      radioGroupId\n      createdAt\n      updatedAt\n    }\n    structuralVersion\n  }\n}",
  "operationName": "AddField",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "input": {
      "recipientId": "{{recipientId1}}",
      "type": "SIGNATURE",
      "label": "HR signature",
      "pageNumber": 1,
      "x": 0.1,
      "y": 0.55,
      "width": 0.3,
      "height": 0.08,
      "required": true
    },
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for geometry/page/recipient, 404 NOT_FOUND for missing resources, 409 CONFLICT for stale batch or document/lifecycle conflicts.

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
[server/src/modules/fields/field.schema.ts:98](../../../src/modules/fields/field.schema.ts#L98) · [server/src/modules/fields/field.resolvers.ts:41](../../../src/modules/fields/field.resolvers.ts#L41) · [server/src/modules/fields/field.service.test.ts](../../../src/modules/fields/field.service.test.ts) · [server/src/modules/fields/field.service.ts:88](../../../src/modules/fields/field.service.ts#L88) · [server/src/modules/fields/field.validation.test.ts](../../../src/modules/fields/field.validation.test.ts) · [server/src/modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts)

### mutation updateField

Return type `FieldMutationResult!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| fieldId | ID! | Yes | — | UUID scoped to the active document or authorized recipient as applicable. |
| input | UpdateDocumentFieldInput! | Yes | — | See the exact input definition and service scope. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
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

**Postman JSON**

```json
{
  "query": "mutation UpdateField($envelopeId: ID!, $fieldId: ID!, $input: UpdateDocumentFieldInput!) {\n  updateField(envelopeId: $envelopeId, fieldId: $fieldId, input: $input) {\n    fields {\n      id\n      envelopeId\n      documentId\n      recipientId\n      type\n      label\n      placeholder\n      pageNumber\n      x\n      y\n      width\n      height\n      required\n      readOnly\n      valueSource\n      configuration\n      radioGroupId\n      createdAt\n      updatedAt\n    }\n    structuralVersion\n  }\n}",
  "operationName": "UpdateField",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "fieldId": "{{fieldId1}}",
    "input": {
      "y": 0.57
    }
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for geometry/page/recipient, 404 NOT_FOUND for missing resources, 409 CONFLICT for stale batch or document/lifecycle conflicts.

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
[server/src/modules/fields/field.schema.ts:99](../../../src/modules/fields/field.schema.ts#L99) · [server/src/modules/fields/field.resolvers.ts:56](../../../src/modules/fields/field.resolvers.ts#L56) · [server/src/modules/fields/field.service.test.ts:216](../../../src/modules/fields/field.service.test.ts#L216) · [server/src/modules/fields/field.service.ts:146](../../../src/modules/fields/field.service.ts#L146) · [server/src/modules/fields/field.validation.test.ts](../../../src/modules/fields/field.validation.test.ts) · [server/src/modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts)

### mutation removeField

Return type `FieldMutationResult!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| fieldId | ID! | Yes | — | UUID scoped to the active document or authorized recipient as applicable. |

**Postman JSON**

```json
{
  "query": "mutation RemoveField($envelopeId: ID!, $fieldId: ID!) {\n  removeField(envelopeId: $envelopeId, fieldId: $fieldId) {\n    fields {\n      id\n      envelopeId\n      documentId\n      recipientId\n      type\n      label\n      placeholder\n      pageNumber\n      x\n      y\n      width\n      height\n      required\n      readOnly\n      valueSource\n      configuration\n      radioGroupId\n      createdAt\n      updatedAt\n    }\n    structuralVersion\n  }\n}",
  "operationName": "RemoveField",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "fieldId": "{{fieldId1}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for geometry/page/recipient, 404 NOT_FOUND for missing resources, 409 CONFLICT for stale batch or document/lifecycle conflicts.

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
[server/src/modules/fields/field.schema.ts:100](../../../src/modules/fields/field.schema.ts#L100) · [server/src/modules/fields/field.resolvers.ts:71](../../../src/modules/fields/field.resolvers.ts#L71) · [server/src/modules/fields/field.service.test.ts](../../../src/modules/fields/field.service.test.ts) · [server/src/modules/fields/field.service.ts:198](../../../src/modules/fields/field.service.ts#L198) · [server/src/modules/fields/field.validation.test.ts](../../../src/modules/fields/field.validation.test.ts) · [server/src/modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts)

### mutation saveFields

Return type `FieldMutationResult!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| input | SaveDocumentFieldsInput! | Yes | — | See the exact input definition and service scope. |
| idempotencyKey | String! | Yes | — | 8–255 visible, non-space ASCII characters. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| expectedStructuralVersion | Int! | Yes | — | Positive integer matching the latest structural version. |
| operations | [JSON!]! | Yes | — | Atomic discriminated CREATE/UPDATE/DELETE array; default max 100. |

**Postman JSON**

```json
{
  "query": "mutation SaveFields($envelopeId: ID!, $input: SaveDocumentFieldsInput!, $idempotencyKey: String!) {\n  saveFields(\n    envelopeId: $envelopeId\n    input: $input\n    idempotencyKey: $idempotencyKey\n  ) {\n    fields {\n      id\n      envelopeId\n      documentId\n      recipientId\n      type\n      label\n      placeholder\n      pageNumber\n      x\n      y\n      width\n      height\n      required\n      readOnly\n      valueSource\n      configuration\n      radioGroupId\n      createdAt\n      updatedAt\n    }\n    structuralVersion\n  }\n}",
  "operationName": "SaveFields",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "input": {
      "expectedStructuralVersion": {{structuralVersion}},
      "operations": [
        {
          "operation": "UPDATE",
          "field": {
            "recipientId": "{{recipientId1}}",
            "type": "SIGNATURE",
            "label": "HR signature",
            "pageNumber": 1,
            "x": 0.1,
            "y": 0.57,
            "width": 0.3,
            "height": 0.08,
            "required": true,
            "id": "{{fieldId1}}"
          }
        },
        {
          "operation": "UPDATE",
          "field": {
            "recipientId": "{{recipientId2}}",
            "type": "SIGNATURE",
            "label": "Intern signature",
            "pageNumber": 1,
            "x": 0.1,
            "y": 0.74,
            "width": 0.3,
            "height": 0.08,
            "required": true,
            "id": "{{fieldId2}}"
          }
        },
        {
          "operation": "CREATE",
          "field": {
            "recipientId": "{{recipientId2}}",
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
            "recipientId": "{{recipientId2}}",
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
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for geometry/page/recipient, 404 NOT_FOUND for missing resources, 409 CONFLICT for stale batch or document/lifecycle conflicts.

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
[server/src/modules/fields/field.schema.ts:101](../../../src/modules/fields/field.schema.ts#L101) · [server/src/modules/fields/field.resolvers.ts:85](../../../src/modules/fields/field.resolvers.ts#L85) · [server/src/modules/fields/field.service.test.ts:79](../../../src/modules/fields/field.service.test.ts#L79) · [server/src/modules/fields/field.service.ts:244](../../../src/modules/fields/field.service.ts#L244) · [server/src/modules/fields/field.validation.test.ts](../../../src/modules/fields/field.validation.test.ts) · [server/src/modules/fields/field.validation.ts](../../../src/modules/fields/field.validation.ts)

### mutation validateEnvelope

Return type `EnvelopeValidationResult!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |

**Postman JSON**

```json
{
  "query": "mutation ValidateEnvelope($envelopeId: ID!) {\n  validateEnvelope(envelopeId: $envelopeId) {\n    valid\n    configurationVersion\n    structuralVersion\n    errors {\n      code\n      message\n      recipientId\n      fieldId\n    }\n    warnings {\n      code\n      message\n      recipientId\n      fieldId\n    }\n  }\n}",
  "operationName": "ValidateEnvelope",
  "variables": {
    "envelopeId": "{{envelopeId}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for UUID/body/cursor, 404 NOT_FOUND for inaccessible revision/recipient, 409 CONFLICT for state/version/key conflicts, 422 BAD_USER_INPUT for incomplete send/reissue.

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
[server/src/modules/revisions/revision.schema.ts:179](../../../src/modules/revisions/revision.schema.ts#L179) · [server/src/modules/revisions/revision.resolvers.ts:51](../../../src/modules/revisions/revision.resolvers.ts#L51) · [server/src/modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [server/src/modules/revisions/revision.service.ts:259](../../../src/modules/revisions/revision.service.ts#L259) · [server/src/modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts) · [server/src/modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts)

### mutation sendEnvelope

Return type `EnvelopeIssuanceResult!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| input | SendEnvelopeInput! | Yes | — | See the exact input definition and service scope. |
| idempotencyKey | String! | Yes | — | 8–255 visible, non-space ASCII characters. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| expectedConfigurationVersion | Int! | Yes | — | Positive integer matching the latest configuration version. |

**Postman JSON**

```json
{
  "query": "mutation SendEnvelope($envelopeId: ID!, $input: SendEnvelopeInput!, $idempotencyKey: String!) {\n  sendEnvelope(\n    envelopeId: $envelopeId\n    input: $input\n    idempotencyKey: $idempotencyKey\n  ) {\n    success\n    envelopeId\n    revisionId\n    revisionNumber\n    status\n    configurationVersion\n    invitationStatus\n    eligibleRecipientCount\n    issuedAt\n  }\n}",
  "operationName": "SendEnvelope",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "input": {
      "expectedConfigurationVersion": {{configurationVersion}}
    },
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for UUID/body/cursor, 404 NOT_FOUND for inaccessible revision/recipient, 409 CONFLICT for state/version/key conflicts, 422 BAD_USER_INPUT for incomplete send/reissue.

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
[server/src/modules/revisions/revision.schema.ts:180](../../../src/modules/revisions/revision.schema.ts#L180) · [server/src/modules/revisions/revision.resolvers.ts:59](../../../src/modules/revisions/revision.resolvers.ts#L59) · [server/src/modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [server/src/modules/revisions/revision.service.ts:277](../../../src/modules/revisions/revision.service.ts#L277) · [server/src/modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts) · [server/src/modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts)

### mutation reissueEnvelope

Return type `EnvelopeIssuanceResult!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| input | ReissueEnvelopeInput! | Yes | — | See the exact input definition and service scope. |
| idempotencyKey | String! | Yes | — | 8–255 visible, non-space ASCII characters. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| expectedConfigurationVersion | Int! | Yes | — | Positive integer matching the latest configuration version. |
| expectedCurrentRevisionId | ID! | Yes | — | UUID matching the current issued revision. |
| reason | String! | Yes | — | Trimmed 1–500 characters when supplied. |
| confirmReissue | Boolean! | Yes | — | Literal true. |

**Postman JSON**

```json
{
  "query": "mutation ReissueEnvelope($envelopeId: ID!, $input: ReissueEnvelopeInput!, $idempotencyKey: String!) {\n  reissueEnvelope(\n    envelopeId: $envelopeId\n    input: $input\n    idempotencyKey: $idempotencyKey\n  ) {\n    success\n    envelopeId\n    revisionId\n    revisionNumber\n    status\n    configurationVersion\n    invitationStatus\n    eligibleRecipientCount\n    issuedAt\n  }\n}",
  "operationName": "ReissueEnvelope",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "input": {
      "expectedConfigurationVersion": {{configurationVersion}},
      "expectedCurrentRevisionId": "{{revisionId}}",
      "reason": "Corrected agreement terms",
      "confirmReissue": true
    },
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for UUID/body/cursor, 404 NOT_FOUND for inaccessible revision/recipient, 409 CONFLICT for state/version/key conflicts, 422 BAD_USER_INPUT for incomplete send/reissue.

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
[server/src/modules/revisions/revision.schema.ts:181](../../../src/modules/revisions/revision.schema.ts#L181) · [server/src/modules/revisions/revision.resolvers.ts:72](../../../src/modules/revisions/revision.resolvers.ts#L72) · [server/src/modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [server/src/modules/revisions/revision.service.ts:405](../../../src/modules/revisions/revision.service.ts#L405) · [server/src/modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts) · [server/src/modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts)

### mutation resendInvitation

Return type `EnvelopeIssuanceResult!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| recipientId | ID! | Yes | — | UUID of an active recipient of the envelope. |
| idempotencyKey | String! | Yes | — | 8–255 visible, non-space ASCII characters. |

**Postman JSON**

```json
{
  "query": "mutation ResendInvitation($envelopeId: ID!, $recipientId: ID!, $idempotencyKey: String!) {\n  resendInvitation(\n    envelopeId: $envelopeId\n    recipientId: $recipientId\n    idempotencyKey: $idempotencyKey\n  ) {\n    success\n    envelopeId\n    revisionId\n    revisionNumber\n    status\n    configurationVersion\n    invitationStatus\n    eligibleRecipientCount\n    issuedAt\n  }\n}",
  "operationName": "ResendInvitation",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "recipientId": "{{recipientId1}}",
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for UUID/body/cursor, 404 NOT_FOUND for inaccessible revision/recipient, 409 CONFLICT for state/version/key conflicts, 422 BAD_USER_INPUT for incomplete send/reissue.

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
[server/src/modules/revisions/revision.schema.ts:182](../../../src/modules/revisions/revision.schema.ts#L182) · [server/src/modules/revisions/revision.resolvers.ts:85](../../../src/modules/revisions/revision.resolvers.ts#L85) · [server/src/modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [server/src/modules/revisions/revision.service.ts:567](../../../src/modules/revisions/revision.service.ts#L567) · [server/src/modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts) · [server/src/modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts)

### mutation voidEnvelope

Return type `EnvelopeIssuanceResult!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| input | VoidEnvelopeInput! | Yes | — | See the exact input definition and service scope. |
| idempotencyKey | String! | Yes | — | 8–255 visible, non-space ASCII characters. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| expectedCurrentRevisionId | ID! | Yes | — | UUID matching the current issued revision. |
| reason | String! | Yes | — | Trimmed 1–500 characters when supplied. |

**Postman JSON**

```json
{
  "query": "mutation VoidEnvelope($envelopeId: ID!, $input: VoidEnvelopeInput!, $idempotencyKey: String!) {\n  voidEnvelope(\n    envelopeId: $envelopeId\n    input: $input\n    idempotencyKey: $idempotencyKey\n  ) {\n    success\n    envelopeId\n    revisionId\n    revisionNumber\n    status\n    configurationVersion\n    invitationStatus\n    eligibleRecipientCount\n    issuedAt\n  }\n}",
  "operationName": "VoidEnvelope",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "input": {
      "expectedCurrentRevisionId": "{{revisionId}}",
      "reason": "Test agreement withdrawn"
    },
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for UUID/body/cursor, 404 NOT_FOUND for inaccessible revision/recipient, 409 CONFLICT for state/version/key conflicts, 422 BAD_USER_INPUT for incomplete send/reissue.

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
[server/src/modules/revisions/revision.schema.ts:183](../../../src/modules/revisions/revision.schema.ts#L183) · [server/src/modules/revisions/revision.resolvers.ts:99](../../../src/modules/revisions/revision.resolvers.ts#L99) · [server/src/modules/revisions/revision.service.test.ts](../../../src/modules/revisions/revision.service.test.ts) · [server/src/modules/revisions/revision.service.ts:685](../../../src/modules/revisions/revision.service.ts#L685) · [server/src/modules/revisions/revision.validation.test.ts](../../../src/modules/revisions/revision.validation.test.ts) · [server/src/modules/revisions/revision.validation.ts](../../../src/modules/revisions/revision.validation.ts)

### mutation createTemplate

Return type `Template!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| input | CreateTemplateInput! | Yes | — | See the exact input definition and service scope. |
| idempotencyKey | String! | Yes | — | 8–255 visible, non-space ASCII characters. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| name | String! | Yes | — | Trimmed nonempty; max 255 for documents/templates and 200 for recipients. |
| description | String | No | — | Trimmed nullable string, max 10,000. |
| subject | String! | Yes | — | Trimmed 1–255. |
| message | String | No | — | Trimmed nullable string, max 10,000. |
| signingMode | EnvelopeSigningMode | No | "SEQUENTIAL" | SEQUENTIAL or PARALLEL; default SEQUENTIAL for creation. Structural update requires current configuration version. |

**Postman JSON**

```json
{
  "query": "mutation CreateTemplate($input: CreateTemplateInput!, $idempotencyKey: String!) {\n  createTemplate(input: $input, idempotencyKey: $idempotencyKey) {\n    id\n    name\n    description\n    subject\n    message\n    signingMode\n    status\n    configurationVersion\n    structuralVersion\n    createdAt\n    updatedAt\n  }\n}",
  "operationName": "CreateTemplate",
  "variables": {
    "input": {
      "name": "Internship template",
      "subject": "Please sign the internship agreement"
    },
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for schema and cursor, 404 NOT_FOUND for inaccessible template, 409 CONFLICT for state/version or idempotency.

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
[server/src/modules/templates/template.schema.ts:100](../../../src/modules/templates/template.schema.ts#L100) · [server/src/modules/templates/template.resolvers.ts:28](../../../src/modules/templates/template.resolvers.ts#L28) · [server/src/modules/templates/template.service.ts:221](../../../src/modules/templates/template.service.ts#L221) · [server/src/modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts) · [server/src/modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts)

### mutation updateTemplate

Return type `Template!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| id | ID! | Yes | — | See the exact input definition and service scope. |
| input | UpdateTemplateInput! | Yes | — | See the exact input definition and service scope. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| name | String | No | — | Trimmed nonempty; max 255 for documents/templates and 200 for recipients. |
| description | String | No | — | Trimmed nullable string, max 10,000. |
| subject | String | No | — | Trimmed 1–255. |
| message | String | No | — | Trimmed nullable string, max 10,000. |
| signingMode | EnvelopeSigningMode | No | — | SEQUENTIAL or PARALLEL; default SEQUENTIAL for creation. Structural update requires current configuration version. |
| status | TemplateStatus | No | — | Declared lifecycle enum. |
| expectedConfigurationVersion | Int | No | — | Positive integer matching the latest configuration version. |

**Postman JSON**

```json
{
  "query": "mutation UpdateTemplate($id: ID!, $input: UpdateTemplateInput!) {\n  updateTemplate(id: $id, input: $input) {\n    id\n    name\n    description\n    subject\n    message\n    signingMode\n    status\n    configurationVersion\n    structuralVersion\n    createdAt\n    updatedAt\n  }\n}",
  "operationName": "UpdateTemplate",
  "variables": {
    "id": "{{templateId}}",
    "input": {
      "description": "Internship program"
    }
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for schema and cursor, 404 NOT_FOUND for inaccessible template, 409 CONFLICT for state/version or idempotency.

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
[server/src/modules/templates/template.schema.ts:101](../../../src/modules/templates/template.schema.ts#L101) · [server/src/modules/templates/template.resolvers.ts:37](../../../src/modules/templates/template.resolvers.ts#L37) · [server/src/modules/templates/template.service.ts:264](../../../src/modules/templates/template.service.ts#L264) · [server/src/modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts) · [server/src/modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts)

### mutation deleteTemplate

Return type `Boolean!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| id | ID! | Yes | — | See the exact input definition and service scope. |

**Postman JSON**

```json
{
  "query": "mutation DeleteTemplate($id: ID!) {\n  deleteTemplate(id: $id)\n}",
  "operationName": "DeleteTemplate",
  "variables": {
    "id": "{{templateId}}"
  }
}
```
**Representative success**

```json
{
  "data": {
    "deleteTemplate": true
  }
}
```
**Applicable error family** 400 BAD_USER_INPUT for schema and cursor, 404 NOT_FOUND for inaccessible template, 409 CONFLICT for state/version or idempotency.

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
[server/src/modules/templates/template.schema.ts:102](../../../src/modules/templates/template.schema.ts#L102) · [server/src/modules/templates/template.resolvers.ts:46](../../../src/modules/templates/template.resolvers.ts#L46) · [server/src/modules/templates/template.service.ts:314](../../../src/modules/templates/template.service.ts#L314) · [server/src/modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts) · [server/src/modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts)

### mutation duplicateTemplate

Return type `Template!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| id | ID! | Yes | — | See the exact input definition and service scope. |
| input | DuplicateTemplateInput | No | — | See the exact input definition and service scope. |
| idempotencyKey | String! | Yes | — | 8–255 visible, non-space ASCII characters. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| name | String | No | — | Trimmed nonempty; max 255 for documents/templates and 200 for recipients. |

**Postman JSON**

```json
{
  "query": "mutation DuplicateTemplate($id: ID!, $input: DuplicateTemplateInput, $idempotencyKey: String!) {\n  duplicateTemplate(id: $id, input: $input, idempotencyKey: $idempotencyKey) {\n    id\n    name\n    description\n    subject\n    message\n    signingMode\n    status\n    configurationVersion\n    structuralVersion\n    createdAt\n    updatedAt\n  }\n}",
  "operationName": "DuplicateTemplate",
  "variables": {
    "id": "{{templateId}}",
    "input": {
      "name": "Internship template copy"
    },
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for schema and cursor, 404 NOT_FOUND for inaccessible template, 409 CONFLICT for state/version or idempotency.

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
[server/src/modules/templates/template.schema.ts:103](../../../src/modules/templates/template.schema.ts#L103) · [server/src/modules/templates/template.resolvers.ts:55](../../../src/modules/templates/template.resolvers.ts#L55) · [server/src/modules/templates/template.service.ts:415](../../../src/modules/templates/template.service.ts#L415) · [server/src/modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts) · [server/src/modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts)

### mutation validateTemplate

Return type `TemplateValidationResult!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| id | ID! | Yes | — | See the exact input definition and service scope. |

**Postman JSON**

```json
{
  "query": "mutation ValidateTemplate($id: ID!) {\n  validateTemplate(id: $id) {\n    valid\n    configurationVersion\n    structuralVersion\n    errors {\n      code\n      message\n      recipientId\n      fieldId\n    }\n    warnings {\n      code\n      message\n      recipientId\n      fieldId\n    }\n  }\n}",
  "operationName": "ValidateTemplate",
  "variables": {
    "id": "{{templateId}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for schema and cursor, 404 NOT_FOUND for inaccessible template, 409 CONFLICT for state/version or idempotency.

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
[server/src/modules/templates/template.schema.ts:104](../../../src/modules/templates/template.schema.ts#L104) · [server/src/modules/templates/template.resolvers.ts:65](../../../src/modules/templates/template.resolvers.ts#L65) · [server/src/modules/templates/template.service.ts:333](../../../src/modules/templates/template.service.ts#L333) · [server/src/modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts) · [server/src/modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts)

### mutation createEnvelopeFromTemplate

Return type `EnvelopeFromTemplateResult!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| templateId | ID! | Yes | — | See the exact input definition and service scope. |
| input | CreateEnvelopeFromTemplateInput! | Yes | — | See the exact input definition and service scope. |
| idempotencyKey | String! | Yes | — | 8–255 visible, non-space ASCII characters. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| expectedConfigurationVersion | Int! | Yes | — | Positive integer matching the latest configuration version. |
| title | String! | Yes | — | Trimmed 1–255. |
| subject | String | No | — | Trimmed 1–255. |
| message | String | No | — | Trimmed nullable string, max 10,000. |
| recipientAssignments | [TemplateRecipientAssignmentInput!] | No | [] | See the exact input definition and service scope. |

**Postman JSON**

```json
{
  "query": "mutation CreateEnvelopeFromTemplate($templateId: ID!, $input: CreateEnvelopeFromTemplateInput!, $idempotencyKey: String!) {\n  createEnvelopeFromTemplate(\n    templateId: $templateId\n    input: $input\n    idempotencyKey: $idempotencyKey\n  ) {\n    envelopeId\n    configurationVersion\n  }\n}",
  "operationName": "CreateEnvelopeFromTemplate",
  "variables": {
    "templateId": "{{templateId}}",
    "input": {
      "expectedConfigurationVersion": {{configurationVersion}},
      "title": "Internship Agreement"
    },
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for schema and cursor, 404 NOT_FOUND for inaccessible template, 409 CONFLICT for state/version or idempotency.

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
[server/src/modules/templates/template.schema.ts:105](../../../src/modules/templates/template.schema.ts#L105) · [server/src/modules/templates/template.resolvers.ts:69](../../../src/modules/templates/template.resolvers.ts#L69) · [server/src/modules/templates/template.service.ts:524](../../../src/modules/templates/template.service.ts#L524) · [server/src/modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts) · [server/src/modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts)

### mutation saveEnvelopeAsTemplate

Return type `Template!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| input | SaveEnvelopeAsTemplateInput! | Yes | — | See the exact input definition and service scope. |
| idempotencyKey | String! | Yes | — | 8–255 visible, non-space ASCII characters. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| name | String! | Yes | — | Trimmed nonempty; max 255 for documents/templates and 200 for recipients. |
| description | String | No | — | Trimmed nullable string, max 10,000. |

**Postman JSON**

```json
{
  "query": "mutation SaveEnvelopeAsTemplate($input: SaveEnvelopeAsTemplateInput!, $idempotencyKey: String!) {\n  saveEnvelopeAsTemplate(input: $input, idempotencyKey: $idempotencyKey) {\n    id\n    name\n    description\n    subject\n    message\n    signingMode\n    status\n    configurationVersion\n    structuralVersion\n    createdAt\n    updatedAt\n  }\n}",
  "operationName": "SaveEnvelopeAsTemplate",
  "variables": {
    "input": {
      "envelopeId": "{{envelopeId}}",
      "name": "Internship template"
    },
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for schema and cursor, 404 NOT_FOUND for inaccessible template, 409 CONFLICT for state/version or idempotency.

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
[server/src/modules/templates/template.schema.ts:106](../../../src/modules/templates/template.schema.ts#L106) · [server/src/modules/templates/template.resolvers.ts:78](../../../src/modules/templates/template.resolvers.ts#L78) · [server/src/modules/templates/template.service.ts:665](../../../src/modules/templates/template.service.ts#L665) · [server/src/modules/templates/template.validation.test.ts](../../../src/modules/templates/template.validation.test.ts) · [server/src/modules/templates/template.validation.ts](../../../src/modules/templates/template.validation.ts)

### mutation exchangeSigningInvitation

Return type `SigningExchangeResult!`. Public or scoped token in input where declared.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| input | ExchangeSigningInvitationInput! | Yes | — | See the exact input definition and service scope. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| invitationToken | String! | Yes | — | Trimmed opaque string of 32–256 characters. |

**Postman JSON**

```json
{
  "query": "mutation ExchangeSigningInvitation($input: ExchangeSigningInvitationInput!) {\n  exchangeSigningInvitation(input: $input) {\n    signingCredential\n    credentialExpiresAt\n    revisionId\n    revisionRecipientId\n  }\n}",
  "operationName": "ExchangeSigningInvitation",
  "variables": {
    "input": {
      "invitationToken": "{{invitationToken}}"
    }
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for malformed inputs, 401 UNAUTHENTICATED for invalid credentials, 403 FORBIDDEN for missing consent or disallowed recipient action, 409 CONFLICT for immutable/closed state, 410 CONFLICT where expiry is detected.

[server/src/modules/signing/signing.schema.ts:219](../../../src/modules/signing/signing.schema.ts#L219) · [server/src/modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [server/src/modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [server/src/modules/signing/signing-field-values.test.ts](../../../src/modules/signing/signing-field-values.test.ts) · [server/src/modules/signing/signing.resolvers.ts:26](../../../src/modules/signing/signing.resolvers.ts#L26) · [server/src/modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [server/src/modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [server/src/modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts) · [server/src/modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts)

### mutation acceptElectronicConsent

Return type `ConsentAcceptanceView!`. Restricted signing credential, current revision/recipient, role and consent checks where applicable.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| input | AcceptElectronicConsentInput! | Yes | — | See the exact input definition and service scope. |
| idempotencyKey | String | No | — | 8–255 visible, non-space ASCII characters. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| signingCredential | String! | Yes | — | 43–64 base64url characters; restricted to recipient and revision. |
| confirmElectronicConsent | Boolean! | Yes | — | Literal true. |

**Postman JSON**

```json
{
  "query": "mutation AcceptElectronicConsent($input: AcceptElectronicConsentInput!) {\n  acceptElectronicConsent(input: $input) {\n    accepted\n    policyVersion\n    acceptedAt\n    idempotentReplay\n  }\n}",
  "operationName": "AcceptElectronicConsent",
  "variables": {
    "input": {
      "signingCredential": "{{signingCredential}}",
      "confirmElectronicConsent": true
    }
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for malformed inputs, 401 UNAUTHENTICATED for invalid credentials, 403 FORBIDDEN for missing consent or disallowed recipient action, 409 CONFLICT for immutable/closed state, 410 CONFLICT where expiry is detected.

[server/src/modules/signing/signing.schema.ts:220](../../../src/modules/signing/signing.schema.ts#L220) · [server/src/modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [server/src/modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [server/src/modules/signing/signing-field-values.test.ts](../../../src/modules/signing/signing-field-values.test.ts) · [server/src/modules/signing/signing.resolvers.ts:29](../../../src/modules/signing/signing.resolvers.ts#L29) · [server/src/modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [server/src/modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [server/src/modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts) · [server/src/modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts)

### mutation requestSigningAssetUpload

Return type `SigningAssetUploadResult!`. Restricted signing credential, current revision/recipient, role and consent checks where applicable.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| input | RequestSigningAssetUploadInput! | Yes | — | See the exact input definition and service scope. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| signingCredential | String! | Yes | — | 43–64 base64url characters; restricted to recipient and revision. |
| fieldId | ID! | Yes | — | UUID scoped to the active document or authorized recipient as applicable. |
| sizeBytes | Int! | Yes | — | Positive integer; creator maximum 50 MiB at schema layer and 25 MiB by default at service layer; signing PNG maximum 5 MiB. |

**Postman JSON**

```json
{
  "query": "mutation RequestSigningAssetUpload($input: RequestSigningAssetUploadInput!) {\n  requestSigningAssetUpload(input: $input) {\n    assetId\n    uploadUrl\n    method\n    requiredHeaders {\n      name\n      value\n    }\n    expiresAt\n    maxSizeBytes\n  }\n}",
  "operationName": "RequestSigningAssetUpload",
  "variables": {
    "input": {
      "signingCredential": "{{signingCredential}}",
      "fieldId": "{{fieldId1}}",
      "sizeBytes": {{pngSizeBytes}}
    }
  }
}
```
**Representative success**

```json
{
  "data": {
    "requestSigningAssetUpload": {
      "assetId": "ca15f911-d016-47da-8a30-000000000016",
      "uploadUrl": "https://storage.example.test/presigned-put-placeholder",
      "method": "PUT",
      "requiredHeaders": [
        {
          "name": "Content-Type",
          "value": "image/png"
        }
      ],
      "expiresAt": "2026-12-08T08:00:00.000Z",
      "maxSizeBytes": 5242880
    }
  }
}
```
**Applicable error family** 400 BAD_USER_INPUT for malformed inputs, 401 UNAUTHENTICATED for invalid credentials, 403 FORBIDDEN for missing consent or disallowed recipient action, 409 CONFLICT for immutable/closed state, 410 CONFLICT where expiry is detected.

[server/src/modules/signing/signing.schema.ts:221](../../../src/modules/signing/signing.schema.ts#L221) · [server/src/modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [server/src/modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [server/src/modules/signing/signing-field-values.test.ts](../../../src/modules/signing/signing-field-values.test.ts) · [server/src/modules/signing/signing.resolvers.ts:32](../../../src/modules/signing/signing.resolvers.ts#L32) · [server/src/modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [server/src/modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [server/src/modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts) · [server/src/modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts)

### mutation confirmSigningAssetUpload

Return type `VerifiedSigningAssetView!`. Restricted signing credential, current revision/recipient, role and consent checks where applicable.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| input | ConfirmSigningAssetUploadInput! | Yes | — | See the exact input definition and service scope. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| signingCredential | String! | Yes | — | 43–64 base64url characters; restricted to recipient and revision. |
| fieldId | ID! | Yes | — | UUID scoped to the active document or authorized recipient as applicable. |
| assetId | ID! | Yes | — | UUID for the authorized asset and required purpose. |

**Postman JSON**

```json
{
  "query": "mutation ConfirmSigningAssetUpload($input: ConfirmSigningAssetUploadInput!) {\n  confirmSigningAssetUpload(input: $input) {\n    assetId\n    checksum\n    mimeType\n    sizeBytes\n  }\n}",
  "operationName": "ConfirmSigningAssetUpload",
  "variables": {
    "input": {
      "signingCredential": "{{signingCredential}}",
      "fieldId": "{{fieldId1}}",
      "assetId": "{{signatureAssetId}}"
    }
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for malformed inputs, 401 UNAUTHENTICATED for invalid credentials, 403 FORBIDDEN for missing consent or disallowed recipient action, 409 CONFLICT for immutable/closed state, 410 CONFLICT where expiry is detected.

[server/src/modules/signing/signing.schema.ts:222](../../../src/modules/signing/signing.schema.ts#L222) · [server/src/modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [server/src/modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [server/src/modules/signing/signing-field-values.test.ts](../../../src/modules/signing/signing-field-values.test.ts) · [server/src/modules/signing/signing.resolvers.ts:35](../../../src/modules/signing/signing.resolvers.ts#L35) · [server/src/modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [server/src/modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [server/src/modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts) · [server/src/modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts)

### mutation createSignature

Return type `SignatureArtifactView!`. Restricted signing credential, current revision/recipient, role and consent checks where applicable.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| input | CreateSignatureArtifactInput! | Yes | — | See the exact input definition and service scope. |
| idempotencyKey | String! | Yes | — | 8–255 visible, non-space ASCII characters. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| signingCredential | String! | Yes | — | 43–64 base64url characters; restricted to recipient and revision. |
| method | SignatureArtifactMethod! | Yes | — | TYPED, DRAWN or UPLOADED. |
| fieldId | ID | No | — | UUID scoped to the active document or authorized recipient as applicable. |
| adoptedText | String | No | — | Required for TYPED; trimmed 1–200. |
| styleId | String | No | — | Required for TYPED; trimmed 1–100. |
| assetId | ID | No | — | UUID for the authorized asset and required purpose. |

**Postman JSON**

```json
{
  "query": "mutation CreateSignature($input: CreateSignatureArtifactInput!, $idempotencyKey: String!) {\n  createSignature(input: $input, idempotencyKey: $idempotencyKey) {\n    artifactId\n    checksum\n    method\n  }\n}",
  "operationName": "CreateSignature",
  "variables": {
    "input": {
      "signingCredential": "{{signingCredential}}",
      "fieldId": "{{fieldId1}}",
      "method": "TYPED",
      "adoptedText": "Maya Chen",
      "styleId": "SCRIPT_2",
      "assetId": "{{signatureAssetId}}"
    },
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for malformed inputs, 401 UNAUTHENTICATED for invalid credentials, 403 FORBIDDEN for missing consent or disallowed recipient action, 409 CONFLICT for immutable/closed state, 410 CONFLICT where expiry is detected.

[server/src/modules/signing/signing.schema.ts:223](../../../src/modules/signing/signing.schema.ts#L223) · [server/src/modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [server/src/modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [server/src/modules/signing/signing-field-values.test.ts](../../../src/modules/signing/signing-field-values.test.ts) · [server/src/modules/signing/signing.resolvers.ts:38](../../../src/modules/signing/signing.resolvers.ts#L38) · [server/src/modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [server/src/modules/signing/signing.service.test.ts:102](../../../src/modules/signing/signing.service.test.ts#L102) · [server/src/modules/signing/signing.service.ts:480](../../../src/modules/signing/signing.service.ts#L480) · [server/src/modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts) · [server/src/modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts)

### mutation saveSigningFields

Return type `[SigningFieldSaveView!]!`. Restricted signing credential, current revision/recipient, role and consent checks where applicable.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| input | SaveSigningFieldsInput! | Yes | — | See the exact input definition and service scope. |
| idempotencyKey | String! | Yes | — | 8–255 visible, non-space ASCII characters. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| signingCredential | String! | Yes | — | 43–64 base64url characters; restricted to recipient and revision. |
| updates | [SigningFieldUpdateInput!]! | Yes | — | 1–500 unique field IDs. Each supplies a value or artifact reference. |

**Postman JSON**

```json
{
  "query": "mutation SaveSigningFields($input: SaveSigningFieldsInput!, $idempotencyKey: String!) {\n  saveSigningFields(input: $input, idempotencyKey: $idempotencyKey) {\n    fieldId\n    value\n    status\n  }\n}",
  "operationName": "SaveSigningFields",
  "variables": {
    "input": {
      "signingCredential": "{{signingCredential}}",
      "updates": [
        {
          "fieldId": "{{fieldId1}}",
          "signatureArtifactId": "{{signatureArtifactId}}"
        }
      ]
    },
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for malformed inputs, 401 UNAUTHENTICATED for invalid credentials, 403 FORBIDDEN for missing consent or disallowed recipient action, 409 CONFLICT for immutable/closed state, 410 CONFLICT where expiry is detected.

[server/src/modules/signing/signing.schema.ts:224](../../../src/modules/signing/signing.schema.ts#L224) · [server/src/modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [server/src/modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [server/src/modules/signing/signing-field-values.test.ts](../../../src/modules/signing/signing-field-values.test.ts) · [server/src/modules/signing/signing.resolvers.ts:41](../../../src/modules/signing/signing.resolvers.ts#L41) · [server/src/modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [server/src/modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [server/src/modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts) · [server/src/modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts)

### mutation submitSignature

Return type `SigningSubmissionView!`. Restricted signing credential, current revision/recipient, role and consent checks where applicable.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| input | SubmitSignatureInput! | Yes | — | See the exact input definition and service scope. |
| idempotencyKey | String! | Yes | — | 8–255 visible, non-space ASCII characters. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| signingCredential | String! | Yes | — | 43–64 base64url characters; restricted to recipient and revision. |
| revisionId | ID! | Yes | — | See the exact input definition and service scope. |
| confirmSigningIntent | Boolean! | Yes | — | Literal true. |

**Postman JSON**

```json
{
  "query": "mutation SubmitSignature($input: SubmitSignatureInput!, $idempotencyKey: String!) {\n  submitSignature(input: $input, idempotencyKey: $idempotencyKey) {\n    envelopeId\n    revisionId\n    status\n    completedAt\n    completionAccessToken\n  }\n}",
  "operationName": "SubmitSignature",
  "variables": {
    "input": {
      "signingCredential": "{{signingCredential}}",
      "revisionId": "{{revisionId}}",
      "confirmSigningIntent": true
    },
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for malformed inputs, 401 UNAUTHENTICATED for invalid credentials, 403 FORBIDDEN for missing consent or disallowed recipient action, 409 CONFLICT for immutable/closed state, 410 CONFLICT where expiry is detected.

[server/src/modules/signing/signing.schema.ts:225](../../../src/modules/signing/signing.schema.ts#L225) · [server/src/modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [server/src/modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [server/src/modules/signing/signing-field-values.test.ts](../../../src/modules/signing/signing-field-values.test.ts) · [server/src/modules/signing/signing.resolvers.ts:44](../../../src/modules/signing/signing.resolvers.ts#L44) · [server/src/modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [server/src/modules/signing/signing.service.test.ts:215](../../../src/modules/signing/signing.service.test.ts#L215) · [server/src/modules/signing/signing.service.ts:758](../../../src/modules/signing/signing.service.ts#L758) · [server/src/modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts) · [server/src/modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts)

### mutation approveEnvelope

Return type `ApprovalView!`. Restricted signing credential, current revision/recipient, role and consent checks where applicable.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| input | ApproveEnvelopeInput! | Yes | — | See the exact input definition and service scope. |
| idempotencyKey | String! | Yes | — | 8–255 visible, non-space ASCII characters. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| signingCredential | String! | Yes | — | 43–64 base64url characters; restricted to recipient and revision. |
| revisionId | ID! | Yes | — | See the exact input definition and service scope. |
| confirmApproval | Boolean! | Yes | — | Literal true. |

**Postman JSON**

```json
{
  "query": "mutation ApproveEnvelope($input: ApproveEnvelopeInput!, $idempotencyKey: String!) {\n  approveEnvelope(input: $input, idempotencyKey: $idempotencyKey) {\n    envelopeId\n    revisionId\n    approvedAt\n    status\n    completionAccessToken\n  }\n}",
  "operationName": "ApproveEnvelope",
  "variables": {
    "input": {
      "signingCredential": "{{signingCredential}}",
      "revisionId": "{{revisionId}}",
      "confirmApproval": true
    },
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for malformed inputs, 401 UNAUTHENTICATED for invalid credentials, 403 FORBIDDEN for missing consent or disallowed recipient action, 409 CONFLICT for immutable/closed state, 410 CONFLICT where expiry is detected.

[server/src/modules/signing/signing.schema.ts:226](../../../src/modules/signing/signing.schema.ts#L226) · [server/src/modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [server/src/modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [server/src/modules/signing/signing-field-values.test.ts](../../../src/modules/signing/signing-field-values.test.ts) · [server/src/modules/signing/signing.resolvers.ts:47](../../../src/modules/signing/signing.resolvers.ts#L47) · [server/src/modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [server/src/modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [server/src/modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts) · [server/src/modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts)

### mutation declineEnvelope

Return type `JSON!`. Restricted signing credential, current revision/recipient, role and consent checks where applicable.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| input | DeclineEnvelopeInput! | Yes | — | See the exact input definition and service scope. |
| idempotencyKey | String! | Yes | — | 8–255 visible, non-space ASCII characters. |

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| signingCredential | String! | Yes | — | 43–64 base64url characters; restricted to recipient and revision. |
| revisionId | ID! | Yes | — | See the exact input definition and service scope. |
| confirmDecline | Boolean! | Yes | — | Literal true. |
| reason | String | No | — | Trimmed 1–500 characters when supplied. |

**Postman JSON**

```json
{
  "query": "mutation DeclineEnvelope($input: DeclineEnvelopeInput!, $idempotencyKey: String!) {\n  declineEnvelope(input: $input, idempotencyKey: $idempotencyKey)\n}",
  "operationName": "DeclineEnvelope",
  "variables": {
    "input": {
      "signingCredential": "{{signingCredential}}",
      "revisionId": "{{revisionId}}",
      "confirmDecline": true,
      "reason": "Terms require correction"
    },
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for malformed inputs, 401 UNAUTHENTICATED for invalid credentials, 403 FORBIDDEN for missing consent or disallowed recipient action, 409 CONFLICT for immutable/closed state, 410 CONFLICT where expiry is detected.

[server/src/modules/signing/signing.schema.ts:227](../../../src/modules/signing/signing.schema.ts#L227) · [server/src/modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [server/src/modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [server/src/modules/signing/signing-field-values.test.ts](../../../src/modules/signing/signing-field-values.test.ts) · [server/src/modules/signing/signing.resolvers.ts:50](../../../src/modules/signing/signing.resolvers.ts#L50) · [server/src/modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [server/src/modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [server/src/modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts) · [server/src/modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts)

### mutation endSigningSession

Return type `JSON!`. Restricted signing credential, current revision/recipient, role and consent checks where applicable.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| signingCredential | String! | Yes | — | 43–64 base64url characters; restricted to recipient and revision. |

**Postman JSON**

```json
{
  "query": "mutation EndSigningSession($signingCredential: String!) {\n  endSigningSession(signingCredential: $signingCredential)\n}",
  "operationName": "EndSigningSession",
  "variables": {
    "signingCredential": "{{signingCredential}}"
  }
}
```
**Representative success**

```json
{
  "data": {
    "endSigningSession": {
      "ended": true
    }
  }
}
```
**Applicable error family** 400 BAD_USER_INPUT for malformed inputs, 401 UNAUTHENTICATED for invalid credentials, 403 FORBIDDEN for missing consent or disallowed recipient action, 409 CONFLICT for immutable/closed state, 410 CONFLICT where expiry is detected.

[server/src/modules/signing/signing.schema.ts:228](../../../src/modules/signing/signing.schema.ts#L228) · [server/src/modules/signing/signing-asset.service.test.ts](../../../src/modules/signing/signing-asset.service.test.ts) · [server/src/modules/signing/signing-asset.service.ts](../../../src/modules/signing/signing-asset.service.ts) · [server/src/modules/signing/signing-field-values.test.ts](../../../src/modules/signing/signing-field-values.test.ts) · [server/src/modules/signing/signing.resolvers.ts:53](../../../src/modules/signing/signing.resolvers.ts#L53) · [server/src/modules/signing/signing.schema.test.ts](../../../src/modules/signing/signing.schema.test.ts) · [server/src/modules/signing/signing.service.test.ts](../../../src/modules/signing/signing.service.test.ts) · [server/src/modules/signing/signing.service.ts](../../../src/modules/signing/signing.service.ts) · [server/src/modules/signing/signing.validation.test.ts](../../../src/modules/signing/signing.validation.test.ts) · [server/src/modules/signing/signing.validation.ts](../../../src/modules/signing/signing.validation.ts)

### mutation retryFinalization

Return type `RetryFinalizationView!`. Bearer access token for the active platform user and session; scoped to owner or self.

| Property | Data type | Required | Default | Validation and purpose |
|---|---|---|---|---|
| envelopeId | ID! | Yes | — | See the exact input definition and service scope. |
| revisionId | ID! | Yes | — | See the exact input definition and service scope. |
| idempotencyKey | String! | Yes | — | 8–255 visible, non-space ASCII characters. |

**Postman JSON**

```json
{
  "query": "mutation RetryFinalization($envelopeId: ID!, $revisionId: ID!, $idempotencyKey: String!) {\n  retryFinalization(\n    envelopeId: $envelopeId\n    revisionId: $revisionId\n    idempotencyKey: $idempotencyKey\n  ) {\n    revisionId\n    status\n  }\n}",
  "operationName": "RetryFinalization",
  "variables": {
    "envelopeId": "{{envelopeId}}",
    "revisionId": "{{revisionId}}",
    "idempotencyKey": "{{idempotencyKey}}"
  }
}
```
**Representative success**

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
**Applicable error family** 400 BAD_USER_INPUT for invalid parameters, 404 NOT_FOUND for inaccessible artifacts or revision, 409 CONFLICT for non-retryable workflow conditions.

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
[server/src/modules/finalization/finalization.schema.ts:99](../../../src/modules/finalization/finalization.schema.ts#L99) · [server/src/modules/finalization/completion-link.test.ts](../../../src/modules/finalization/completion-link.test.ts) · [server/src/modules/finalization/finalization.resolvers.ts:69](../../../src/modules/finalization/finalization.resolvers.ts#L69) · [server/src/modules/finalization/finalization.service.test.ts](../../../src/modules/finalization/finalization.service.test.ts) · [server/src/modules/finalization/finalization.service.ts](../../../src/modules/finalization/finalization.service.ts) · [server/src/modules/finalization/pdf-job-policy.test.ts](../../../src/modules/finalization/pdf-job-policy.test.ts)


## Verification

SOURCE_VERIFIED refers to implemented contracts and registration. TEST_VERIFIED applies to executed schema, validation, and application tests. RUNTIME_VERIFIED refers to the public probes captured in the archived API verification report.

## Exact merged GraphQL schema

```graphql
type Query {
  _empty: String
  health: Health!

  """Retrieve the authenticated user's profile."""
  me: User!
  mySessions: [AuthSession!]!
  myAuthIdentities: [AuthIdentity!]!
  fileAsset(id: ID!): FileAsset!
  myEnvelopes(first: Int = 20, after: String, status: EnvelopeStatus, search: String, sort: EnvelopeSort, createdFrom: String, createdBefore: String, includeTotal: Boolean): EnvelopePage!
  envelope(id: ID!): Envelope!
  document(envelopeId: ID!): EnvelopeDocument
  recipients(envelopeId: ID!): [EnvelopeRecipient!]!
  recipient(envelopeId: ID!, recipientId: ID!): EnvelopeRecipient!
  fields(envelopeId: ID!): [DocumentField!]!
  field(envelopeId: ID!, fieldId: ID!): DocumentField!
  envelopeRevisions(envelopeId: ID!, first: Int = 20, after: String): EnvelopeRevisionPage!
  envelopeRevision(envelopeId: ID!, revisionId: ID!): EnvelopeRevisionDetail!
  creatorSigningPreview(envelopeId: ID!, revisionId: ID!): CreatorSigningPreview!
  myTemplates(first: Int = 20, after: String, status: TemplateStatus, search: String): TemplatePage!
  template(id: ID!): Template!
  signingContext(signingCredential: String!): SigningContextView!
  signingFields(signingCredential: String!): [SigningFieldView!]!
  signingDocumentDownloadUrl(signingCredential: String!): SigningDocumentDownloadView!
  validateSigningSubmission(signingCredential: String!): SigningValidationView!
  finalizationStatus(envelopeId: ID!, revisionId: ID!): FinalizationStatusView!
  envelopeArtifacts(envelopeId: ID!, revisionId: ID!): [FinalizationArtifactView!]!
  signedDocumentDownloadUrl(envelopeId: ID!, revisionId: ID!, attachment: Boolean = false): ArtifactDownloadView!
  auditCertificateDownloadUrl(envelopeId: ID!, revisionId: ID!, attachment: Boolean = false): ArtifactDownloadView!
  verifyDocumentIntegrity(envelopeId: ID!, revisionId: ID!, artifactType: FinalizationArtifactType!, sha256: String!): IntegrityView!
  completionLinkInfo(accessToken: String!): CompletionLinkInfoView!
  completionArtifactDownloadUrl(accessToken: String!, artifactType: FinalizationArtifactType!, attachment: Boolean = true): ArtifactDownloadView!
  envelopeActivity(envelopeId: ID!, first: Int = 20, after: String, filter: EnvelopeActivityFilter): EnvelopeActivityPage!
}

type Mutation {
  _empty: String

  """Update the authenticated user's profile."""
  updateMyProfile(input: UpdateUserProfileInput!): User!
  register(input: RegisterInput!): AuthPayload!
  login(input: LoginInput!): AuthPayload!
  refreshToken: AuthPayload!
  verifyEmail(token: String!): Boolean!
  resendVerificationEmail: Boolean!
  forgotPassword(email: String!): String!
  resetPassword(input: ResetPasswordInput!): Boolean!
  logout: Boolean!
  logoutAll: Boolean!
  revokeSession(sessionId: ID!): Boolean!
  changePassword(input: ChangePasswordInput!): Boolean!
  unlinkIdentity(provider: String!): Boolean!
  requestFileUpload(input: RequestFileUploadInput!): FileUploadRequest!
  confirmFileUpload(assetId: ID!): FileAsset!
  requestFileDownload(assetId: ID!): FileDownloadRequest!
  cancelFileUpload(assetId: ID!): Boolean!
  createEnvelope(input: CreateEnvelopeInput!, idempotencyKey: String!): Envelope!
  updateEnvelope(id: ID!, input: UpdateEnvelopeInput!): Envelope!
  deleteEnvelope(id: ID!): Boolean!
  addDocument(envelopeId: ID!, input: AddDocumentInput!, idempotencyKey: String!): DocumentMutationResult!
  updateDocument(envelopeId: ID!, input: UpdateDocumentInput!): DocumentMutationResult!
  replaceDocument(envelopeId: ID!, input: ReplaceDocumentInput!): DocumentMutationResult!
  removeDocument(envelopeId: ID!, input: RemoveDocumentInput): DocumentMutationResult!
  addRecipient(envelopeId: ID!, input: AddRecipientInput!, idempotencyKey: String!): RecipientMutationResult!
  updateRecipient(envelopeId: ID!, recipientId: ID!, input: UpdateRecipientInput!): RecipientMutationResult!
  removeRecipient(envelopeId: ID!, recipientId: ID!, input: RemoveRecipientInput): RecipientMutationResult!
  updateSigningOrder(envelopeId: ID!, input: UpdateSigningOrderInput!): SigningOrderResult!
  addField(envelopeId: ID!, input: DocumentFieldInput!, idempotencyKey: String!): FieldMutationResult!
  updateField(envelopeId: ID!, fieldId: ID!, input: UpdateDocumentFieldInput!): FieldMutationResult!
  removeField(envelopeId: ID!, fieldId: ID!): FieldMutationResult!
  saveFields(envelopeId: ID!, input: SaveDocumentFieldsInput!, idempotencyKey: String!): FieldMutationResult!
  validateEnvelope(envelopeId: ID!): EnvelopeValidationResult!
  sendEnvelope(envelopeId: ID!, input: SendEnvelopeInput!, idempotencyKey: String!): EnvelopeIssuanceResult!
  reissueEnvelope(envelopeId: ID!, input: ReissueEnvelopeInput!, idempotencyKey: String!): EnvelopeIssuanceResult!
  resendInvitation(envelopeId: ID!, recipientId: ID!, idempotencyKey: String!): EnvelopeIssuanceResult!
  voidEnvelope(envelopeId: ID!, input: VoidEnvelopeInput!, idempotencyKey: String!): EnvelopeIssuanceResult!
  createTemplate(input: CreateTemplateInput!, idempotencyKey: String!): Template!
  updateTemplate(id: ID!, input: UpdateTemplateInput!): Template!
  deleteTemplate(id: ID!): Boolean!
  duplicateTemplate(id: ID!, input: DuplicateTemplateInput, idempotencyKey: String!): Template!
  validateTemplate(id: ID!): TemplateValidationResult!
  createEnvelopeFromTemplate(templateId: ID!, input: CreateEnvelopeFromTemplateInput!, idempotencyKey: String!): EnvelopeFromTemplateResult!
  saveEnvelopeAsTemplate(input: SaveEnvelopeAsTemplateInput!, idempotencyKey: String!): Template!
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
  retryFinalization(envelopeId: ID!, revisionId: ID!, idempotencyKey: String!): RetryFinalizationView!
}

type Health {
  success: Boolean!
  message: String!
  uptime: Float!
  timestamp: String!
}

"""Available application-level user roles."""
enum UserRole {
  USER
  ADMIN
  SUPER_ADMIN
}

"""Current account status."""
enum UserStatus {
  ACTIVE
  SUSPENDED
  DEACTIVATED
}

"""Represents a registered Zep Docx user."""
type User {
  id: ID!
  email: String!
  firstName: String!
  lastName: String
  avatarUrl: String
  role: UserRole!
  status: UserStatus!
  emailVerifiedAt: String
  lastLoginAt: String
  createdAt: String!
  updatedAt: String!
}

"""Allowed fields for updating a user profile."""
input UpdateUserProfileInput {
  firstName: String
  lastName: String
  avatarUrl: String
}

input RegisterInput {
  email: String!
  password: String!
  firstName: String!
  lastName: String
}

input LoginInput {
  email: String!
  password: String!
}

input ChangePasswordInput {
  currentPassword: String!
  newPassword: String!
}

input ResetPasswordInput {
  token: String!
  newPassword: String!
}

type AuthPayload {
  accessToken: String!
  user: User!
  emailDeliveryStatus: EmailDeliveryStatus!
}

enum EmailDeliveryStatus {
  ACCEPTED
  FAILED
  NOT_SENT
}

type AuthSession {
  id: ID!
  ipAddress: String
  userAgent: String
  createdAt: String!
  expiresAt: String!
}

type AuthIdentity {
  id: ID!
  provider: String!
  createdAt: String!
}

enum FilePurpose {
  SOURCE_PDF
}

enum FileStatus {
  PENDING
  UPLOADED
  READY
  FAILED
  DELETED
}

type FileAsset {
  id: ID!
  ownerId: ID!
  originalFilename: String!
  mimeType: String!
  sizeBytes: String!
  checksum: String
  pageCount: Int
  purpose: FilePurpose!
  status: FileStatus!
  verifiedAt: String
  uploadExpiresAt: String
  createdAt: String!
}

input RequestFileUploadInput {
  filename: String!
  mimeType: String!
  sizeBytes: Int!
  purpose: FilePurpose!
}

type FileRequestHeader {
  name: String!
  value: String!
}

type FileUploadRequest {
  asset: FileAsset!
  uploadUrl: String!
  method: String!
  requiredHeaders: [FileRequestHeader!]!
  expiresAt: String!
}

type FileDownloadRequest {
  downloadUrl: String!
  expiresAt: String!
}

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

type DocumentSourceAsset {
  id: ID!
  originalFilename: String!
  mimeType: String!
  sizeBytes: String!
  checksum: String!
  verifiedAt: String!
}

type EnvelopeDocument {
  id: ID!
  envelopeId: ID!
  sourceAssetId: ID!
  name: String!
  pageCount: Int!
  sourceAsset: DocumentSourceAsset!
  fields: [DocumentField!]!
  createdAt: String!
  updatedAt: String!
}

type DocumentMutationResult {
  document: EnvelopeDocument
  configurationVersion: Int!
}

input AddDocumentInput {
  assetId: ID!
  name: String!
}

input UpdateDocumentInput {
  name: String!
}

input ReplaceDocumentInput {
  assetId: ID!
  expectedConfigurationVersion: Int!
  clearExistingFields: Boolean = false
}

input RemoveDocumentInput {
  clearExistingFields: Boolean = false
}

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
}

input UpdateRecipientInput {
  name: String
  email: String
  phone: String
  company: String
  jobTitle: String
  role: RecipientRole
  expectedConfigurationVersion: Int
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

enum DocumentFieldType {
  SIGNATURE
  INITIALS
  TEXT
  FULL_NAME
  EMAIL
  DATE_SIGNED
  TEXTAREA
  NUMBER
  DATE
  CHECKBOX
  RADIO
  DROPDOWN
  ATTACHMENT
}

enum DocumentFieldValueSource {
  MANUAL
  PREFILLED
  SYSTEM
}

scalar JSON

type DocumentField {
  id: ID!
  envelopeId: ID!
  documentId: ID!
  recipientId: ID!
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
  createdAt: String!
  updatedAt: String!
}

type FieldMutationResult {
  fields: [DocumentField!]!
  structuralVersion: Int!
}

input DocumentFieldInput {
  recipientId: ID!
  type: DocumentFieldType!
  label: String
  placeholder: String
  pageNumber: Int!
  x: Float!
  y: Float!
  width: Float!
  height: Float!
  required: Boolean = true
  readOnly: Boolean = false
  valueSource: DocumentFieldValueSource = MANUAL
  configuration: JSON
  radioGroupId: String
}

input UpdateDocumentFieldInput {
  recipientId: ID
  type: DocumentFieldType
  label: String
  placeholder: String
  pageNumber: Int
  x: Float
  y: Float
  width: Float
  height: Float
  required: Boolean
  readOnly: Boolean
  valueSource: DocumentFieldValueSource
  configuration: JSON
  radioGroupId: String
}

input SaveDocumentFieldsInput {
  expectedStructuralVersion: Int!
  operations: [JSON!]!
}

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
  status: RevisionRecipientStatus!
  completedAt: String
}

type CreatorSigningPreviewField {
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
  revisionId: ID!
  revisionNumber: Int!
  sourceAssetId: ID
  envelopeStatus: EnvelopeStatus!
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

enum TemplateStatus {
  DRAFT
  ACTIVE
  ARCHIVED
}

type Template {
  id: ID!
  name: String!
  description: String
  subject: String!
  message: String
  signingMode: EnvelopeSigningMode!
  status: TemplateStatus!
  configurationVersion: Int!
  structuralVersion: Int!
  createdAt: String!
  updatedAt: String!
}

type TemplatePageInfo {
  hasNextPage: Boolean!
  endCursor: String
}

type TemplatePage {
  items: [Template!]!
  pageInfo: TemplatePageInfo!
}

type TemplateValidationIssue {
  code: String!
  message: String!
  recipientId: ID
  fieldId: ID
}

type TemplateValidationResult {
  valid: Boolean!
  configurationVersion: Int!
  structuralVersion: Int!
  errors: [TemplateValidationIssue!]!
  warnings: [TemplateValidationIssue!]!
}

type EnvelopeFromTemplateResult {
  envelopeId: ID!
  configurationVersion: Int!
}

input CreateTemplateInput {
  name: String!
  description: String
  subject: String!
  message: String
  signingMode: EnvelopeSigningMode = SEQUENTIAL
}

input UpdateTemplateInput {
  name: String
  description: String
  subject: String
  message: String
  signingMode: EnvelopeSigningMode
  status: TemplateStatus
  expectedConfigurationVersion: Int
}

input DuplicateTemplateInput {
  name: String
}

input TemplateRecipientAssignmentInput {
  templateRecipientId: ID!
  name: String!
  email: String!
}

input CreateEnvelopeFromTemplateInput {
  expectedConfigurationVersion: Int!
  title: String!
  subject: String
  message: String
  recipientAssignments: [TemplateRecipientAssignmentInput!] = []
}

input SaveEnvelopeAsTemplateInput {
  envelopeId: ID!
  name: String!
  description: String
}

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
```
