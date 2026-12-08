# Phase 8.16 — QStash on Vercel

## Architecture and rollout

The Express app is the Vercel entry point. Apollo reuses its initialization within a warm instance. The standalone HTTP entry point and PostgreSQL polling workers remain available for local or independently hosted execution. The authenticated legacy GET cron is available only in local provider mode. The repository's Vercel configuration no longer declares platform cron jobs.

PostgreSQL remains the durable queue. Existing outbox rows and PDF jobs are inserted in the business transaction. Immediate QStash dispatch runs after commit. Job messages carry only version, type, durable job UUID and optional correlation UUID. The catch-up message has one reserved ID for the shared schedule. Auth emails in QStash mode persist encrypted intents in the same transaction as the relevant user, token, session, verification or password change. Workers recheck token eligibility. Auth responses can return the additive `QUEUED` status, which means the verification or security notification was stored for processing. Local account mail retains its existing synchronous behavior.

The queue interface sends transports a job ID. The signed HTTP router validates the exact UTF-8 bytes and the full configured destination using the official Receiver and either signing key. Public REST and GraphQL retain their existing middleware. Dedicated callbacks have a 4 KiB raw JSON parser, no ordinary JWT requirement, and no response caching.

Callback paths:

- `POST /api/internal/jobs/email`
- `POST /api/internal/jobs/pdf`
- `POST /api/internal/jobs/reconcile`

Dispatch reserves a row using the existing `lockedAt` timestamp. PostgreSQL status and lease token still govern execution. A failed publication releases the reservation. A crash or lost delivery leaves the row recoverable after the 10-minute visibility window or a later expired execution lease. A publisher timeout can result in a late duplicate delivery. By-ID fenced claims and completed-row checks make duplicate delivery safe. Every reconciliation run scans bounded batches, expires eligible envelopes, recovers missing jobs for fully signed active `FINALIZING` revisions and can reset an inconsistent completed job only when the database has no published artifacts or signed-document row. It does not regenerate a published artifact set or reset terminal evidence failures.

Email uses existing templates, Resend and provider idempotency keys. Provider acceptance is distinct from final delivery. Transient mail failures use the existing database retry schedule; known permanent failures stop. Recipients that already succeeded are checkpointed across grouped completion attempts. The signed PDF and audit certificate preserve the existing verified-storage checkpoints and are published in one fenced transaction. Sender retries and recipient submissions both dispatch the same revision job. Download paths continue to issue temporary URLs for stored artifacts.

## Local setup

1. Use Node 24 and run `npm ci` from `server/`. The lockfile includes official `@upstash/qstash` 2.13.0. To add the SDK to a separate installation use `npm install @upstash/qstash`.
2. Keep `JOB_PROVIDER=local` for conventional local development. Use an isolated database and the project's existing storage and email variables. For safe local emails use development `EMAIL_DELIVERY_MODE=console`.
3. Start `npm run dev` and `npm run worker:workflow:watch` in separate terminals from `server/`. Start new processes after changing providers or secrets.

## Vercel and Upstash setup

