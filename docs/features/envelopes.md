# Envelopes, recipients, and fields

Create a draft, upload and verify a PDF, attach the source asset, add recipients, and configure fields. Before issuing a revision, use the envelope validation operation and read the current configuration version. Supply an idempotency key for creation, field batches, and issuance where required.

| Step | REST operations |
| --- | --- |
| Draft | `POST /api/v1/envelopes`, then `GET` or `PATCH /api/v1/envelopes/{id}` |
| Upload | `POST /api/v1/files/uploads`, binary PUT to the returned grant, and `POST /api/v1/files/{id}/confirm` |
| Attach | Once the asset is `READY`, `POST /api/v1/envelopes/{id}/document` with `assetId` and `name` |
| Recipients | `POST /api/v1/envelopes/{id}/recipients` with `name`, `email`, and `role`; update signing order under `/recipients/order` |
| Fields | Use `/fields` for individual changes and `PUT /fields/batch` with `expectedStructuralVersion` for atomic batches |
| Issue | `POST /api/v1/envelopes/{id}/validate`, then `POST /api/v1/envelopes/{id}/send` with `expectedConfigurationVersion` |

Signer, approver, and CC recipients have different participation rules. Sequential mode invites the next eligible participant after the current step completes. Parallel mode can invite required participants together. CC recipients are outside required signing order.

Field placement is normalized to page bounds. The backend validates recipient assignment, field type, and version. Draft changes never rewrite the source PDF or a historical revision. Retry uncertain idempotent writes with the same key and payload. Refresh and reapply after a structural conflict.

[REST examples](../api/rest.md) · [Signing and revisions](signing-revisions.md)
