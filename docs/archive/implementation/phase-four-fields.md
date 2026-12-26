# Phase 4 document-field API

> Historical record. See the [current documentation](../../README.md) for supported contracts and operational guidance.

Phase 4 adds editable fields to the single working document on a draft
envelope. Field APIs are owner-scoped and available through REST and GraphQL.
The Prisma enum additions, structural version, and radio-group identifier are
in the additive migration
`20261204160000_phase_four_document_field_management`. It has not been applied;
the Phase 2 and 3 migrations remain pending as well. No migration or database
deployment was run for this work.

## Field configuration

The existing `TEXTAREA` and `ATTACHMENT` enum values remain supported. The
field types are `SIGNATURE`, `INITIALS`, `TEXT`, `FULL_NAME`, `EMAIL`,
`DATE_SIGNED`, `TEXTAREA`, `NUMBER`, `DATE`, `CHECKBOX`, `RADIO`, `DROPDOWN`,
and `ATTACHMENT`.

All fields require an active document page and an active `SIGNER` or
`APPROVER` recipient on the same envelope. `CC` recipients cannot own fields.
Coordinates are normalized from the rendered page's top-left: `x`, `y`,
`width`, and `height` are finite numbers in `[0,1]`, width and height are
positive, and the rectangle must remain within the page. The API accepts up to
six decimal places and also relies on the existing database bounds constraint.
Page numbers are one-based and cannot exceed the active PDF page count.

`configuration` is a bounded JSON object. Its maximum serialized size is
`MAX_FIELD_CONFIGURATION_BYTES` (default 16 KiB). Field labels and placeholders
are bounded by `MAX_FIELD_LABEL_LENGTH` and
`MAX_FIELD_PLACEHOLDER_LENGTH`.

| Type(s) | Configuration | Value source rules |
|---|---|---|
| `TEXT`, `TEXTAREA` | Optional `minLength`, `maxLength`, `pattern`, `prefilledValue` | `MANUAL` is editable; `PREFILLED` requires a type-valid value and `readOnly: true`. |
| `NUMBER` | Optional `minimum`, `maximum`, positive `step`, `prefilledValue` | Same manual/prefilled rule. |
| `DATE` | Optional ISO `minimum`, `maximum`, and `prefilledValue` | Same manual/prefilled rule. |
| `CHECKBOX` | Optional boolean `prefilledValue` | Same manual/prefilled rule. |
| `DROPDOWN` | `options`: 2 to `MAX_FIELD_OPTIONS` unique `{ "value", "label" }` entries; optional `prefilledValue` must match an option | Same manual/prefilled rule. |
| `RADIO` | `radioGroupId` plus an `optionValue` in configuration; prefilled groups may set a shared selected `prefilledValue` | Groups contain at least two unique values, belong to one recipient, and have a consistent `required` and value-source setting. Create a new group in one batch. |
| `FULL_NAME`, `EMAIL` | No custom configuration | `MANUAL` and editable; email values are validated when saved. |
| `DATE_SIGNED` | No custom configuration | `SYSTEM` and `readOnly: true` are required; the server records the timestamp on signing. |
| `SIGNATURE`, `INITIALS` | No custom configuration | `MANUAL` and editable. |
| `ATTACHMENT` | Optional `allowedMimeTypes` and `maxSizeBytes` | `MANUAL` and editable. |

Unknown configuration keys are rejected. Numeric bounds, option counts, MIME
types, and nested option keys are validated before persistence. Field mutations
are accepted only while the envelope is `DRAFT`.
Previously issued revision snapshots remain immutable. To change a legacy
`FULL_NAME` or `EMAIL` field from system-provided to recipient-entered, update
the working field configuration and issue a new revision.

## REST

All routes require `Authorization: Bearer <accessToken>` and are under
`/api/v1/envelopes`. Success uses the standard `{ success, message, data }`
response. Cross-owner, deleted, or nonexistent resources return `404`.

