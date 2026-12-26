# Phase 8.17 template workflows and contacts

> Historical record. See the [current documentation](../../README.md) for supported contracts and operational guidance.

The API is independent of the sample Next.js client. REST endpoints use the existing authenticated `/api/v1` prefix and response envelope. GraphQL uses `POST /graphql` with the same bearer token and business rules. Use the existing upload flow to request an upload, PUT the PDF to the temporary presigned URL, and confirm it. Use the existing authenticated file download operation to preview the immutable verified source.

## Templates

The [Phase 6 template documentation](phase-six-templates.md) covers the existing lifecycle, duplicate, save-envelope-as-template and conversion operations. The Phase 8.17 [Postman collection](../../postman/Local/Local.postman_collection.json) includes working request shapes and variables for both transports.

| REST under `/api/v1/templates` | GraphQL | Behavior |
| --- | --- | --- |
| `GET /` | `myTemplates` | Supports `status`, `search`, `first`, `after` and `sort` (`NEWEST` or `OLDEST`, by creation date). List items include `recipientCount`. Reset the cursor when filters or sort change. |
| `GET /:id/preparation` | `templatePreparation(id)` | Returns `template`, `document`, `recipients` and `fields` in one versioned preparation view. Uses short-lived file access through the existing file API. |
| `PUT /:id/document` | `attachTemplateDocument(id, sourceAssetId)` | Body `{ "sourceAssetId": "UUID" }`. Requires a verified owner-owned PDF. A template has one source. Remove active fields before replacing it. |
| `POST /:id/recipients` | `addTemplateRecipient(id, input)` | Body `{ "roleName": "Employee", "role": "SIGNER" }`. Supports `SIGNER`, `APPROVER`, and `CC`. Optional `signingOrder`, `colorIndex`, `defaultName`, and `defaultEmail` preserve compatibility with existing preparation data. |
| `PATCH /:id/recipients/:recipientId` | `updateTemplateRecipient(id, recipientId, input)` | Update any supplied placeholder properties. Resolve assigned fields before changing a role to CC. |
| `PUT /:id/recipients/order` | `reorderTemplateRecipients(id, recipientIds)` | Body `{ "recipientIds": ["UUID", "UUID"] }`. Supply every active signer and approver once. The server persists contiguous order starting at 1. |
| `DELETE /:id/recipients/:recipientId` | `removeTemplateRecipient(id, recipientId, input)` | Supply `{ "reassignTo": "UUID" }` or `{ "clearAssignedFields": true }` when the placeholder owns fields. Reassignment requires a different active signer or approver in the same template. REST returns 204. |
| `POST /:id/fields/batch` | `saveTemplateFields(id, input, idempotencyKey)` | Uses the existing field batch input and returns `{ structuralVersion, configurationVersion, fields }`. In template input and output, `recipientId` is the placeholder ID. |
| `POST /:id/validate` | `validateTemplate(id)` | Returns validity, issue codes, configuration and structural versions. |
| `PATCH /:id` | `updateTemplate(id, input)` | Set `status: "ACTIVE"` with the validated `expectedConfigurationVersion`. The server revalidates before making the template reusable. Save as `DRAFT` for incomplete work. Archive to prevent use. |
| `POST /:id/envelopes` | `createEnvelopeFromTemplate(templateId, input, idempotencyKey)` | Creates one independent draft, returns `{ envelopeId, configurationVersion }`. |

A batch uses `expectedStructuralVersion` from the preparation response. Operations are `CREATE` with an optional client-generated UUID and a full `field`, `UPDATE` with the full `field` including its `id`, or `DELETE` with the field `id`. Existing field validation applies. A draft may have incomplete radio groups while being prepared. Reuse requires valid normalized geometry, a verified PDF, valid field owners, a required signature per signer, valid radio groups and contiguous required-recipient order in sequential mode. Flush pending batches before validation and refresh preparation after an acknowledged structural conflict.

### Conversion request

Submit actual recipient data after displaying the preparation snapshot. Supply every signer and approver once. CC placeholders can be omitted. Recipient email repetition follows the existing envelope behavior. The optional `contactId` validates the contact against the authenticated user's address book. The supplied name and email are copied into the new recipient records.

