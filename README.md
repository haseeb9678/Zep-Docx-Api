# Zep Docx Server

The Zep Docx server is a TypeScript API built with Express, Apollo GraphQL, Prisma, and PostgreSQL. It currently provides account authentication, user profile operations, email delivery, health checks, and server-side security and rate limiting.

Phase 2 adds authenticated PDF FileAsset operations and envelope metadata APIs using REST and GraphQL. Phase 3 adds one working document per envelope/template and owner-scoped recipient management through REST and GraphQL. Phase 4 adds validated document fields, normalized geometry, and atomic field batches. Phases 5–8 add immutable revisions, recipient signing, template management, signed-PDF finalization, and envelope activity.

## Current capabilities

- Cognito registration, login, email verification, password recovery and change, and application session revocation.
- Authenticated user profile queries and updates through GraphQL.
- Owner-scoped PDF upload, confirmation, download authorization, and cancellation APIs. Object storage remains disabled until configured.
- Idempotent envelope creation, owner-scoped envelope CRUD, cursor pagination, audit events, and optimistic concurrency for structural changes.
- Owner-scoped envelope document and recipient management, including replacement/removal safeguards, signing-order updates, bounded recipient counts, and request-scoped GraphQL batching.
- Owner-scoped field CRUD and atomic batch saves with type-aware JSON configuration validation, radio-group rules, structural-version checks, soft deletion, and historical field identity preservation.
- Phase 5 immutable revisions, envelope send/reissue/void operations, revision-recipient workflow state, secure signing sessions, encrypted transactional invitation outbox events, and a separate outbox worker.
- Restricted recipient signing with consent, assigned field values, verified signature-image uploads, revision-snapshot document access, and submission/approval operations.
- Cursor-paginated, owner-authorized envelope activity with event-specific metadata allowlists.
- Email delivery through the development console outbox or Resend.
- REST and GraphQL health endpoints, including a development-only monitoring dashboard.
- Request IDs, structured logging, security headers, CORS validation, API and login rate limits, and GraphQL operation limits.

## Technology

- Node.js 24 and TypeScript
- Express 5 and Apollo Server 5
- GraphQL
- Prisma 7 and PostgreSQL
- Zod and JOSE
- Pino and Vitest

## Local setup

Requirements are Node.js 24, npm, the AWS CLI and Session Manager Plugin, and the approved RDS development login.

From the repository root:

```powershell
cd server
npm install
if (-not (Test-Path .env)) {
  Copy-Item .env.example .env
}
```

Configure `.env` with:

| Variable | Purpose |
|---|---|
| `CLIENT_URL` | Primary frontend base URL and default browser origin |
| `CORS_ALLOWED_ORIGINS` | Comma-separated browser origins allowed to call REST and GraphQL |
| `DATABASE_URL` | Private RDS URL with the restricted `zep_docx_development` login from the example |
| `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID` | Existing Cognito pool and confidential app client |
| `COGNITO_CLIENT_SECRET`, `COGNITO_RATE_LIMIT_KEY` | Private values from the existing backend secret |
| `AWS_PROFILE` | Authorized local AWS profile for the Cognito confirmation lookup |

`PORT` is `7000` in `.env.example`. Select Amazon SES with `EMAIL_PROVIDER=ses`, `AWS_REGION`, and a verified `EMAIL_FROM`. Use `EMAIL_PROVIDER=console` for the local document email outbox. [SES setup and verification](./aws/README.md)

Cognito sends verification and recovery mail through the pool's SES configuration.

Object storage is disabled by default. For local S3 transfers, set `STORAGE_ENABLED=true`, `STORAGE_BUCKET`, and `AWS_REGION` against an approved private bucket. Use an authorized AWS CLI profile with the SDK credential chain. Lambda uses its execution role.

Document and recipient endpoints, version checks, idempotency, and evidence-retention behavior are documented in the [Phase 3 API guide](./docs/phase-three-apis.md).

Field types, configuration rules, REST/GraphQL examples, batch semantics, concurrency, and history preservation are documented in the [Phase 4 field API guide](./docs/phase-four-fields.md).
An importable Postman collection for the field endpoints is in [Zep-Dot-Phase-Four-Fields.postman_collection.json](./docs/postman/Zep-Dot-Phase-Four-Fields.postman_collection.json).
Phase 5 revision, invitation, outbox, void and expiration behavior is documented in [Phase 5 revisions guide](./docs/phase-five-revisions.md), with a [Phase 5 Postman collection](./docs/postman/Zep-Dot-Phase-Five-Revisions.postman_collection.json).

Keep `.env` and all credentials out of version control.

