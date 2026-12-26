# Zep Docx AWS API runbook

The existing stack uses a Node.js 24 x86_64 API Lambda behind Regional REST API `1fvzusb0vd`, plus a private Node.js 24 worker Lambda consuming the existing SQS queue. The deployed API base URL is `https://1fvzusb0vd.execute-api.us-east-1.amazonaws.com/production`. The sole API stage, `production`, proxies `ANY /` and `ANY /{proxy+}` and limits traffic to two requests per second with a burst of two. The release candidate mounts the workspace REST routes and the shared GraphQL schema with their existing authorization. Deployment requires review of the [runtime database grants](../docs/api-release-rds-grant-review.md). Both functions use a one-connection PostgreSQL pool per warm Lambda environment. Local Express uses the same health paths without the stage prefix.

## Account authentication

The Lambda uses Cognito pool `us-east-1_9SBrmq2dy` and its existing confidential app client. CDK reads the secret and rate-limiter key through the existing `zep-docx/dev/api` secret. The pool uses API-based sign-in and the VPC endpoint. Keep the pool free of hosted-login domains to preserve PrivateLink compatibility. Cognito sends verification and recovery email through its configured SES identity.

Account operations are under `/api/auth/` and include `signup`, `confirm-signup`, `resend-confirmation`, `login`, `respond-to-challenge`, `refresh`, `logout`, `forgot-password`, `reset-password`, `change-password`, `me`, `sessions`, `identities`, and `revoke-session`. Profile and workspace role are also available through authenticated GraphQL queries. Browser writes require JSON from an allowed origin. Refresh uses a Secure, HttpOnly cookie, and protected requests use a Cognito access token.

## Transactional email

Cognito uses a shared native security-code template for signup, email verification, and password recovery. The pool retains its verified SES sender. The business outbox uses four stored SES templates for invitations, reminders, completed agreements, and recipient action receipts. Completion notices link to the application’s authorized download flow.

From the server workspace, `npm run email:sync` shows the planned changes with the authorized AWS CLI profile. Add `-- --apply` to publish the exact changed templates and verify representative SES renders. `npm run email:preview` generates local previews. For local SES sending, use the verified address and existing configuration set `my-first-configuration-set`. SES acceptance is recorded separately from delivery.

Production document email requires a public HTTPS signing frontend origin.

From `zepdoc`, `npm.cmd start` proxies to local Express on port 7000 by default. Set `apiBaseUrl` to `/production` in the development runtime configuration to route the same browser client to AWS. The current live release exposes the scoped account and health API.

## Background jobs

Set `SQS_JOB_QUEUE_URL` to the stack's `JobsQueueUrl` in local Express and use the existing AWS CLI profile and RDS tunnel. The deployed worker consumes the shared queue, including jobs published by local Express. Avoid competing consumers on that queue. The PostgreSQL outbox reconciler runs once a minute on the worker through the existing EventBridge default bus.

The worker uses both private Lambda subnets. The SQS and SES PrivateLink interfaces use the existing HTTPS endpoint security group in `us-east-1b`. Apply the [scoped RDS grants](rds/background-jobs.sql) using the existing migration role before deploying the worker. Merge the [scoped deployment and runtime IAM statements](iam/background-jobs.statements.json) by Sid into the existing policies. The queue uses a 27-minute visibility timeout, five receives before redrive, and a 14-day dead-letter retention period.

The API release stages its own ZIP. The worker uses the existing CloudFormation S3 code reference pinned in `lib/background-jobs.ts`. Keep the pinned ZIP in the CDK bootstrap bucket. Review the diff for worker code, configuration, IAM, and event-source changes before proceeding.

The deployed worker still uses `https://localhost` and its SES simulator recipient policy. Its outbox checks will suppress real document email with that configuration. Production invitations and completion notices require a separately approved worker release before enabling end-to-end production signing.

For local signing tests, use `CLIENT_URL=http://localhost:4200` (or the existing `SIGNING_FRONTEND_URL` override) and the existing SQS queue. Local Express and the worker must use the same `INVITATION_ENCRYPTION_KEY` from the existing AWS secret. Set the CDK context `localDocumentEmailRecipients` to the approved mailboxes and apply the same recipients and stored template ARNs to the existing runtime boundary. Local Express records the revision authorization when the owner issues, reissues, or resends. The worker checks that authorization and its mailbox allowlist before sending. Use **Resend invitation** on an eligible recipient to recover an invitation suppressed before this change.

