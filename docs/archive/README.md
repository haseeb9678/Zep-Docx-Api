# Documentation archive

Historical records preserve earlier designs, examples, and release decisions. Use the [documentation index](../README.md) for current contracts. Older link targets that no longer exist are identified as historical paths.

## Moved records

| Original path under docs | Archive location |
| --- | --- |
| `phase-8.17-template-workflows.md` | [phase-8.17-template-workflows.md](implementation/phase-8.17-template-workflows.md) |
| `phase-eight-finalization.md` | [phase-eight-finalization.md](implementation/phase-eight-finalization.md) |
| `phase-five-revisions.md` | [phase-five-revisions.md](implementation/phase-five-revisions.md) |
| `phase-four-fields.md` | [phase-four-fields.md](implementation/phase-four-fields.md) |
| `phase-seven-signing.md` | [phase-seven-signing.md](implementation/phase-seven-signing.md) |
| `phase-six-templates.md` | [phase-six-templates.md](implementation/phase-six-templates.md) |
| `phase-three-apis.md` | [phase-three-apis.md](implementation/phase-three-apis.md) |
| `phase-two-apis.md` | [phase-two-apis.md](implementation/phase-two-apis.md) |
| `AUTH_API_TESTING.md` | [AUTH_API_TESTING.md](architecture/AUTH_API_TESTING.md) |
| `RATE_LIMITING_OVERVIEW.md` | [RATE_LIMITING_OVERVIEW.md](architecture/RATE_LIMITING_OVERVIEW.md) |
| `security-and-logging.md` | [security-and-logging.md](architecture/security-and-logging.md) |
| `EMAIL_DELIVERY_IMPLEMENTATION.md` | [EMAIL_DELIVERY_IMPLEMENTATION.md](operations/EMAIL_DELIVERY_IMPLEMENTATION.md) |
| `SES_EMAIL_INTEGRATION.md` | [SES_EMAIL_INTEGRATION.md](operations/SES_EMAIL_INTEGRATION.md) |
| `legacy-vercel.md` | [legacy-vercel.md](operations/legacy-vercel.md) |
| `worker-production-email-plan.md` | [worker-production-email-plan.md](operations/worker-production-email-plan.md) |
| `email/SES-Runtime-Diagnostics-Report.md` | [SES-Runtime-Diagnostics-Report.md](operations/SES-Runtime-Diagnostics-Report.md) |
| `database-foundation.md` | [database-foundation.md](database/database-foundation.md) |
| `database-foundation.dbml` | [database-foundation.dbml](database/database-foundation.dbml) |
| `8-12-26/Zep-docx-API-Reference.md` | [Zep-docx-API-Reference.md](8-12-26/Zep-docx-API-Reference.md) |
| `8-12-26/Zep-docx-GraphQL-Schema.graphql` | [Zep-docx-GraphQL-Schema.graphql](8-12-26/Zep-docx-GraphQL-Schema.graphql) |
| `11-12-26/Zep-docx-Admin-Panel-Phase-10.1.md` | [Zep-docx-Admin-Panel-Phase-10.1.md](11-12-26/Zep-docx-Admin-Panel-Phase-10.1.md) |
| `11-12-26/Zep-docx-Envelope-API-and-Angular-Integration-Guide.md` | [Zep-docx-Envelope-API-and-Angular-Integration-Guide.md](11-12-26/Zep-docx-Envelope-API-and-Angular-Integration-Guide.md) |
| `11-12-26/Zep-docx-Phase-10.2-User-Audit-Activity-and-Admin-Monitoring.md` | [Zep-docx-Phase-10.2-User-Audit-Activity-and-Admin-Monitoring.md](11-12-26/Zep-docx-Phase-10.2-User-Audit-Activity-and-Admin-Monitoring.md) |

The former fixture setup guide is now the [Postman guide](../api/postman.md).

## Consolidated topics

| Earlier material | Current reference |
| --- | --- |
| API phase guides and dated REST and GraphQL references | [REST](../api/rest.md), [GraphQL](../api/graphql.md), [Authentication](../api/authentication.md) |
| Foundation, rate limits, and logging | [Architecture](../architecture/system.md), [Database](../architecture/database.md), [Security](../architecture/security.md) |
| Document, field, template, revision, signing, and finalization phases | [Feature guides](../README.md#zep-docx-backend-documentation) |
| Delivery notes and readiness plans | [AWS deployment](../infrastructure/aws.md), [Email and workers](../infrastructure/email.md) |

## Superseded Postman exports

- `postman/Zep-Docx-Backend-Fixtures.postman_collection.json`
- `postman/Zep-Docx-Backend-Fixtures.postman_environment.json`
- `postman/Zep-Dot-Authentication.postman_collection.json`
- `postman/Zep-Dot-Local.postman_environment.json`
- `postman/Zep-Dot-Phase-8.17-Templates-Contacts.postman_collection.json`
- `postman/Zep-Dot-Phase-Five-Revisions.postman_collection.json`
- `postman/Zep-Dot-Phase-Four-Fields.postman_collection.json`
- `8-12-26/Zep-docx-GraphQL-API.postman_collection.json`
- `8-12-26/Zep-docx-Local.postman_environment.json`
- `8-12-26/Zep-docx-REST-API.postman_collection.json`

The Local and Production pairs hold the selected current requests. The old exports remain available in Git history. Historical GraphQL auth, OAuth callbacks, internal jobs, and payloads that no longer match the current API were excluded. The production collection retains applicable request definitions, with application writes disabled.

## Retained release evidence

- The RDS grant review and both SQL proposals remain in their original locations with the existing edits intact.
- The endpoint verification inventory remains in place as release evidence. The current routes are indexed in the REST reference.
- The original HTML for all 11 email previews remains in place.