Local development temporarily shares the same private RDS database as AWS. Application writes from a workstation affect that database. After approval and provisioning of the development login, start `npm run db:tunnel` in one terminal. Keep the RDS hostname and port 5432 in the URL. The application routes the TCP socket to `127.0.0.1:15432` and checks the RDS certificate against the configured hostname and CA. In a second terminal run:

```powershell
npm run db:generate
npm run dev
```

The server listens at `http://localhost:7000` with the example configuration. Startup checks connectivity. Schema changes require a separate operator session. Automated tests use a mocked connection or an explicitly named disposable loopback database whose name ends in `_test`, `_ci`, or `_build`. See the [AWS database runbook](aws/README.md).

## Browser origins

Set `CORS_ALLOWED_ORIGINS` on the backend. Each entry is an exact scheme, host, and port. Restart the standalone server or roll out updated environment settings after changing the list. Omitting the variable allows the origin of `CLIENT_URL`. An empty or invalid explicit list fails startup.

```dotenv
# Local development
CORS_ALLOWED_ORIGINS=http://localhost:3000,http://localhost:4200,http://localhost:5173

# Isolated hosted testing
CORS_ALLOWED_ORIGINS=http://localhost:3000,http://localhost:4200,https://testing.example.com

# Production
CORS_ALLOWED_ORIGINS=https://app.example.com
```

Use one example per environment. Whitespace and duplicate origins are normalized. Origins can end in a single `/` and must be free of paths, queries, fragments, credentials, and wildcards. Use HTTPS in production and keep loopback addresses out of production unless explicitly approved for testing. Approved HTTP loopback entries may use `localhost`, `127.0.0.1`, or `[::1]`.

