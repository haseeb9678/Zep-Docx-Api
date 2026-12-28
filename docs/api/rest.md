# REST API reference

Local base URL is `http://localhost:7000`. The AWS base URL is `https://1fvzusb0vd.execute-api.us-east-1.amazonaws.com/production`. Paths below are relative to the selected base.

## Request conventions

- Workspace operations under `/api/v1` require an account bearer token and ownership or role checks. Admin operations have separate role rules. Signing uses a recipient credential. Account routes under `/api/auth` use the [authentication contract](authentication.md).
- Successful resource handlers generally return `{ "success": true, "message": "...", "data": ... }`. Account auth endpoints return their own documented response shape. HTTP 204 responses have no body.
- Failures return `{ "success": false, "message": "...", "error": { "code": "..." } }` with optional `error.details`. A missing account token returns HTTP 401. Invalid payloads generally return HTTP 400. Ownership, role, version, or state checks can produce HTTP 403, 404, or 409. Rate limits return HTTP 429.
- Reuse the same idempotency key and body when retrying an uncertain write. Use the current configuration or structural version for operations that require one.
- API Gateway has explicit preflights and implicit REST HEAD coverage from the deployed inventory. Express enforces exact CORS origins and credentials. The deployed proxy fallback remains during route verification.

## Examples

`GET /api/v1/envelopes?first=10` returns a numeric `data.totalCount` for all non-deleted envelopes owned by the authenticated account that match the requested status/search filters. The count covers all matching pages, not just `data.items`; an empty match returns `0`. Cursor pagination does not reduce the total count.

A workspace envelope draft uses `POST /api/v1/envelopes` with the bearer token, JSON content type and an `Idempotency-Key`.

```json
{ "title": "Fixture agreement", "subject": "Fixture only", "signingMode": "SEQUENTIAL" }
```

Get a PDF upload grant with `POST /api/v1/files/uploads` and the bearer token. Match `sizeBytes` to the actual file and PUT the bytes with the response headers. Confirm the asset and wait for `READY` before attaching it.

```json
{ "filename": "fixture.pdf", "mimeType": "application/pdf", "sizeBytes": 2048, "purpose": "SOURCE_PDF" }
```

Exchange a disposable invitation with `POST /api/v1/signing/exchange` and a JSON `invitationToken`. Use the returned signing credential for the matching revision. See [signing and revisions](../features/signing-revisions.md).

## Route inventory

These are application methods from the [CDK inventory](../../aws/lib/production-api-routes.ts). `/graphql` is the [GraphQL HTTP transport](graphql.md). `/health/db` is the protected Lambda database probe. The local development landing page and dashboard are outside the production inventory.

| Path | HTTP methods |
| --- | --- |
| `/api/auth/change-password` | POST |
| `/api/auth/confirm-signup` | POST |
| `/api/auth/forgot-password` | POST |
| `/api/auth/identities` | GET |
| `/api/auth/login` | POST |
| `/api/auth/logout` | POST |
| `/api/auth/me` | GET |
| `/api/auth/refresh` | POST |
| `/api/auth/resend-confirmation` | POST |
| `/api/auth/reset-password` | POST |
| `/api/auth/respond-to-challenge` | POST |
| `/api/auth/revoke-session` | POST |
| `/api/auth/sessions` | GET |
| `/api/auth/signup` | POST |
| `/api/v1/admin/access` | GET |
| `/api/v1/admin/activity` | GET |
| `/api/v1/admin/audit-logs` | GET |
| `/api/v1/admin/sessions` | GET |
| `/api/v1/admin/users` | GET |
| `/api/v1/admin/users/{userId}` | GET |
| `/api/v1/admin/users/{userId}/activity` | GET |
| `/api/v1/admin/users/{userId}/activity/summary` | GET |
| `/api/v1/admin/users/{userId}/auth-identities` | GET |
| `/api/v1/admin/users/{userId}/sessions` | GET |
| `/api/v1/contacts` | GET, POST |
| `/api/v1/contacts/{id}` | DELETE, GET, PATCH |
| `/api/v1/envelopes` | GET, POST |
| `/api/v1/envelopes/{id}` | DELETE, GET, PATCH |
| `/api/v1/envelopes/{id}/document` | DELETE, GET, PATCH, POST |
| `/api/v1/envelopes/{id}/document/replace` | POST |
| `/api/v1/envelopes/{id}/fields` | GET, POST |
| `/api/v1/envelopes/{id}/fields/{fieldId}` | DELETE, GET, PATCH |
| `/api/v1/envelopes/{id}/fields/batch` | PUT |
| `/api/v1/envelopes/{id}/recipients` | GET, POST |
| `/api/v1/envelopes/{id}/recipients/{recipientId}` | DELETE, GET, PATCH |
| `/api/v1/envelopes/{id}/recipients/{recipientId}/resend` | POST |
| `/api/v1/envelopes/{id}/recipients/order` | PATCH |
| `/api/v1/envelopes/{id}/reissue` | POST |
| `/api/v1/envelopes/{id}/revisions` | GET |
| `/api/v1/envelopes/{id}/revisions/{revisionId}` | GET |
| `/api/v1/envelopes/{id}/revisions/{revisionId}/artifacts` | GET |
| `/api/v1/envelopes/{id}/revisions/{revisionId}/audit-certificate` | GET |
| `/api/v1/envelopes/{id}/revisions/{revisionId}/finalization` | GET |
| `/api/v1/envelopes/{id}/revisions/{revisionId}/finalization/retry` | POST |
| `/api/v1/envelopes/{id}/revisions/{revisionId}/signed-document` | GET |
| `/api/v1/envelopes/{id}/save-as-template` | POST |
| `/api/v1/envelopes/{id}/send` | POST |
| `/api/v1/envelopes/{id}/validate` | POST |
| `/api/v1/envelopes/{id}/void` | POST |
| `/api/v1/files/{id}` | GET |
| `/api/v1/files/{id}/confirm` | POST |
| `/api/v1/files/{id}/download` | POST |
| `/api/v1/files/{id}/upload` | DELETE |
| `/api/v1/files/uploads` | POST |
| `/api/v1/signing/approve` | POST |
| `/api/v1/signing/consent` | POST |
| `/api/v1/signing/context` | GET |
| `/api/v1/signing/decline` | POST |
| `/api/v1/signing/exchange` | POST |
| `/api/v1/signing/fields` | GET |
| `/api/v1/signing/fields/batch` | PATCH |
| `/api/v1/signing/session/end` | POST |
| `/api/v1/signing/signatures` | POST |
| `/api/v1/signing/submit` | POST |
| `/api/v1/signing/validate` | POST |
| `/api/v1/templates` | GET, POST |
| `/api/v1/templates/{id}` | DELETE, GET, PATCH |
| `/api/v1/templates/{id}/document` | PUT |
| `/api/v1/templates/{id}/duplicate` | POST |
| `/api/v1/templates/{id}/envelopes` | POST |
| `/api/v1/templates/{id}/fields/batch` | POST |
| `/api/v1/templates/{id}/preparation` | GET |
| `/api/v1/templates/{id}/recipients` | POST |
| `/api/v1/templates/{id}/recipients/{recipientId}` | DELETE, PATCH |
| `/api/v1/templates/{id}/recipients/order` | PUT |
| `/api/v1/templates/{id}/validate` | POST |
| `/graphql` | GET, POST |
| `/health` | GET |
| `/health/db` | GET |

Use the [Postman examples](postman.md) for request bodies and interpreted responses. The [verification inventory](../api-release-endpoint-inventory.md) is release evidence.
