# Phase 3 document and recipient APIs

> Historical record. See the [current documentation](../../README.md) for supported contracts and operational guidance.

Phase 3 adds authenticated working-document and recipient management to the
Phase 2 file and envelope APIs. The database enforces at most one document row
per envelope and one template-document row per template, including soft-deleted
rows. Template CRUD, invitations, signing, revision creation, and PDF generation
remain out of scope. Field APIs are implemented separately in the
[Phase 4 field API guide](phase-four-fields.md).

The Phase 3 migration adds trusted PDF page-count metadata (1-1000 pages) and
unique single-document/signed-output constraints. It retains the existing
`sort_order` columns but removes their obsolete ordering indexes. On the
currently configured development database, Phase 1 is applied and Phase 2-4
remain pending; no migrations have been applied for these APIs. Object storage
remains disabled until configured; no bucket is created or reconfigured by
these APIs.

## Working-document lifecycle

An envelope can have one current working document. Add requires an owned,
READY, verified `SOURCE_PDF` asset and is idempotent with a required
`Idempotency-Key`. Replace requires the current `expectedConfigurationVersion`.
If the document has active fields, replace and remove require
`clearExistingFields: true`; those working fields are soft-deleted in the same
transaction as the document change. Remove itself is a soft delete. Re-adding a
removed document reuses its envelope's document row to preserve the
single-document uniqueness constraint.

Each successful document configuration change increments the envelope
`configurationVersion` and writes an audit event atomically. Earlier revisions,
field values, audit events, and signed-document asset references are not
rewritten by these operations. The returned document includes the verified
source asset metadata and page count; the file bytes remain in private storage.

## Recipient lifecycle

Recipient management is owner-scoped. Up to `MAX_RECIPIENTS_PER_ENVELOPE`
(default `50`) active recipients may be added. Adds are idempotent and require
an `Idempotency-Key`; an email is trimmed and normalized to lowercase. Roles
are `SIGNER`, `APPROVER`, or `CC`. CC recipients have signing order `0`;
required recipients receive the next signing-order position.

Removing a recipient is a soft delete. Removing a recipient with active field
assignments, or changing the recipient to `CC` while fields are assigned,
requires `clearAssignedFields: true`. Assigned working fields are soft-deleted;
historical field values and audit records are retained. Configuration updates
write audit events in the same transaction. Name, email, and role updates
require `expectedConfigurationVersion`; other contact-detail patches also
advance the envelope version.

Signing-order updates require the expected configuration version. In sequential
mode, `recipientIds` must contain every active signer and approver exactly once;
CC recipients are excluded. Changing to parallel mode may omit the order list.

## REST API

All routes are under `/api/v1/envelopes` and require
`Authorization: Bearer <accessToken>`. Cross-owner and deleted-envelope
lookups return `404 NOT_FOUND`. Success responses use the standard
`{ success, message, data }` shape.

| Method | Path | Behavior |
|---|---|---|
| `POST` | `/:id/document` | Add or reactivate the working document; requires `Idempotency-Key`. |
| `GET` | `/:id/document` | Read the current working document; returns `null` when none is active. |
| `PATCH` | `/:id/document` | Update the document name. |
| `POST` | `/:id/document/replace` | Replace its PDF source; requires `expectedConfigurationVersion`. |
| `DELETE` | `/:id/document` | Soft-remove it; optionally clear active fields. |
| `POST` | `/:id/recipients` | Add a recipient; requires `Idempotency-Key`. |
| `GET` | `/:id/recipients` | List active recipients in signing order. |
| `GET` | `/:id/recipients/:recipientId` | Read an active recipient. |
| `PATCH` | `/:id/recipients/:recipientId` | Update contact details or role. |
| `DELETE` | `/:id/recipients/:recipientId` | Soft-remove a recipient; optionally clear assigned fields. |
| `PATCH` | `/:id/recipients/order` | Update signing mode and/or required-recipient order. |

Example requests (the file asset must already be READY and verified):

```sh
curl -X POST "$API/api/v1/envelopes/$ENVELOPE_ID/document" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Idempotency-Key: attach-source-pdf-001" \
  -H "Content-Type: application/json" \
  -d '{"assetId":"82c3d20e-f51f-4565-8529-6da4c145bc47","name":"Agreement"}'

curl -X POST "$API/api/v1/envelopes/$ENVELOPE_ID/recipients" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Idempotency-Key: add-signer-001" \
  -H "Content-Type: application/json" \
  -d '{"name":"Alex Example","email":"alex@example.test","role":"SIGNER"}'
```

Replace a PDF using the latest version returned by the envelope or a prior
document mutation:

```json
{
  "assetId": "c0a601e3-7d50-46f1-8c47-5ca266cc2f32",
  "expectedConfigurationVersion": 3,
  "clearExistingFields": true
}
```

The clear flag defaults to `false`; a request that would otherwise discard
active working fields fails with `409 CONFLICT`.

## GraphQL API

Queries: `document(envelopeId)`, `recipients(envelopeId)`, and
`recipient(envelopeId, recipientId)`. `Envelope.document` and
`Envelope.recipients` are resolved with request-scoped DataLoaders.

Mutations: `addDocument`, `updateDocument`, `replaceDocument`,
`removeDocument`, `addRecipient`, `updateRecipient`, `removeRecipient`, and
`updateSigningOrder`. Add mutations take an explicit `idempotencyKey`;
configuration mutations return the resulting `configurationVersion`.

```graphql
mutation AddSigner(
  $envelopeId: ID!
  $input: AddRecipientInput!
  $idempotencyKey: String!
) {
  addRecipient(
    envelopeId: $envelopeId
    input: $input
    idempotencyKey: $idempotencyKey
  ) {
    recipient { id name email role signingOrder }
    configurationVersion
  }
}
```

## Idempotency and concurrency

Document and recipient creation use the shared 24-hour, user/operation-scoped
idempotency store. Repeating a key with the same canonical payload replays the
original result; a different payload returns `409 CONFLICT`. Domain writes,
audit events, and the completed idempotency response commit in one transaction.

Document replacement and recipient/signing-order changes use
`configurationVersion` to reject stale structural edits. Database uniqueness
is the final safeguard against concurrent attempts to create a second
document. GraphQL loaders batch document and recipient reads by envelope and
are scoped to one request.

## Validation and tests

Run from `server`:

```powershell
npm run db:validate
npm run typecheck
npm test
npm run build
```

Before deploying, inspect the pending Phase 2/3 migration SQL and run migrations
only against the intended isolated development database. The unique indexes require
at most one existing document per envelope, one template document per template,
and one signed output per job. Check these counts on the target first; do not
apply or reset migrations against production.
