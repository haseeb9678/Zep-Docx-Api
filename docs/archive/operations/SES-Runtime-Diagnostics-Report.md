# Amazon SES runtime diagnostics

> Historical record. See the [current documentation](../../README.md) for supported contracts and operational guidance.

December 9, 2026 · Pakistan time (PKT, UTC+5)

## Findings

- **The 15:02 worker output showed an empty queue.** The read-only database timeline showed no new email outbox jobs at or after 15:02 when first checked. The most recent job at that point was created at 14:46:49 and failed at 14:46:55 after one claim. The terminal row contained the old generic configuration or authorization error. The AWS exception and request ID were never recorded for that job, so its exact AWS cause is unavailable.
- **SES and the application send path work with the named profile.** STS authentication succeeded, and SES accepted separate synthetic sends from the standalone SDK, the real SES adapter, and the real application email service.
- **The actual outbox also processed an email during the investigation.** An independently created account email job was queued at 15:20:57.307, locked at 15:20:57.543 and marked processed at 15:20:59.982 on attempt 1. Its payload recorded provider `ses`, provider acceptance, and a message ID. The diagnostic commands did not create or trigger that job. No jobs were eligible to send in the subsequent inspection.
- **Two local worker entrypoints were running.** Windows process inspection identified the workflow worker and the outbox-only worker. Both can claim email jobs, so an idle poll in one terminal can coincide with a claim and send in the other. This explains how a single terminal can miss the outcome. The historical process inventory from 15:02 is unavailable.
- **A browser-origin failure was reproducible before job creation.** The frontend origin `http://localhost:4200` passed preflight against the API at `http://localhost:7000`. Requests with origin `http://127.0.0.1:4200` were rejected before GraphQL. The rejection previously returned HTTP 500. It now returns 403 and still enforces the configured allowlist. The original browser origin was unavailable, so this is a reproduced failure path rather than an attribution for every reported attempt.

## Stage results

| Stage | Status | Runtime evidence and limits |
| --- | --- | --- |
| A. Runtime environment | PASS | Read-only CLI diagnostics loaded the local environment and resolved the AWS profile. STS succeeded outside the tool sandbox. The API and worker processes were identified by PID and role. Existing processes' inherited environment could not be read retroactively. Startup logs now emit safe values and a database fingerprint. |
| B. Standalone SDK | PASS | The default credential chain resolved `zep-personal`. The standalone command returned HTTP 200 and a message ID. It bypassed the provider factory, templates, database, workers and QStash. |
| C. Existing adapter | PASS | The real provider factory loaded the SES adapter with the configured display name and optional settings unset. SES accepted a synthetic HTML and plain-text message. Alternate reply-to and configuration-set mapping are covered by mocked tests. |
| D. Application email service | PASS | The real service selected SES, rendered a synthetic welcome template, and returned `ACCEPTED` and a message ID. The synthetic template used a non-production URL. |
| E. PostgreSQL outbox | PASS | Read-only PostgreSQL checks confirmed the historic gap in job creation, terminal failures, and a later successful account email job with a receipt. They verified the effective schedule and lock state. Synthetic writes to the shared database were excluded. |
| F. Local worker | BLOCKED | The running worker path was verified by the observed real claim and acceptance. Mocked worker tests covered claims, lease ownership, retries, and ambiguous outcomes. A new isolated positive worker run was blocked because no isolated database was available. Starting another worker against the shared database could claim unrelated jobs. |
| G. REST and GraphQL | BLOCKED | The running API passed a GraphQL query, returned a generic recovery challenge for a unique synthetic address, returned GraphQL `UNAUTHENTICATED` for protected verification, and returned REST 401 for unauthenticated envelope sending. Positive registration, resend, reset, invitation, sequential and completion flows were tested only to the extent covered by the isolated automated suite. Positive live API tests would create jobs and authentication or signing state in the shared database. |
| H. Frontend | BLOCKED | The running frontend served the password recovery page and its scripts referenced the local API. Preflight and GraphQL behavior were exercised over HTTP. Browser automation could not drive an interactive submit in this workspace. Auth status copy now describes queuing and provider acceptance explicitly. |

## Runtime configuration

| Setting | Value |
| --- | --- |
| Working directory | `server/` |
| Node.js and SES SDK | `24.19.0`, `@aws-sdk/client-sesv2 3.1187.0` |
| Environment loader | `dotenv/config` loaded `server/.env` from that working directory. Existing process variables take precedence by default. `.env.production` is selected only when specified by the launcher. |
| Local API and frontend | `http://localhost:7000` and `http://localhost:4200` |
| Job and email providers | `local` and `ses` |
| AWS | `ap-southeast-2`, CLI profile `zep-personal`, default SDK credential chain |
| Sender | Authorized bare mailbox, redacted here. Display name `Zep docx`. |
| Optional SES settings | Configuration set, Vercel role and reply-to unset. Timeout 10,000 ms. |
| Legacy selector | No conflict observed in the diagnostic process. |
| Database fingerprint | `23ba21ef64149b57` for the local configuration and connected inspection. The fingerprint hashes the connection host, port and database name. |

The sandbox could not read the workstation's named AWS profile and its TypeScript launcher failed a Windows user lookup. The approved workstation invocations resolved the profile and completed the no-send and live diagnostics. This sandbox failure is separate from application delivery.

## Authorized live sends

