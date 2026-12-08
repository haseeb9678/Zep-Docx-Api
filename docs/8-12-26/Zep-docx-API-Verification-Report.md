# Zep docx API verification report

## Counts

- 67 registered HTTP endpoints outside the GraphQL transport, including HTML, OAuth and the internal cron; one dashboard is development-only.
- 29 business queries and 55 business mutations. The SDL exposes an additional _empty placeholder on each root type.
- 24 REST workflow requests and 24 GraphQL workflow requests, each including two direct-storage requests. The folders use 18 and 18 distinct backend operations respectively, excluding the separate five-request shared authentication folder.

## Evidence

| Level | Evidence |
|---|---|
| SOURCE_VERIFIED | Route mount/handler inventory; source-merged SDL with equivalent compiled SDL; samples derived from controllers, projectors, validators and services. |
| TEST_VERIFIED | 111 GraphQL request documents parsed, validated and variables coerced against the merged schema using synthetic fixtures. 83 positive request bodies passed actual exported Zod schemas; 12 intentionally malformed bodies failed as expected. 270 Postman scripts syntax-checked. |
| RUNTIME_VERIFIED | See public probe results below. |
| UNVERIFIED | Import and execution in the Postman desktop client, authorized integration flow, direct object-storage transfer, live invitation delivery and real signing/publishing were not exercised for this task. Example responses are synthetic and representative. |

## Sources reviewed

- Root AGENTS.md, server README, Express/Apollo bootstrap, GraphQL context, auth/OAuth, guards, response normalization, operation limits, idempotency, Prisma definitions and background workers.
- Registered routers: [server/src/modules/envelopes/envelope.routes.ts](../../src/modules/envelopes/envelope.routes.ts) · [server/src/modules/files/file.routes.ts](../../src/modules/files/file.routes.ts) · [server/src/modules/templates/template.routes.ts](../../src/modules/templates/template.routes.ts) · [server/src/modules/signing/signing.routes.ts](../../src/modules/signing/signing.routes.ts) · [server/src/modules/auth/auth.routes.ts](../../src/modules/auth/auth.routes.ts) · [server/src/modules/health/health.routes.ts](../../src/modules/health/health.routes.ts) · [server/src/modules/home/home.routes.ts](../../src/modules/home/home.routes.ts) · [server/src/modules/outbox/outbox-cron.routes.ts](../../src/modules/outbox/outbox-cron.routes.ts)
- GraphQL source modules: [server/src/modules/health/health.schema.ts](../../src/modules/health/health.schema.ts) · [server/src/modules/users/user.schema.ts](../../src/modules/users/user.schema.ts) · [server/src/modules/auth/auth.schema.ts](../../src/modules/auth/auth.schema.ts) · [server/src/modules/files/file.schema.ts](../../src/modules/files/file.schema.ts) · [server/src/modules/envelopes/envelope.schema.ts](../../src/modules/envelopes/envelope.schema.ts) · [server/src/modules/documents/document.schema.ts](../../src/modules/documents/document.schema.ts) · [server/src/modules/recipients/recipient.schema.ts](../../src/modules/recipients/recipient.schema.ts) · [server/src/modules/fields/field.schema.ts](../../src/modules/fields/field.schema.ts) · [server/src/modules/revisions/revision.schema.ts](../../src/modules/revisions/revision.schema.ts) · [server/src/modules/templates/template.schema.ts](../../src/modules/templates/template.schema.ts) · [server/src/modules/signing/signing.schema.ts](../../src/modules/signing/signing.schema.ts) · [server/src/modules/finalization/finalization.schema.ts](../../src/modules/finalization/finalization.schema.ts) · [server/src/modules/activity/activity.schema.ts](../../src/modules/activity/activity.schema.ts)
- Controllers: [server/src/modules/finalization/finalization.controller.ts](../../src/modules/finalization/finalization.controller.ts) · [server/src/modules/envelopes/envelope-template.controller.ts](../../src/modules/envelopes/envelope-template.controller.ts) · [server/src/modules/revisions/revision.controller.ts](../../src/modules/revisions/revision.controller.ts) · [server/src/modules/fields/field.controller.ts](../../src/modules/fields/field.controller.ts) · [server/src/modules/documents/document.controller.ts](../../src/modules/documents/document.controller.ts) · [server/src/modules/recipients/recipient.controller.ts](../../src/modules/recipients/recipient.controller.ts) · [server/src/modules/envelopes/envelope.controller.ts](../../src/modules/envelopes/envelope.controller.ts) · [server/src/modules/files/file.controller.ts](../../src/modules/files/file.controller.ts) · [server/src/modules/templates/template.controller.ts](../../src/modules/templates/template.controller.ts) · [server/src/modules/signing/signing.controller.ts](../../src/modules/signing/signing.controller.ts). Operation-level validators, business services and tests are linked in the main reference.
- Existing authentication and Phase Four/Five Postman collections, project architecture documentation, and frontend file, field batch, revision and signing service calls.

## Capabilities and implementation differences

- Email/password auth is GraphQL-only. REST also depends on GraphQL for recipient upload authorization and completion-link APIs. REST and GraphQL reuse shared resource and workflow services.
- REST envelope listing exposes first, after, status and search. GraphQL additionally exposes sort, createdFrom, createdBefore and includeTotal.
- The frontend consumes GraphQL requiredHeaders as name/value items and submits those headers to storage. REST upload init preserves the storage provider’s header object. The frontend sends both structuralVersion and an idempotency argument for atomic field saves.
- REST signing uses X-Signing-Credential for its GETs; the cross-origin allow-header list does not include that header. The sample browser client uses GraphQL signing credentials.
- Exported REST integrity handler exists in source without a registered route. Document integrity verification is available through GraphQL.
- No standalone envelope duplication, creator add-self route, batch recipient add, reminder/configuration endpoint, persisted review status, dedicated document status enum, or recipient attachment submission workflow.

## Tests and probe results

- **TEST_VERIFIED — backend tests:** `npm.cmd test` passed all **125 tests across 38 files**. Relevant suites covered Express/Apollo health and authentication, auth validation and login limits, file/storage validation and services, envelope validation/list/write behavior, documents, recipients, fields and the revision preview. Signing evidence, PDF worker, finalization policy/service, and outbox cron/worker suites also passed.
- **TEST_VERIFIED — route and response coverage:** The documented list matched all **67** handlers exposed by the compiled Express app in development. All **84** representative GraphQL business responses serialized successfully when executed against the merged schema with synthetic root values. This checks output shape and enum serialization without executing business mutations.
- **TEST_VERIFIED — artifact format:** Both collections passed the published Postman Collection v2.1 schema. The environment and both collections parsed as JSON. All relative source links resolve in the workspace. Desktop import/execution was outside this verification run.
- **RUNTIME_VERIFIED — public read-only probes:** On December 8, 2026, `GET http://localhost:5000/health` and `POST http://localhost:5000/graphql` with `query PublicHealth { health { success message } }` both returned HTTP 200 and a true success value. Neither probe authorized a workflow mutation or accessed a private record.
- **Data and source boundaries:** No application source changes, database writes, migrations, resets, object-storage uploads, invitations or outgoing email were performed for this documentation task. No environment credentials or live tokens are included in the files.