| Method | Path | Behavior |
|---|---|---|
| `GET` | `/:id/fields` | List active fields for the working document. |
| `GET` | `/:id/fields/:fieldId` | Read one active field. |
| `POST` | `/:id/fields` | Add one field; requires `Idempotency-Key`. |
| `PATCH` | `/:id/fields/:fieldId` | Patch one field's editable configuration. This is last-write-wins. |
| `DELETE` | `/:id/fields/:fieldId` | Soft-delete one field. |
| `PUT` | `/:id/fields/batch` | Atomically create, replace, or soft-delete fields; requires `Idempotency-Key`. |

The static `/fields/batch` route is registered before the dynamic `:fieldId`
route. The batch body includes the structural generation read by the client:

```json
{
  "expectedStructuralVersion": 3,
  "operations": [
    {
      "operation": "CREATE",
      "field": {
        "recipientId": "82c3d20e-f51f-4565-8529-6da4c145bc47",
        "type": "TEXT",
        "label": "Department",
        "pageNumber": 1,
        "x": 0.1,
        "y": 0.2,
        "width": 0.3,
        "height": 0.05,
        "required": true,
        "readOnly": false,
        "valueSource": "MANUAL"
      }
    },
    {
      "operation": "DELETE",
      "id": "d27f61a5-9091-4596-9d02-f7dd7728a9e3"
    }
  ]
}
```

Batch operations are limited by `MAX_FIELD_BATCH_OPERATIONS` (default 100).
`CREATE` takes a `field`, `UPDATE` takes a complete field replacement including
its `id`, and `DELETE` takes an `id`. A field can appear only once in a batch.
The response contains the changed active fields and current `structuralVersion`.
The transaction includes field rows, version increment, idempotency response,
and audit records; a rejected operation aborts the transaction.

`Idempotency-Key` must be reused for a retry of the same request and replaced
when the payload changes. Add and batch save responses are retained using the
shared 24-hour user/operation-scoped idempotency store.

## GraphQL

Queries: `fields(envelopeId)` and `field(envelopeId, fieldId)`.
`EnvelopeDocument.fields` is served through a request-scoped DataLoader.

Mutations: `addField`, `updateField`, `removeField`, and `saveFields`.
`addField` and `saveFields` require `idempotencyKey`. The GraphQL `JSON` scalar
is used for field configuration and the batch `operations` list; runtime
validation is the same as REST.

## Concurrency and retained evidence

Field writes lock the owning envelope row. Batch saves compare
`expectedStructuralVersion`, which increments when a document is attached,
replaced, or removed, and when recipient eligibility changes through an add,
role change, or removal. A mismatch returns `409 CONFLICT` before field writes.
Ordinary field edits do not use `configurationVersion` as a precondition:
single-field `PATCH` requests merge only supplied properties into the latest
locked row, and concurrent edits are serialized with the last committed edit
winning for properties written by both requests.

Changing a field's recipient soft-deletes the old field identity and creates a
new field ID. Field deletion and reassignment do not delete or update
`FieldValue` rows. Issued revision snapshots and submitted values are not
rewritten; the historical composite foreign keys continue to reference the
original field and recipient.

## Client save guidance

For canvas editing, keep geometry in normalized coordinates and validate page
dimensions in the client before sending. Debounce drag/resize updates (for
example, 250-500 ms) and submit a full batch on a deliberate save boundary.
Keep the same idempotency key only for retries of that exact batch. On a
structural-version conflict, reload the document and active recipients, then
reconcile the user's edits rather than retrying stale assignments blindly.

## Query and test notes

The active field list uses one bounded field select after the ownership check.
GraphQL document-field hydration batches by document in a request-scoped
DataLoader. Batch writes are deliberately bounded, but heterogeneous create,
update, delete, and audit work issues bounded per-row statements; no SQL
query-count or latency benchmark is claimed. Database-backed rollback and
concurrency testing requires the Phase 2-4 migrations and an isolated
development database and was not performed here.

Focused validation and mocked stale-structure tests run with `npm test`;
typechecking and the production build can be run with `npm run typecheck` and
`npm run build`. Review all pending migration SQL and confirm the target is an
isolated development database before applying anything.