All three messages used synthetic content and a unique subject, went to the approved self-address, and were spaced by more than two seconds. The command made one SDK attempt per stage. No ambiguous send was replayed.

| Stage | Acceptance | Duration | SES MessageId |
| --- | --- | --- | --- |
| B. SDK | HTTP 200. AWS request ID `f783163f-dbfd-46b4-843f-ea0ad5ede254` | 1,882 ms | `010801a25a4f5568-3db96d9b-795a-43e7-85a1-7680ae7beeeb-000000` |
| C. Adapter | Accepted | 1,252 ms | `010801a25a4f86c1-0b05e11d-43cb-44a9-bdb9-071db17b5ef1-000000` |
| D. Service | Accepted, provider `ses` | 1,242 ms | `010801a25a4fb51f-4696bad1-dcf5-4dbd-b1cb-94c4014f83d0-000000` |

Live diagnostic count was **three of five**. Inbox receipt is pending manual confirmation. The independently observed application job is outside this diagnostic count.

## Outbox, APIs, and safeguards

`outbox_events` stores encrypted account and invitation intents, plus recipient-action and finalization events. The worker claims due rows atomically using `FOR UPDATE SKIP LOCKED` and a lease, rechecks eligibility, and persists the provider result. Local SES account email and signing mail use this outbox. Resend and console can deliver some local account emails inline. QStash uses signed callbacks against the same claim logic and reconciliation for due work.

The inspection saw 74 processed and 27 terminal failed email rows, with zero pending, active or expired claims at that snapshot. Historical successful rows persisted SES receipts. Historical configuration failures were terminal under the existing policy. The investigation did not decrypt customer payloads, reset timers, replay failures, create customer records or change database schema.

Password recovery intentionally returns a generic challenge even when no eligible account exists. Resend verification also skips a verified account. Draft edits do not dispatch signing invitations. A successful API response can therefore accompany either a queued message or no message. Backend acceptance requires a provider receipt and inbox confirmation requires a separate check. The original 15:02 request and response were unavailable, so the specific pre-enqueue decision for that action could not be recovered.

## Code and verification

- `src/scripts/smoke-ses.ts` added standalone SDK, adapter and service stages with explicit recipient confirmation. The smoke command restricts the recipient to the configured sender address.
- `src/scripts/diagnose-email.ts`, `src/scripts/inspect-email-outbox.ts`, `src/config/email-runtime.ts` and `package.json` added safe runtime and read-only queue diagnostics.
- `src/app.ts`, `src/graphql/plugins/request-logging.plugin.ts` and `src/graphql/express.test.ts` corrected the CORS status and added a regression test for allowed and rejected origins and an email-workflow request-log test.
- `src/server.ts`, `src/common/jobs/job-dispatch.ts`, `src/infrastructure/jobs/job-dispatcher.ts`, `src/infrastructure/email/email.service.ts`, `src/workers/outbox.worker.ts` and `src/workers/workflow.worker.ts` added safe lifecycle events, runtime fingerprints, and reduced idle polling noise. Existing worker test expectations and auth/finalization logger mocks were updated.
- `dev-client/src/features/auth/auth-forms.tsx` states whether the verification email was queued or accepted for delivery while preserving generic recovery behavior.

| Verification | Result |
| --- | --- |
| Server test suite | 200 passed across 48 files, including auth, signing, provider, outbox, and QStash tests |
| Frontend unit tests | 9 passed |
| TypeScript | Server and frontend checks passed |
| Production builds | Server and frontend builds passed |
| Lint and whitespace | Targeted frontend ESLint and repository whitespace checks passed. The server has no lint script. |

## Local commands

Run these from `server/` in PowerShell. The workflow worker handles email and PDF jobs. Use a single worker entrypoint for email when tracing local delivery.

```powershell
$env:AWS_PROFILE = "zep-personal"
npm.cmd run dev
```

In a separate PowerShell terminal using the same local configuration:

```powershell
$env:AWS_PROFILE = "zep-personal"
npm.cmd run worker:workflow:watch
```

```powershell
npm.cmd run email:diagnose
npm.cmd run email:diagnose -- --resolve-aws-profile
npm.cmd run email:outbox:inspect
# Explicit live action. Replace the placeholder with the verified EMAIL_FROM address.
npm.cmd run email:smoke:ses -- verified-sender@example.com --confirm-verified --stage sdk
```

`email:diagnose` reports effective configuration and the database fingerprint. Its optional credential probe calls the SDK credential chain without sending. `email:outbox:inspect` opens a read-only transaction and returns statuses, claim timing and receipt presence without printing payloads. Zero eligible jobs means the worker has nothing it can send at that instant. The transport diagnostic still supports the explicit `sdk`, `adapter` and `service` stages. The current default sends the styled welcome preview.

## Deployment readiness

The controlled sends and observed outbox acceptance verify SES submission with the current profile and sender. The broader isolated positive workflow run, historical exact AWS failure, interactive browser submission, and mailbox receipt remain open. No deploy, migration, new database, AWS provisioning or account change was performed.

Vercel needs server-side AWS credentials or the configured OIDC role, a verified sender in the selected region, matching encryption keys across the API and worker, and signed QStash callbacks plus reconciliation. Production delivery tracking requires SES event ingestion for bounces and complaints. [SES deployment and migration guide](SES_EMAIL_INTEGRATION.md)