```json
{
  "expectedConfigurationVersion": 8,
  "title": "Employment Agreement for Ahmed Khan",
  "recipientAssignments": [
    {
      "templateRecipientId": "10000000-0000-4000-8000-000000000003",
      "contactId": "10000000-0000-4000-8000-000000000009",
      "name": "Ahmed Khan",
      "email": "ahmed@example.test"
    }
  ]
}
```

REST returns HTTP 201 with the result in `data`. GraphQL returns it in `data.createEnvelopeFromTemplate`. Open the returned draft for preparation. Issue it using the existing explicit send flow. The conversion transaction records the template ID and configuration version in its audit event. The copied recipients, fields, draft settings, and document row belong to the new envelope. The template and envelope refer to the same immutable source asset. Workflow state and signing evidence originate from each envelope's own issue cycle.

Use the same idempotency key and request body to retry uncertain requests. REST uses `Idempotency-Key`. GraphQL uses its operation argument. The existing retention is 24 hours. A changed payload with the same completed key fails with conflict. Use a fresh key for a deliberate new conversion. Inaccessible resources or contacts return 404, missing and unknown mappings are invalid input, unavailable or stale templates return 409, and a failed readiness check returns 422. A duplicate mapping fails input validation.

## Contacts

| REST under `/api/v1/contacts` | GraphQL | Behavior |
| --- | --- | --- |
| `POST /` | `createContact(input)` | Requires `firstName` and `email`. Optional `lastName`, `phone`, `company`, `jobTitle`, and `notes`. |
| `GET /:id` | `contact(id)` | Read an owned contact. |
| `GET /` | `myContacts` | `search`, `first` (1–50), `after`, and `sort` (`NAME` by first name, or `RECENT` by most recently updated). Returns `{ items, pageInfo: { hasNextPage, endCursor } }`. |
| `PATCH /:id` | `updateContact(id, input)` | Send only changes. Null or an empty string clears optional text fields. |
| `DELETE /:id` | `deleteContact(id)` | Delete an owned contact. REST returns 204. |

Name, email and company search is case insensitive. Each term matches at least one searchable field. Send the returned cursor with the same search and sort parameters. Contact email is trimmed and lowercased, with uniqueness enforced by owner and normalized email. A duplicate returns 409. Missing or cross-owner contacts return 404. Recipient records store copies, so subsequent contact updates or deletions have no effect on envelopes. Public signing APIs have no contact access.

## Recipient colors and database changes

The `colorIndex` values 0–7 represent blue, green, purple, orange, pink, teal, indigo and amber. Read the token on placeholders and envelope recipients. Use `colorIndex` in existing envelope add and update recipient operations. A color-only envelope change can omit `expectedConfigurationVersion` and leaves the envelope configuration and issued signing state intact. An identity or role change still requires it. Existing null values use a stable client fallback calculated as the last byte of the recipient UUID modulo 8. Template conversion saves that fallback on the new recipient when a legacy placeholder has no persisted color.

Migration `20261210160000_template_recipient_colors_and_contacts` creates the owner-scoped contacts table and indexes and adds nullable, checked color columns to existing recipient tables. There are no recipient-to-contact foreign keys, and template provenance uses the existing envelope relation and audit metadata. The source-asset relationships are unchanged. Apply the reviewed migration to an authorized environment before enabling the application changes there. Run the normal Prisma migration status and deployment workflow. If prior migration history or a shadow database issue blocks the workflow, investigate that history before proceeding.

## Acceptance verification on an approved test environment

1. Create an Employment Agreement draft, upload one PDF and add Employee, HR Manager and Director. Add required signature fields for each. Reopen the editor and verify colors and layout, then activate the template.
2. Create three contacts and convert the template. Retry the identical request with the same key and confirm both responses identify the same draft. Check recipients, order, colors, fields and immutable source. Edit this draft and reopen the template to confirm independence.
3. Use test email and signing identities, issue the draft, complete signing and verify the resulting signed PDF and audit certificate. Reuse the template with different recipients and compare the previous signed artifact and audit trail.
4. Create, prepare and issue a regular envelope using the same approved test infrastructure to verify the existing entry point.
