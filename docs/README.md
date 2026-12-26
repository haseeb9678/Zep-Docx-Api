# Zep docx backend documentation

Start with the [system architecture](architecture/system.md) and [database model](architecture/database.md).

| Area | Reference |
| --- | --- |
| REST and GraphQL | [REST routes and examples](api/rest.md), [GraphQL operations](api/graphql.md) |
| Identity and access | [Authentication and authorization](api/authentication.md), [Security and logging](architecture/security.md) |
| Authoring | [Envelopes, recipients, documents, and fields](features/envelopes.md), [Templates and contacts](features/templates-contacts.md) |
| Execution | [Signing and revisions](features/signing-revisions.md), [Finalization and audit certificates](features/finalization.md) |
| Operations | [AWS infrastructure and deployment](infrastructure/aws.md), [Email delivery and worker](infrastructure/email.md) |
| API testing | [Postman setup](api/postman.md), [Local collection](postman/Local/Local.postman_collection.json), [Local environment](postman/Local/Local.postman_environment.json), [Production collection](postman/Production/Production.postman_collection.json), [Production environment](postman/Production/Production.postman_environment.json) |
| Visual assets | [Email preview index](infrastructure/email.md#email-previews) |
| Evidence | [Endpoint verification](api-release-endpoint-inventory.md), [RDS grant review](api-release-rds-grant-review.md), [Grant proposal](api-release-rds-grants.proposed.sql), [Live delta proposal](api-release-rds-live-delta.proposed.sql) |
| Historical records | [Archive and cleanup inventory](archive/README.md) |

The REST table follows the CDK route inventory. The GraphQL table follows the merged application schema. Deployment and release evidence describes the environment at the time recorded in each document.