## Database and recovery

The existing private instance is `zep-doc-prod` and the database is `zep`. Run `npm run db:tunnel` from the server to open the existing SSM path through EC2. The read-only `aws/rds/inspect.mjs` inspector accepts the authorized login in `RDS_INSPECT_USER` and reads the existing protected pgpass file. `20261223120000_cognito_only_accounts` removes the obsolete local credential and token schema. Cognito refresh tokens are stored only as application session digests.

Deployment maps `RDS_DATABASE_URL` from the existing `zep-docx/dev/api` secret into `DATABASE_URL`. Lambda validates the configured private hostname, database, runtime login and bundled CA. The Lambda login has scoped access to profiles, identities, sessions, and the distributed rate limiter. Local development uses a separate login and the SSM tunnel, with the same column-level [rate limiter grant](rds/cognito-local-rate-limit.sql). Preserve previous secret versions and unrelated fields.

Use the operator-only `PRISMA_MIGRATION_URL` from an authorized host that can reach the actual RDS endpoint for TLS validation. Keep it out of application environment files. `prisma7.config.ts` blocks reset, schema pushes, database execution, and interactive database commands. Approved deployment or ledger resolution requires an explicit `PRISMA_ALLOW_RDS_MIGRATIONS=1`. Schema validation and client generation are offline. For recovery on an independently verified empty target, `rds/initialize.mjs` replays historical SQL in the verified dependency order, records original checksums, and compares the result with the Prisma schema. Its receipt allows a committed baseline to be resumed after an interrupted ledger step. Review any unexpected target state before using the initializer.

## Application storage

CDK configures the private, retained `zep-docx-prod-assets` bucket and an S3 gateway endpoint for both Lambda subnet route tables. The bucket uses SSE-S3, versioning, explicit frontend origins, and lifecycle rules for temporary data and incomplete multipart uploads. The `artifacts/` prefix requires create-only writes and blocks object deletion. The API and bucket CORS defaults include `https://zepdoc.amplify.app`, `http://localhost:4200`, and `http://localhost:3000`. Any reviewed override uses CDK context `frontendOrigins` as a comma-separated list with the public HTTPS origin first.

Before enabling Phase 07, append the approved statements to the existing Lambda permissions boundary and the CloudFormation execution role?s existing Stage02InspectDevelopmentLambdaVpc inline policy. Review the [scoped IAM statements](iam/application-storage.statements.json) and have the schema owner apply the scoped [runtime grants](rds/application-storage.sql). Enable profilePhotosEnabled in Angular once profile uploads and replacement are deployed.

## Verify the release

A phase is complete once the functionality is implemented, the scoped deployment succeeds, essential verification passes, confirmed obsolete resources and artifacts are removed, and AWS infrastructure and local configuration agree. Before cleanup, reconcile active stacks, pending change sets, database backups, and recovery references. Keep the deployed release, the last known working release, and one additional recovery release when available, plus any other referenced assets. Preserve the CDK bootstrap bucket and never select artifacts for deletion solely by age.

Run backend validation and CDK tests before synthesizing the existing stack with the exact reviewed Linux ZIP. Use the ZIP checksum and source manifest from the release record.

```powershell
npm.cmd run db:validate
npm.cmd run build
npm.cmd run typecheck
npm.cmd test
Push-Location aws
npm.cmd test
npm.cmd run synth -- --no-lookups -c "lambdaZip=$approvedZip"
Pop-Location
```

Use an absolute path for `$approvedZip`. Review the CDK template and create an unexecuted `UPDATE` change set. Confirm an in-place Lambda code update and preservation of REST API `1fvzusb0vd`, its single `production` stage and stage-scoped invocation permissions. Check the execution role, retained CloudWatch log groups, VPC, private subnets and application security group. Keep the legacy workflow disabled.

After execution of the reviewed change set, verify `GET /production/health`, the GraphQL health query at `POST /production/graphql`, and `GET /production/health/db` using authorized bearer-token input. Verify real signup, email confirmation, profile, refresh and logout with approved test inboxes. Check rejection of unauthorized database probes and protected account requests. Record actual stack resources and rollback status.

Current authorization and rollback evidence lives with the release records. Retain the IAM policies and rollback versions in the existing account. The [legacy Vercel plan](../docs/legacy-vercel.md) covers retirement after AWS and traffic approval.
