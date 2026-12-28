# System architecture

Zep docx manages preparation, approval, signing, and publication of PDF agreements. A TypeScript backend uses Express for HTTP, Apollo for GraphQL, Prisma for persistence, and PostgreSQL for the authoritative workflow state. The frontend consumes the same REST and GraphQL contracts whether Express runs locally or through the Lambda adapter.

| Component | Responsibility |
| --- | --- |
| API | Authenticate accounts and signing sessions, validate changes, and commit document state with corresponding audit and outbox records. |
| PostgreSQL | Hold workspace data, issued revisions, actor-attributed evidence, job leases, and artifact metadata. |
| Private S3 | Store temporary uploads, original PDFs, signature images, and finalized artifacts. Authorized API calls issue time-limited grants. |
| SQS and worker | Process durable email, file verification, and finalization jobs outside request transactions. |
| Cognito and SES | Cognito handles account identity and security codes. The document worker renders and sends transactional document email through SES when configured. |

An owner prepares an envelope against an immutable source PDF. Issuance freezes a revision and opens eligible recipient sessions. Recipient actions apply to that issued revision. The worker publishes final artifacts after the workflow completes. API clients use explicit status and artifact conditions to decide what to display.

[Database model](database.md) · [AWS topology](../infrastructure/aws.md) · [Workflow](../features/envelopes.md)