1. Set the Vercel project root to `server`, select the Express preset and Node 24, and keep Fluid Compute enabled. Use `npm run build` to generate Prisma Client and compile the app. Confirm the repository includes the licensed font files under `server/assets/fonts/`. The renderer now references those files by static module-relative paths. Preview and production each need an independently configured backend URL and data environment if both will accept callbacks. [Express deployment](https://vercel.com/docs/frameworks/backend/express)
2. Retain the existing `DATABASE_URL` (pooled PostgreSQL connection), `JWT_SECRET`, `INVITATION_ENCRYPTION_KEY`, `CLIENT_URL`, optional `SIGNING_FRONTEND_URL`, object-storage settings, and Resend settings. Keep the invitation key stable while encrypted outbox entries are pending. Use a small database pool per function instance (`DB_POOL_MAX=1` by default in production). Set browser cookie and trusted-origin settings for the actual frontend domain. Leave `CRON_SECRET` unset unless deliberately using the legacy local-provider route.
3. In Upstash's QStash console obtain the token and both signing keys. Add these server-side deployment variables without the `NEXT_PUBLIC_` prefix:

   | Variable | Value |
   |---|---|
   | `JOB_PROVIDER` | `qstash` |
   | `PUBLIC_BACKEND_URL` | Stable HTTPS origin, such as `https://api.example.com`, with no path or query |
   | `QSTASH_TOKEN` | QStash publisher token |
   | `QSTASH_CURRENT_SIGNING_KEY` | Current Receiver key |
   | `QSTASH_NEXT_SIGNING_KEY` | Next Receiver key |
   | `JOB_EXECUTION_BUDGET_SECONDS` | Optional, defaults to 240. The callback delivery timeout adds 25 seconds. |

4. Deploy the updated repository. Keep the API origin stable and reachable by QStash over HTTPS. If deployment protection is enabled, use a public API production origin or a narrowly configured server-to-server bypass. Do not disable the signature check. Avoid URL rewrites or redirects between the schedule destination and the callback. Rotate both stored keys after an Upstash key rotation. [Key rotation](https://upstash.com/docs/qstash/howto/roll-signing-keys)
5. Confirm a request without a valid signature to the JSON callback returns HTTP 401. This verifies reachability and auth rejection only. Then create **one** QStash dashboard schedule for POST `PUBLIC_BACKEND_URL/api/internal/jobs/reconcile`, cron `*/5 * * * *`, header `Content-Type: application/json`, timeout 45 seconds and one retry. Set the body to:

   ```json
   {"version":1,"type":"RECONCILE","jobId":"00000000-0000-4000-8000-000000000001"}
   ```

   If you prefer the script, run `npm run build` and `npm run worker:qstash:schedule` from `server/` for a dry run. Append `-- --apply` only after approving the external change. The script lists existing schedules for the same destination before creating its deterministic schedule ID. If it reports an existing schedule, inspect its settings in the dashboard and keep a single matching schedule. Startup never provisions schedules. [QStash scheduling API](https://upstash.com/docs/qstash/api-reference/schedules/create-a-schedule)
6. Use approved test addresses and an isolated environment to register or reset a password. In PostgreSQL, check the account outbox row status. In QStash, check the EMAIL delivery log. In Resend, confirm provider acceptance and check delivery separately. A Resend test sender may be restricted to the verified account address. A verified sender domain remains required for real recipients.
7. Send a test envelope, sign as the final required recipient, and close the browser after successful submission. Monitor PDF callback delivery and finalization progress. Once both artifacts are available, open each twice and compare the downloaded checksums. Initials and signatures should still use the submitted artifacts. Verify that a second read does not enqueue a job or publish a new output.
8. Check QStash logs and DLQ for 401, 400, 429, timeouts or unexpected 5xx responses. Check database status, attempts, lease expiry, and last error separately. A 204 QStash response means the worker handled the invocation or found an ineligible/duplicate job. Check PostgreSQL to tell whether the job completed, was rescheduled or failed. Diagnose signature origin/key mismatches, storage access and provider configuration before replaying. Use the existing sender retry for an eligible unpublished PDF, or the reconciliation CLI dry run for an inconsistent state. Never retry a terminal evidence failure indefinitely, overwrite artifacts, or purge signing rows as a recovery step.

## Limits and verification

Upstash lists **1,000 messages/day**, **10 active schedules**, **15 minutes maximum HTTP response duration**, and **3 days of DLQ retention** on the Free tier. Delivery retries count toward the message allowance. One reconciliation schedule at five-minute intervals spends 288 baseline deliveries/day, leaving up to 712 for ordinary deliveries, recovery publications and retries. For example, 100 auth emails plus 20 single-signer envelopes with one invitation, one signer-action event, one PDF and one completion event each would use about 468 total deliveries before retries. The queue uses one PDF delivery and two email deliveries in parallel per backend host. It does not configure delivery/failure callbacks. [QStash pricing](https://upstash.com/pricing/qstash) · [delivery retries](https://upstash.com/docs/qstash/features/retry) · [flow control](https://upstash.com/docs/qstash/features/flowcontrol)

Vercel documents a 300-second Hobby maximum with Fluid Compute and 60 seconds without it. Hobby also has a 2 GB function memory limit and is restricted to personal, non-commercial use. QStash's longer free response window does not extend the Vercel function deadline. With Fluid Compute, the lower platform limit is 300 seconds and this integration defaults to a 240-second processing budget. Check actual cold starts, PDF sizes, signature image memory, database and storage latency on the intended plan. If an approved load test exceeds the budget, keep the finalized artifact and certificate checkpoints and move PDF consumption to a longer-lived worker, or split the job into separately leased, resumable stages before going live. Do not resolve timeouts by acknowledging unpersisted work. [Vercel function limits](https://vercel.com/docs/functions/limitations) · [Vercel Hobby terms](https://vercel.com/docs/plans/hobby)

### Local measurements

- Twenty renders and writes using the development file email provider took approximately **98 ms median** and **202 ms p95**. These are file output timings, with no Resend or database network latency.
- A one-page signed PDF fixture with six appearance images took **3.5 s** through the worker, including certificate generation and in-memory storage and database fixtures. A long Unicode certificate fixture with 22 recipients and 55 timeline events took **32.9 s** in the test runner.
- A compiled Express smoke test in QStash mode returned 401 for an unsigned PDF callback and 200 for public REST and GraphQL health. No requests were sent to a deployed Vercel endpoint. Run an approved storage and delivery benchmark against deployment before increasing file limits or traffic.
- The long certificate fixture also exceeded its 60-second test timeout when the test suite and production build ran concurrently. Treat library rendering and font work as CPU-sensitive when sizing workers.

### Implementation locations

- `src/common/jobs/job-dispatch.ts` provides the application port. `src/infrastructure/jobs/` contains versioned messages, provider adapters, signed routes, dispatch and reconciliation.
- Revision issuance, signing submission, finalization retry and PDF publication trigger dispatch after their existing transactions. `src/modules/auth/` persists encrypted account-email intents for QStash mode.
- `src/workers/` retains PDF and email execution and durable claim/checkpoint logic. `src/scripts/setup-qstash-schedule.ts`, `.env.example` and `vercel.json` support deployment. No database schema or migration changed.

### Implementation checks

- Backend production build and type check, frontend type check and targeted frontend ESLint passed.
- The backend suite passed all 131 tests across 40 files with `npm test -- --maxWorkers=2`. The dispatch tests also passed after the final batch-priority adjustment. They cover signed raw-body callbacks with both keys, exact destination binding, SDK publication with fixture HTTP, duplicate reservations and failed-publication recovery. Existing suites cover PDF checkpoints, worker fencing, revision signature images, certificate rendering, recipient permissions and repeat downloads.
- The reconciliation schedule command ran in dry-run mode and produced the expected destination, body and five-minute expression. Live QStash delivery, live Resend sending, Vercel deployment and production file tracing were outside this verification run.

## AWS migration

Deploy with two interchangeable transport boundaries: an SQS publisher for versioned job messages and a Lambda SQS adapter that calls the existing handler with a validated message. Replace only scheduling with EventBridge Scheduler and use SQS redrive/DLQ controls for transport errors. Set queue visibility to complement the database lease. Keep receive concurrency below database and storage capacity. Use RDS with pooling or RDS Proxy, substitute S3 through the existing storage abstraction, and retain Resend unless SES is needed. Existing evidence data, artifact keys, verification, layout and locking semantics should move with PostgreSQL and storage.

Pause the QStash schedule and stop publishing new work to the old provider before cutting over. Allow in-flight callbacks to finish or wait for leases to expire. Review QStash DLQ together with pending/processing PostgreSQL jobs and retain published artifact records. Start the new consumer and run reconciliation against PostgreSQL to republish eligible jobs. Duplicates from an in-flight delivery are harmless under the current claim fences. Keep the old callback routes reachable during the drain, then remove them after confirming no delivery is pending. No AWS or QStash infrastructure was provisioned by this change.

