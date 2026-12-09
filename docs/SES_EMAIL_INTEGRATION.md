# Amazon SES transactional email

## Implementation and existing workflows

The shared email service renders HTML and plain text and passes the result to the selected provider. The PostgreSQL transactional outbox stores account email jobs and signing invitations with encrypted token payloads. It also stores recipient-action and envelope-finalization events. The local worker and signed QStash callbacks use the same claim and processing functions. QStash reconciliation rediscovers due work. Existing audit events record acceptance for signing notifications.

- **Account email** covers verification links and codes, forgot-password and password-reset links and codes, password-change confirmations, welcome emails, and new-device sign-in notifications. SES queues account emails in the existing transaction with either job provider. The worker checks token eligibility and expiry before sending.
- **Signing email** covers initial invitations, sequential invitations, manually resent invitations, recipient signed/approved receipts, and creator notifications. The existing resend operation serves as the manual reminder. The repository has no scheduled reminder workflow.
- **Completed document email** sends the existing recipient-scoped secure link to eligible signers, CCs, and creators. The link, scope, expiration, and PDF finalization checks are unchanged. No existing transactional workflow attaches a file. The SES adapter supports binary attachments for callers that supply them and enforces a conservative estimate of the 40 MB encoded message limit. [SES attachments](https://docs.aws.amazon.com/ses/latest/dg/attachments.html)
- **Newsletter subscription** uses the existing Resend Contacts integration. It can use `NEWSLETTER_RESEND_API_KEY` independently of transactional email provider selection.

### Changed files

| Files | Change |
| --- | --- |
| `package.json`, `package-lock.json` | SES SDK wiring, Vercel OIDC dependency, smoke command |
| `.env.example`, local `.env` | Shared provider selector, documented options, and SES settings at the bottom. The local file is gitignored. |
| `src/config/env.ts`, `src/infrastructure/email/email.address.ts` | Zod provider configuration and shared email header validation |
| `src/infrastructure/email/ses.provider.ts` | Reusable SES v2 adapter, MIME display names, message validation, and failure classification |
| `src/infrastructure/email/email.service.ts`, `email.types.ts`, `email.provider.error.ts`, `resend.provider.ts` | Provider selection, safe failure metadata, attachment contract, and Resend support |
| `src/modules/auth/account-email.ts`, `src/workers/outbox.worker.ts` | Local SES account staging, outbox send guards, retries, and provider receipts |
| `src/infrastructure/email/ses.provider.test.ts`, `src/modules/auth/account-email.test.ts`, `src/workers/outbox.worker.test.ts` | Mocked adapter and worker regression coverage |
| `src/scripts/smoke-ses.ts` | Explicit synthetic SES send |
| `README.md`, `docs/EMAIL_DELIVERY_IMPLEMENTATION.md`, this guide | Configuration and operations documentation |

`@aws-sdk/client-sesv2` resolved to `3.1187.0` and was already present in the working dependency files when implementation began. The implementation adds `@vercel/oidc-aws-credentials-provider` at `3.3.24`. No Prisma schema, migration, or API schema change is required.

## Environment configuration

| Variable | Purpose |
| --- | --- |
| `EMAIL_PROVIDER=ses` | Selects SES. Takes precedence over the legacy `EMAIL_DELIVERY_MODE` setting. |
| `AWS_REGION=ap-southeast-2` | Required for SES. Use the AWS region of the sender identity. |
| `EMAIL_FROM` | Required for SES. Use a bare verified address. |
| `EMAIL_FROM_NAME` | Optional display name, for example `Zep docx`. |
| `EMAIL_REPLY_TO` | Optional bare reply-to address. |
| `EMAIL_TIMEOUT_MS` | Existing provider deadline. Defaults to 10,000 ms. |
| `SES_CONFIGURATION_SET` | Optional name of an existing SES configuration set in the configured region. |
| `SES_VERCEL_ROLE_ARN` | Optional Vercel OIDC role. With this setting absent, the SES client uses the AWS SDK default credential provider chain. |
| `AWS_PROFILE` | Local named AWS CLI profile. Set it in `server/.env` or in the PowerShell session that launches the API and worker. Leave it unset on hosted runtimes. |

Resend rollback uses `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, and a valid `EMAIL_FROM` supported by Resend. Console mode is available for development and automated testing and writes messages to the gitignored local outbox. `EMAIL_PROVIDER=none` disables sending. Production rejects console mode. The runtime selects one provider at startup.

Use the same stable `INVITATION_ENCRYPTION_KEY` for the API and workers. Set the existing QStash variables when `JOB_PROVIDER=qstash`. With `JOB_PROVIDER=local`, run an outbox worker alongside the API. [QStash deployment configuration](phase-8.16-qstash.md)

## Acceptance, retries, and security

The SES adapter sends one `SendEmailCommand` per attempt with the reused `SESv2Client`. It uses UTF-8 for the subject and both body formats. It validates mailboxes, blocks control characters in headers, quotes or MIME-encodes display names, and keeps provider error bodies and credentials out of logs. Signing and reset token rendering and storage retain the existing protections. SES acceptance persists its `MessageId` in account or invitation outbox metadata and in signing audit metadata where applicable.

For SES warnings, `category` and `retryable` show how the worker will handle the result. `awsExceptionName`, `awsRequestId`, and `statusCode` appear when available. `errorMessage` is a fixed, sanitized summary. `awsRegion` and `credentialMethod` describe the configured region and the credential source indicated by the runtime settings. They do not prove which identity AWS authenticated.

With local jobs, email outcome logs appear in the worker terminal. The API queues the job and returns. The worker logs provider acceptance with the message ID, failed jobs with the safe failure category, retries with their next attempt time, and jobs skipped because their email is no longer eligible. The job ID links the log to the outbox row. With QStash, look in the application logs for the signed job callback. Acceptance confirms submission to the provider.

- `credentials` means the SDK could not resolve or authenticate credentials. For local use, check that the API and worker see `AWS_PROFILE` and can access the same profile as the CLI. Passing `--profile` to a CLI command only selects the profile for that command. [AWS SDK credential resolution](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/setting-credentials-node.html)
- If a production warning reports `credentialMethod: aws_profile`, remove the local `AWS_PROFILE` setting from the deployment and redeploy with its server-side AWS credential provider. The SES client uses the deployed environment key pair when both keys and a profile are set in production. An explicit `SES_VERCEL_ROLE_ARN` selects Vercel OIDC. Jobs that already failed remain terminal.
- `aws_access_denied` means AWS rejected authorization. Use the logged request ID to correlate the rejection and check the runtime role and sender policy.
- `invalid_configuration`, `unverified_sender`, and `unverified_recipient` identify SES configuration or verification failures. AWS messages that do not identify the failed party reliably use `unverified_identity`.
- `throttled` and `preconnect_failure` are retryable. A timeout, connection reset, or server error can leave acceptance unknown. The worker retains its existing replay safeguards.

| Outcome | Outbox handling |
| --- | --- |
| Pending | The message is queued or waiting for its next attempt. |
| SES accepted | Record `MessageId` and mark successful processing for the relevant job or recipient. This state represents SES acceptance. |
| Invalid message or unverified identity | Fail the affected job or target without retrying that rejection. |
| Missing credentials, access denied, paused sending, or invalid configuration | Fail the job and log a safe category. Restore the configuration before issuing a new send. |
| Rate throttling or a proven pre-connection failure | Retry through the durable outbox with capped exponential backoff and jitter. SES SDK retries are disabled. |
| Daily quota rejected | Defer the next attempt by one hour plus jitter, subject to the existing attempt limit and token validity. |
| Timeout, reset, SES 5xx, empty receipt, or interrupted send | Treat acceptance as unknown and suppress automatic replay of the affected send. Other completion recipients can continue. Review available evidence before issuing a new email. |
| Delivered, bounced, or complained | Available from SES event publishing after production setup. The application currently records acceptance and outbox failure. |

The worker uses an atomic lease and writes an in-flight marker in the existing outbox payload before dispatch. If a worker disappears after that write, a later worker will skip the marked send. This can suppress an email when a process exits just before making the request. SES provides no native request idempotency. Persisted target checkpoints and the marker reduce duplicates without promising exactly-once delivery. [AWS guidance on ambiguous send results](https://docs.aws.amazon.com/ses/latest/dg/troubleshoot-error-messages.html)

SES enforces account and region sending quotas. Operators can tune local worker concurrency and existing QStash flow controls for their volume. The integration backs off on quota responses and pauses remaining fan-out targets after a retryable SES rejection. There is no shared rate limiter across worker instances. In the sandbox, send only to verified test recipients and account for the AWS limits of one message per second and 200 messages per 24 hours. [SES sandbox quotas](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html)

## Local verification

Run from `server`. The SES tests mock the SDK and use synthetic content.

```powershell
$env:NODE_ENV = "test"
$env:EMAIL_PROVIDER = "console"
npm.cmd test
npm.cmd run typecheck
npm.cmd run build
```

Use `npm.cmd run email:diagnose` to compare effective runtime settings and `npm.cmd run email:outbox:inspect` to check eligible jobs without changing the database. The live runbook includes the standalone SDK, adapter and service smoke stages. [SES runtime diagnostics report](email/SES-Runtime-Diagnostics-Report.md)

After approval for live testing, open a PowerShell session in `server`, set `EMAIL_PROVIDER=ses` and the verified sender in the local environment, and invoke the single-message smoke command. Use a verified test recipient and replace the example argument before running it. The command sends synthetic content and reports SES acceptance and the message ID.

```powershell
$env:AWS_PROFILE = "zep-personal"
$env:EMAIL_PROVIDER = "ses"
npm.cmd run email:smoke:ses -- verified-test-recipient@example.com --confirm-verified
```

For an approved local end-to-end workflow test, use an isolated development database, `JOB_PROVIDER=local`, and a second terminal with the same environment settings running `npm.cmd run worker:outbox:watch`.

### Verification results

| Check | Result |
| --- | --- |
| Backend tests | 200 passed across 48 files. SES sends are mocked. A separate test verifies the real SDK credential chain with a synthetic named profile. |
| TypeScript | `npm.cmd run typecheck` passed |
| Production build | `npm.cmd run build` passed, including Prisma Client generation and TypeScript compilation |
| Lint and whitespace | The server has no lint script. `git diff --check` passed. |
| Dependency audit | Four high-severity entries were reported in the existing GraphQL Tools and Prisma dependency trees. The SES and Vercel packages had no reported entries. |

## Vercel, Lambda, and company account migration

1. Verify a sending domain in the company account and target region. Publish Easy DKIM records. Configure a custom MAIL FROM subdomain with SES-provided MX and SPF records if using SPF alignment, then publish a DMARC policy for the sending domain and check alignment. Request SES production access for the target region and confirm the sending limits. [SES email authentication](https://docs.aws.amazon.com/ses/latest/dg/email-authentication-methods.html) · [SES production access](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html)
2. Give the runtime `ses:SendEmail` scoped to the verified identity ARN, for example `arn:aws:ses:ap-southeast-2:123456789012:identity/example.com`. Use a `ses:FromAddress` condition to restrict a domain identity to the application mailbox. The runtime needs this permission to submit the message. Domain verification, DNS, quota administration, and event configuration belong to provisioning roles. [SES IAM policies](https://docs.aws.amazon.com/ses/latest/dg/control-user-access.html)
3. On Vercel, prefer an IAM role that trusts the project's OIDC issuer, audience, and environment-specific subject. Add its ARN as server-only `SES_VERCEL_ROLE_ARN`. The helper exchanges the Vercel token for short-lived STS credentials. If using environment credentials, omit the OIDC role variable and configure `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `AWS_SESSION_TOKEN` for temporary credentials in Vercel's server-only environment. Keep QStash signed callbacks and reconciliation configured. [Vercel AWS OIDC setup](https://vercel.com/docs/oidc/aws)
4. On Lambda, attach the SES policy to the function execution role and set the sender and regional settings. The SDK resolves execution-role credentials. Move accounts by changing the identity, region, configured role or credential source, and configuration set. The outbox and email business logic stay the same. [AWS SDK credential provider chain](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/setting-credentials-node.html)
5. Create an SES configuration set with delivery, bounce, and complaint events. Route the events to a secured destination. Plan a consumer that authenticates the source, processes events idempotently, correlates them by SES message ID, and suppresses future attempts for hard bounces and complaints. Once connected, a delivery event records acceptance by the recipient's mail server. Reconciliation of unknown sends needs an explicit operational decision. [SES event publishing](https://docs.aws.amazon.com/ses/latest/dg/monitor-using-event-publishing.html)

Live delivery, real AWS authentication, and event ingestion require separate verification. This implementation did not run a live send, provision resources, deploy, or apply a migration.
