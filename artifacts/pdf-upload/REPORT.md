Implemented locally on 2026-12-24. No deployment, live IAM changes, database grants/migrations, or Git pushes were performed.

Root causes: PDF parsing and hashing ran inside confirmation requests with a 22-second Lambda deadline; a process-local single-verification slot rejected concurrent requests; UPLOADED was treated as a conflicting synchronous claim; destination content was downloaded again even after checksum verification; upload and finalization size ceilings disagreed.

The new flow uses direct private S3 PUT, metadata-only confirmation, atomic UPLOADED plus outbox insertion, and FILE messages on the existing SQS worker. READY and outbox completion commit together under the worker's lease. Retries use new destination keys and retain the version-pinned source. Duplicate confirmations return current state. Reconciliation recovers failed publication, expired leases, and older interrupted confirmations without outbox rows. Permanent failures and exhausted retries become FAILED. The recovery deadline is 20 hours, within the existing one-day temporary-object lifecycle.

Limits: PDF upload and finalization source are 104857600 bytes (100 MiB). Finalization output allows 134217728 bytes (128 MiB) for signature/output overhead. Profile photos remain 256 KiB. Existing page limits and daily/pending quotas remain independent. Local numeric environment values, defaults, example configuration, validation, frontend messages, and CDK upload configuration were aligned.

S3 operation comparison, derived from the inspected code rather than live measurements:

| Verification path | Before GETs | After GETs | After promotion |
| --- | ---: | ---: | --- |
| Authoritative full-object SHA-256 | 2 | 1 | Version-specific CopyObject |
| Streaming checksum fallback | 3 | 2 | Version-specific CopyObject |

The API transfers no PDF content. Source bytes are streamed and hashed into the existing preallocated buffer once; PDF content is parsed once. ETags and custom metadata are never accepted as content hashes. An unversioned source is rejected rather than downloaded and uploaded again. Lambda memory (1536 MiB), timeout (270 seconds), temporary storage (512 MiB), database pool (1), SQS visibility (1620 seconds), and SQS worker concurrency (2) were retained. Browser PUT has cancellation and byte progress without the previous two-minute cutoff. Verification uses abortable backoff polling and session-storage resume; retrying the selected uploaded file resumes verification.

Local benchmark, Node v24.19.0; real streaming, hashing and PDF parsing, mocked S3/database; simple one-page PDFs with uncompressed whitespace streams:

| MiB | Verification ms | Cumulative process peak RSS MiB |
| ---: | ---: | ---: |
| 1 | 20 | 94 |
| 10 | 42 | 104 |
| 25 | 104 | 129 |
| 45 | 384 | 175 |
| 75 | 663 | 250 |
| 100 | 876 | 350 |

Raw measurements: `local-benchmark.json`. These are not Lambda memory measurements or representative results for complex scanned PDFs. No live presign, upload, confirmation, queue-wait, network-transfer, or total-READY timings were measured; the warm confirmation target below 500 ms remains unverified. No timing baseline was captured. Multipart upload was retained as a future option because no representative network measurements established a benefit sufficient to justify its additional lifecycle and retry complexity.

Validation: 57 backend tests passed across file validation/confirmation, verification worker, S3 adapter, environment validation, and existing email/PDF worker regressions. The exact 100 MiB stream was exercised by the benchmark. Four new frontend runtime tests passed. The full frontend suite had 28 passes and two failures in existing authentication-refresh tests at `src/app/core/graphql-client.ts:104`; authentication implementation and those tests were unchanged. Server and Angular typechecks and production builds passed; CDK build and five infrastructure tests passed. Angular reports existing Sass import deprecations. Real PostgreSQL transaction integration and live S3/SQS/network behavior remain unverified; no disposable local PostgreSQL listener was found on port 5432.

Files changed or added by this task (relative to the workspace; existing unrelated edits were preserved):

- `server/.env` (three numeric settings only), `server/.env.example`.
- `server/src/config/env.ts`, `env.storage.test.ts`.
- `server/src/common/jobs/job-dispatch.ts`.
- `server/src/infrastructure/jobs/job-message.ts`, `job-dispatcher.ts`, `job-handlers.ts`.
- `server/src/infrastructure/storage/s3-storage.provider.test.ts`.
- `server/src/modules/files/file.service.ts`, `file.service.test.ts`, `file.validation.ts`, `file.validation.test.ts`, `file.resolvers.ts`, `file.cleanup.service.ts`.
- `server/src/workers/file-verification.worker.ts`, `file-verification.worker.test.ts`.
- `server/aws/lib/background-jobs.ts`, `dev-api-stack.ts`; `server/aws/iam/background-jobs.statements.json`.
- `server/aws/rds/application-storage.sql`, `file-verification.sql` (proposed grants, not executed).
- `server/scripts/file-verification.benchmark.test.ts`; this report and `local-benchmark.json`.
- `zepdoc/src/app/features/files/file-service.ts`, `features/documents/pdf-uploader.ts`, `zepdoc/tests/file-upload.test.mjs`.

Deployment requires approval for the proposed worker S3 read-version/promotion/cleanup permissions and matching permissions boundary, and for the narrow SQL grants in `aws/rds/file-verification.sql`. The CDK S3 gateway endpoint policy inherits the worker's scoped storage statements. Apply approved permissions/grants before rollout, deploy the FILE-capable worker before the API producer, and coordinate the frontend release. No schema migration or new AWS resource is required. Preserve versioning, encryption and existing retention policies. AWS documents the version permission in [GetObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html), and the queue visibility guidance in [SQS event source configuration](https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-configure.html).

Remaining limitations: production latency, complex-PDF memory/rendering, real database races, and live IAM/connectivity need deployment-time verification. A worker killed after copy or an uncertain database commit can leave an unreferenced attempt object/version; automatic version garbage collection is not implemented. Cleanup deliberately avoids deleting a possibly published result. Application-terminal failures remain durably visible as FAILED outbox/file records; transport/handler failures continue to use the existing SQS dead-letter queue. Resume retains the most recent PDF in the current browser tab where session storage is available.
