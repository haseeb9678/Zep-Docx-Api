# Phase 5: revisions, sending and signing invitations

> Historical record. See the [current documentation](../../README.md) for supported contracts and operational guidance.

Phase 5 separates editable working configuration from immutable issued
agreements. It implements complete envelope validation, revision snapshots,
send/reissue/void transitions, revision-specific recipient workflow state,
secure signing sessions, invitation resend, transactional outbox delivery, and
an independently executable outbox worker.

Signature submission, recipient field-value submission, PDF generation,
template management, and public signing endpoints remain out of scope.

## Lifecycle

- A draft envelope may be validated without state changes.
- `send` requires the working configuration version and creates revision 1.
- The owner may continue editing the working envelope, recipients, document,
  and fields in any lifecycle status. These edits are audited and do not rewrite
  issued snapshots, recipient activity, or completed signature artifacts.
- `reissue` requires explicit confirmation, the current revision ID, and the
  working configuration version. Material content changes create a new
  revision; unchanged canonical content returns `409 CONFLICT`.
- Historical revisions remain immutable. Reissue does not transfer signatures.
- `void` applies only to an unfinished active revision. Completed revisions
  cannot be voided as if they had never been signed.
- Expiration processing revokes active sessions and marks unfinished revision
  recipients as expired without modifying submitted evidence.

## Snapshot and integrity

The snapshot schema version is `1`. The canonical content object contains the
envelope title, subject, message, signing mode, expiration, source document,
recipients, and fields. Collections are sorted; meaningful signing order is
preserved by storing `signingOrder`.

Two hashes are generated:

- `contentHash`: canonical working agreement content, excluding revision number
  and issuance timestamp.
- `snapshotHash`: canonical complete snapshot including revision number and
  configuration metadata.

The source PDF checksum and storage key are retained in the snapshot. A SHA-256
hash is integrity evidence, not a claim of privileged tamper-proof cryptographic
proof. Future tamper-evidence should add digital signatures and independently
managed key evidence.

## Revision recipient workflow

`RevisionRecipient` is a relational revision-specific state row for every
working recipient. It preserves issued name, email, role, and signing order
and is independent of mutable `Recipient.status`.

Sequential mode:

- The first required signer or approver is `ELIGIBLE` and receives an
  invitation.
- Later required recipients are `WAITING`.
- Completing them in a later phase activates the next recipient.

Parallel mode:

- Every required signer or approver is `ELIGIBLE` and receives an invitation.
- CC recipients remain `WAITING` and receive no signing session.

## Signing token security

Every eligible recipient gets 32 cryptographically random bytes encoded as a
`base64url` opaque token. Only `SHA-256(token)` is stored in `SigningSession`.
The raw token is AES-256-GCM encrypted for temporary outbox delivery using
`INVITATION_ENCRYPTION_KEY`. Development and production key requirements are
validated in the environment schema.

Configure `SIGNING_FRONTEND_URL` to a trusted HTTPS origin in production.
The API never accepts an arbitrary client redirect origin. The worker constructs
`/sign/<opaque-token>` and never logs raw tokens or decrypted payloads.

## Transactional outbox and worker

Issuance commits revisions, revision recipients, sessions, audit events,
idempotency state, and encrypted `SIGNING_INVITATION_REQUESTED` outbox events
in one transaction. Email is never sent inside that transaction.

Run one bounded batch locally:

```powershell
npm run worker:outbox
```

The claim uses PostgreSQL `SKIP LOCKED`, a lease, and lock token fencing.
Provider acceptance marks the event processed and cleans the encrypted payload.
Retryable failures receive exponential backoff with jitter. Terminal failures
are recorded after `OUTBOX_MAX_ATTEMPTS`.

This is at-least-once scheduling, not exactly-once email delivery. Resend
provider idempotency keys reduce duplicate provider acceptance.

## REST API

All routes require authentication:

| Method | Route | Description |
|---|---|---|
| `POST` | `/api/v1/envelopes/:id/validate` | Structured configuration validation |
| `POST` | `/api/v1/envelopes/:id/send` | Initial immutable revision |
| `POST` | `/api/v1/envelopes/:id/reissue` | Fresh revision |
| `GET` | `/api/v1/envelopes/:id/revisions` | Cursor revision history |
| `GET` | `/api/v1/envelopes/:id/revisions/:revisionId` | Full immutable snapshot and recipient workflow |
| `POST` | `/api/v1/envelopes/:id/recipients/:recipientId/resend` | Rotate and resend invitation |
| `POST` | `/api/v1/envelopes/:id/void` | Void unfinished active workflow |

Send, reissue, resend, and void accept `Idempotency-Key`.

## GraphQL API

Queries:

- `envelopeRevisions(envelopeId, first, after)`
- `envelopeRevision(envelopeId, revisionId)`

Mutations:

- `validateEnvelope`
- `sendEnvelope`
- `reissueEnvelope`
- `resendInvitation`
- `voidEnvelope`

Envelope types expose `configurationVersion`,
`issuedConfigurationVersion`, `currentRevisionId`, and
`workingConfigurationDiffersFromIssuedRevision`.

## Limits and defaults

- Signing invitation TTL: 7 days
- Resend cooldown: 60 seconds
- Resend limit: 5 per recipient per rolling hour
- Outbox batch: 20
- Outbox worker concurrency: 5
- Maximum delivery attempts: 5
- Claim lease: 120 seconds
- Maximum snapshot: 2 MiB

These values are validated through `env.ts` and can be changed in `.env`.

## Concurrency

Send, reissue, resend, and void hold the owning envelope row lock. Revision
number allocation is transactionally serialized by that lock and the revision
unique key. Stale configuration versions and stale current revision IDs are
rejected. Ordinary field and envelope metadata patches remain last-write-wins.

## Database

The additive migration is
`20261204170000_phase_five_revisions_signing_invitations`. It adds revision
configuration/content metadata, `RevisionRecipient`, and signing-session
binding fields. The migration was applied to the existing development database;
no reset or branch switch occurred.