See the [browser integration examples and CORS troubleshooting](./docs/8-12-26/Zep-docx-API-Reference.md#browser-integration) and [legacy deployment guidance](./docs/legacy-vercel.md#frontend-origin-configuration).

## Available commands

| Command | Description |
|---|---|
| `npm run dev` | Start the development server with watch mode |
| `npm run build` | Generate Prisma Client and compile TypeScript |
| `npm start` | Start the compiled server |
| `npm run typecheck` | Type-check without emitting files |
| `npm test` | Run server tests |
| `npm run test:coverage` | Run tests with coverage |
| `npm run db:generate` | Generate Prisma Client |
| `npm run db:validate` | Validate the Prisma schema |
| `npm run db:status` | Check migration status |
| `npm run db:deploy` | Apply pending migrations |
| `npm run db:studio` | Open Prisma Studio |
| `npm run worker:outbox` | Process one bounded batch of signing-invitation outbox events |
| `npm run worker:outbox:watch` | Poll and process invitation events continuously (run as a separate worker process) |
| `npm run worker:pdf` | Process one bounded batch of PDF finalization jobs |
| `npm run worker:pdf:watch` | Poll and process PDF finalization jobs continuously (run as a separate worker process) |
| `npm run worker:workflow:watch` | Process PDF finalization and email delivery continuously in one background process |
| `npm run worker:pdf:reconcile` | Dry-run recovery report for stuck finalizing envelopes |
| `npm run email:preview` | Generate the email preview files |

## HTTP routes

| Method | Route | Description |
|---|---|---|
| `GET` | `/` | HTML API landing page |
| `GET` | `/health` | Health status |
| `GET` | `/health/dashboard` | Monitoring dashboard in development only |
| `POST` | `/api/v1/files/uploads` | Initialize a direct-to-storage PDF upload |
| `POST` | `/api/v1/files/:id/confirm` | Validate and promote a PDF upload |
| `GET` | `/api/v1/files/:id` | Read owned file metadata |
| `POST` | `/api/v1/files/:id/download` | Request a temporary download URL |
| `DELETE` | `/api/v1/files/:id/upload` | Cancel a pending upload |
| `POST` | `/api/v1/envelopes` | Create an idempotent draft envelope |
| `GET` | `/api/v1/envelopes` | List owned envelopes with cursor pagination |
| `GET` | `/api/v1/envelopes/:id` | Read an owned envelope |
| `PATCH` | `/api/v1/envelopes/:id` | Update allowed envelope fields |
| `DELETE` | `/api/v1/envelopes/:id` | Soft-delete an envelope and revoke active signing sessions |
| `POST` | `/api/v1/envelopes/:id/document` | Add or reactivate the envelope's single working document |
| `GET` | `/api/v1/envelopes/:id/document` | Read the current working document |
| `PATCH` | `/api/v1/envelopes/:id/document` | Update document metadata |
| `POST` | `/api/v1/envelopes/:id/document/replace` | Replace the source PDF using an expected configuration version |
| `DELETE` | `/api/v1/envelopes/:id/document` | Soft-remove the working document |
| `POST` | `/api/v1/envelopes/:id/recipients` | Add a recipient (requires `Idempotency-Key`) |
| `GET` | `/api/v1/envelopes/:id/recipients` | List active recipients |
| `GET` | `/api/v1/envelopes/:id/recipients/:recipientId` | Read an active recipient |
| `PATCH` | `/api/v1/envelopes/:id/recipients/:recipientId` | Update recipient configuration |
| `DELETE` | `/api/v1/envelopes/:id/recipients/:recipientId` | Soft-remove a recipient |
| `PATCH` | `/api/v1/envelopes/:id/recipients/order` | Update signing mode and required-recipient order |
| `POST` | `/api/v1/envelopes/:id/validate` | Validate complete working envelope configuration |
| `POST` | `/api/v1/envelopes/:id/send` | Create the initial immutable revision and queue invitations |
| `POST` | `/api/v1/envelopes/:id/reissue` | Create fresh revision and workflow state after material changes |
| `GET` | `/api/v1/envelopes/:id/revisions` | List immutable revisions |
| `GET` | `/api/v1/envelopes/:id/revisions/:revisionId` | Read revision snapshot and revision recipient workflow |
| `POST` | `/api/v1/envelopes/:id/recipients/:recipientId/resend` | Rotate and resend an eligible invitation |
| `POST` | `/api/v1/envelopes/:id/void` | Void an unfinished active revision |
| `GET` | `/api/v1/envelopes/:id/fields` | List active fields for the working document |
| `POST` | `/api/v1/envelopes/:id/fields` | Add a field (requires `Idempotency-Key`) |
| `GET` | `/api/v1/envelopes/:id/fields/:fieldId` | Read an active field |
| `PATCH` | `/api/v1/envelopes/:id/fields/:fieldId` | Patch one field configuration (last-write-wins) |
| `DELETE` | `/api/v1/envelopes/:id/fields/:fieldId` | Soft-delete a field |
| `PUT` | `/api/v1/envelopes/:id/fields/batch` | Atomically create/update/delete fields (requires `Idempotency-Key`) |
| `POST` | `/graphql` | GraphQL API |
| `GET`, `POST` | `/api/auth/*` | Cognito accounts and application sessions |

## GraphQL API

The GraphQL endpoint is `POST /graphql`. Queries include `health`, `me`, `myEnvelopes`, `envelope`, `document`, `recipients`, `recipient`, `fields`, `field`, and `fileAsset`. Mutations cover profile and business operations. Cognito account and session endpoints are documented in the [AWS runbook](aws/README.md).

Protected operations require an access token in the `Authorization: Bearer <accessToken>` header. Refresh tokens are sent in the HttpOnly cookie; do not put them in GraphQL variables. Phase 2 storage examples are in the [Phase 2 API and storage guide](./docs/phase-two-apis.md); document and recipient examples are in the [Phase 3 API guide](./docs/phase-three-apis.md); field examples are in the [Phase 4 field API guide](./docs/phase-four-fields.md). See the [authentication API testing guide](./docs/AUTH_API_TESTING.md) and [email delivery guide](./docs/EMAIL_DELIVERY_IMPLEMENTATION.md) for existing behavior.

## Database

The Prisma schema is in `prisma/schema.prisma`; migration history is in `prisma/migrations/`. It covers the existing authentication models plus the e-signature database foundation for envelopes, templates, documents, recipients, fields, revisions, file metadata, signing sessions, audit events, idempotency, PDF jobs, signed outputs, and the transactional outbox.

The database design, ERD, DBML, index rationale, lifecycle, and concurrency constraints are documented in [database-foundation.md](./docs/database-foundation.md) and [database-foundation.dbml](./docs/database-foundation.dbml). The feature guides describe storage, documents, recipients, fields, revisions, and [templates](./docs/phase-six-templates.md). All 24 approved Prisma migrations are applied to the shared private RDS database.
Phase 7 recipient signing is documented in [Phase 7 signing guide](./docs/phase-seven-signing.md). The backend is framework-independent; `dev-client` is only a replaceable Next.js sample.

## Source layout

```text
src/
  common/          Shared errors, guards, middleware, security, and utilities
  config/          Environment validation and logging
  graphql/         Apollo setup, context, schema, and resolvers
  infrastructure/  PostgreSQL, email, and object-storage providers
  modules/
    auth/          Cognito accounts and sessions
    health/        Health endpoints and monitoring
    home/          API landing page
    users/         User profile operations
    files/         FileAsset upload, verification, download, and cleanup
    envelopes/     Envelope CRUD, idempotency, pagination, and audit
    fields/        Field validation, transactional batch writes, and field APIs
prisma/
  migrations/
  schema.prisma
```
