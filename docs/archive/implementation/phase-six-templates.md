# Phase 6: templates and frontend integration

> Historical record. See the [current documentation](../../README.md) for supported contracts and operational guidance.

See [Phase 8.17 template workflows and contacts](phase-8.17-template-workflows.md) for the preparation and recipient mapping APIs.

## Frontend independence

The backend exposes framework-neutral REST and GraphQL contracts. The Next.js
application in `dev-client/` is a sample development client, not a required
runtime dependency. It is replaceable and can be migrated to Angular, React,
Vue, or a native client without changing backend identities, transactions,
snapshot semantics, signing tokens, or storage authorization.

The sample client uses `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_GRAPHQL_URL`.
Those values are public browser settings only. The backend never imports or
depends on Next.js packages or routes.

## API inventory

Working in the sample client:

- Existing login, signup, refresh, logout, profile, session, and identity APIs.
- Real envelope list and create-draft operations.
- Real template list and create-draft operations.
- Centralized GraphQL authorization, refresh, timeout, GraphQL-error, and
  idempotency-header handling.

Still preview or backend-only:

- PDF upload and attachment UI.
- Envelope recipient and field editor UI.
- Envelope send/reissue/void UI.
- Template document, recipient-role, field, and batch editor UI.
- Revision-history UI.
- Documents library.

Backend Phase 6 operations include template CRUD, validation, duplication,
save-envelope-as-template, create-envelope-from-template, REST compatibility,
audit, idempotency, and GraphQL operations. Recipient-role and field APIs are
intentionally owner-scoped and remain separate from public signing APIs.

## Template architecture

Templates reuse the existing `Template`, `TemplateDocument`,
`TemplateRecipient`, and `TemplateField` models. The additive migrations add
template configuration and structural versions, soft deletion, and template
field radio-group support.

`ACTIVE` is the ready template lifecycle state. `DRAFT` is incomplete and
`ARCHIVED` is not available for creating new envelopes. Generated envelopes
reference the same immutable source `FileAsset` but receive independent
document, recipient, and field IDs.

Saving an envelope as a template does not copy submitted values or recipient
personal details. Prefilled configuration values are removed from the reusable
template copy.
