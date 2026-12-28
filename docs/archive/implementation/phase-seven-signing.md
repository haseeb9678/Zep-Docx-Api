# Phase 7: recipient signing engine

> Historical record. See the [current documentation](../../README.md) for supported contracts and operational guidance.

## Authentication split

Creator operations continue to use the existing JWT and refresh-session
context. External recipients use an opaque invitation token exchanged for a
short-lived restricted signing credential.

The signing credential is SHA-256 hashed in `SigningSession.credentialHash`.
It is accepted only through `X-Signing-Credential` for REST or the
`signingCredential` GraphQL argument/input. It is not a normal User access
token and cannot access creator dashboard, template, or user operations.

## Credential lifecycle

- Invitation exchange is explicit; opening or previewing an invitation URL does
  not exchange it.
- A signing credential expires after `SIGNING_SESSION_TTL_HOURS` and never
  exceeds the agreement expiration.
- Completed, revoked, superseded, voided, expired, and declined sessions are
  rejected.
- `POST /api/v1/signing/session/end` revokes the restricted credential.

## Evidence models

The additive migration adds:

- Restricted `credentialHash` and `credentialExpiresAt` on signing sessions.
- `revisionRecipientId` on field values.
- `signature_artifact_id` on field values.
- `ElectronicConsent`.
- `SignatureArtifact`.
- Recipient-scoped idempotency support on `IdempotencyKey`.

Submitted field values and signature artifacts use restrictive foreign keys and
the existing submitted-value immutability trigger. Reissued revisions do not
reuse prior artifacts or values.

## Consent

Electronic consent is explicitly accepted by the recipient. The policy version
and consent text hash are server configuration values. Consent is unique per
revision recipient and policy version and includes server timestamp, signing
session, IP, and user-agent evidence where available.

## Signatures

Typed signatures store adopted text, style, and rendering version.
Drawn/uploaded signatures can reference an immutable verified `SIGNATURE`
FileAsset. Signature artifacts are scoped to one revision recipient and cannot
be reassigned to another recipient. Recipient signature uploads are restricted
to verified PNG assets (maximum 5 MiB) scoped to the signing session and field
purpose. Typed signatures may also carry a verified PNG rendering so the
recipient's preview and finalized document use the same appearance.

The recipient document-download operation authorizes access against the
immutable issued-revision snapshot; it does not expose creator file-download
permissions. Signature previews are short-lived and only returned for verified
assets belonging to that restricted recipient session.
The owner activity feed records the first authorized document-access event per
recipient and issued document, without creating a new event for every URL
refresh.

## Field values

Signing fields are derived from the immutable revision snapshot, never mutable
working `DocumentField` rows. Draft values are updateable and submitted values
are immutable. DATE_SIGNED values are server-generated during final submission.

## Submission and progression

Final signature submission locks the envelope, revalidates consent and required
fields, freezes draft values, and records recipient completion atomically.
Sequential signing activates the next required recipient. Parallel signing
independently records participants and creates one PDF generation job only
when all required recipients complete.

Final signing does not create a signed PDF. It requests PDF finalization through
the existing `PdfGenerationJob` infrastructure for Phase 8.

## APIs

REST:

- `POST /api/v1/signing/exchange`
- `GET /api/v1/signing/context`
- `GET /api/v1/signing/fields`
- `POST /api/v1/signing/consent`
- `POST /api/v1/signing/signatures`
- `PATCH /api/v1/signing/fields/batch`
- `POST /api/v1/signing/validate`
- `POST /api/v1/signing/submit`
- `POST /api/v1/signing/approve`
- `POST /api/v1/signing/decline`
- `POST /api/v1/signing/session/end`

Primary GraphQL operations include `exchangeSigningInvitation`,
`signingContext`, `signingFields`, `acceptElectronicConsent`,
`createSignature`, `saveSigningFields`, `validateSigningSubmission`,
`submitSignature`, `approveEnvelope`, `declineEnvelope`, and
`endSigningSession`. The restricted GraphQL API also exposes
`signingDocumentDownloadUrl`, `requestSigningAssetUpload`, and
`confirmSigningAssetUpload`.

Envelope owners can query the cursor-paginated `envelopeActivity` GraphQL
operation. The response is envelope-scoped, owner-authorized, and limits
metadata to event-specific allowlisted fields.

## Framework-independent integration

The backend contracts do not import Next.js types or routes. An Angular or
other client can exchange the invitation token through the REST or GraphQL API,
store the returned restricted credential in memory or secure session storage,
and send it with `X-Signing-Credential` or the GraphQL signingCredential
argument. The sample Next.js app is replaceable and not authoritative.
