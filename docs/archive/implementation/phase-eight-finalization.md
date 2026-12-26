# Phase 8: final PDF and audit artifacts

> Historical record. See the [current documentation](../../README.md) for supported contracts and operational guidance.

## Architecture

The last required signature or approval commits submitted evidence and the single
revision-scoped `PdfGenerationJob` in the same PostgreSQL transaction. The
worker claims jobs with `SKIP LOCKED`, an expiring lease and a fencing token.
It loads the issued snapshot and scoped, submitted evidence, renders the signed
PDF and audit certificate, writes private storage objects, and verifies their
size, MIME type, and SHA-256 metadata. In one fenced transaction it creates the
artifact records, marks the envelope and job complete, and queues final delivery.

The backend remains authoritative. The Angular app is a replaceable client and
does not own authorization, signing state, or artifact readiness.

## Worker

Local Express and Lambda publish jobs to the same SQS queue. The private Lambda worker processes them and periodically reconciles the durable PostgreSQL jobs. See the [AWS runbook](../../../aws/README.md#background-jobs).

Run a read-only recovery report for envelopes left in
`FINALIZING` with:

```powershell
npm run worker:pdf:reconcile -- --dry-run
```

The reconciliation command is dry-run by default. Review its proposed actions
before applying changes with `npm run worker:pdf:reconcile -- --apply`. Use
`--limit <count>` to bound the scan. Jobs with expired leases can be reclaimed
by the PDF worker. A published artifact with invalid or missing storage bytes is
reported for storage recovery under its original key. The dry run made no
database changes. This implementation uses the existing schema and migrations.

The source PDF limits are `PDF_MAX_SOURCE_BYTES` (100 MiB maximum) and
`PDF_MAX_SOURCE_PAGES` (1,000 pages maximum). Upload request validation,
asynchronous file verification, and finalization use these same limits. The
worker's separate `PDF_MAX_AUDIT_CERTIFICATE_PAGES` limit defaults to 100;
source-document page limits do not constrain the audit certificate.

The worker also uses `PDF_WORKER_CONCURRENT`, `PDF_CLAIM_LEASE_SECONDS`,
`JOB_EXECUTION_BUDGET_SECONDS`, and `PDF_MAX_OUTPUT_BYTES`. Its CDK Lambda
configuration explicitly sets these values and retains a 1,536 MiB memory
allocation and 270-second timeout. PDF parsing remains bounded by the source
byte limit, page limit, and the existing 100,000-object structural check.

A local Node 24 file-verification benchmark used generated one-page PDFs with
uncompressed whitespace streams. Verification time and cumulative process peak
RSS were: 1 MiB, 20 ms/94 MiB; 10 MiB, 42 ms/104 MiB; 25 MiB, 104 ms/129 MiB;
45 MiB, 384 ms/175 MiB; 75 MiB, 663 ms/250 MiB; and 100 MiB,
876 ms/350 MiB. A separate 100 MiB, 1,000-page low-content PDF validated in
about 0.8 seconds and rendered in 3.4 seconds, with 293 MiB peak process RSS
and a 12,742-byte signed output. These synthetic fixtures do not represent
complex or image-heavy PDFs, Lambda memory, S3/network transfer, or production
latency; no upload duration was measured.

Page rotation is rejected during upload verification and again in the renderer
for legacy assets, before any signatures are rendered. Crop-box coordinates
are honored by the renderer.

The worker never starts from the mutable working document. It resolves the
immutable revision snapshot and the snapshot source asset.

## Generation

The signed PDF is generated with `pdf-lib`. Normalized top-left field
coordinates are transformed to bottom-left PDF coordinates. Rotated and cropped
pages are currently rejected rather than silently mispositioned.

Submitted TEXT, FULL_NAME, EMAIL, DATE, DATE_SIGNED, NUMBER, CHECKBOX,
DROPDOWN, RADIO, SIGNATURE, and INITIALS values are rendered. Typed signatures
use the same bundled script fonts in the signing preview and final PDF. When a
verified PNG rendering is available, the finalizer embeds it to preserve the
exact preview. Text/style-only typed artifacts use the corresponding bundled
SIL-OFL font selected by style ID. Drawn and uploaded signatures embed the
verified immutable image artifact and preserve aspect ratio.

The audit certificate is a separate backend-generated PDF. It contains revision
metadata, recipient completion summaries, consent evidence, audit timeline,
and source/final SHA-256 fingerprints.

New certificates use a measured, paginated A4 layout with repeated branded
headers, UTC timestamps, section cards, and page numbering. Inter variable font
instances are embedded for regular through bold text, IBM Plex Mono is used for
checksums and identifiers, and Noto Sans SC is embedded on demand for supported
CJK glyphs. Font bytes are cached by the process; PDF-specific font instances
are not shared between documents. The bundled font license notices remain in
`server/assets/fonts/`. This does not guarantee shaping for every writing
system.

The certificate includes only metadata and audit events available to the
finalization worker for that revision. It does not claim a regulatory or
cryptographic certification. Its checksum is calculated from the exact
generated certificate bytes; the signed-PDF checksum is calculated from the
finalized signed bytes.

## Persisted generation progress and retry checkpoints

The PDF worker records progress only after completing a stage, using the
existing `PdfProcessingStage` field:

| Stage | Progress |
| --- | ---: |
| `QUEUED` | 10% |
| `REVISION_VALIDATED` | 20% |
| `ASSETS_LOADED` | 35% |
| `SIGNED_PDF_RENDERED` | 60% |
| `CERTIFICATE_RENDERED` | 75% |
| `ARTIFACTS_UPLOADED` | 90% |
| `ARTIFACTS_VERIFIED` | 95% |
| `PUBLISHED` | 100% |

Updates are fenced by the current job claim and lease. The existing JSON
`signedCheckpoint` stores revision- and checksum-bound staging metadata for
both generated artifacts, so retries can verify and reuse successful signed
PDF or certificate bytes instead of regenerating them. The retry starts at the
queued stage while retaining valid checkpoints. Publication remains atomic in
PostgreSQL and requires both immutable artifacts before the job reports 100%.
No schema change or migration was needed.

The creator `finalizationStatus` query returns the persisted stage, message,
progress, attempts, timestamps, and artifact readiness. The public
`completionLinkInfo` query exposes a limited status view scoped to the signed
completion token; it does not grant signing permissions or recipient access to
the creator-only audit certificate. The sample client polls only while
finalization is pending or processing, and shows a waiting-for-other-signers
state before finalization has started. Progress and completed artifact actions
use backend readiness rather than client-generated percentages.

## Integrity and publication

Both artifacts receive a SHA-256 checksum. Storage object ETags are not used as
content hashes. Artifact publication creates immutable `FileAsset` records and
`FinalizationArtifact` rows.

Object-storage upload and PostgreSQL publication are not a distributed
transaction. Uploaded attempts use unique keys. A failed attempt checks for
asset references before removing its own staging objects. A process termination
between upload and publication can still leave objects for offline cleanup.
Existing valid published artifacts are reused.

## APIs

Creator REST operations:

- `GET /api/v1/envelopes/:id/revisions/:revisionId/finalization`
- `GET /api/v1/envelopes/:id/revisions/:revisionId/artifacts`
- `GET /api/v1/envelopes/:id/revisions/:revisionId/signed-document`
- `GET /api/v1/envelopes/:id/revisions/:revisionId/audit-certificate`
- `POST /api/v1/envelopes/:id/revisions/:revisionId/finalization/retry`

GraphQL operations include `finalizationStatus`, `envelopeArtifacts`,
`signedDocumentDownloadUrl`, `auditCertificateDownloadUrl`,
`verifyDocumentIntegrity`, and `retryFinalization`.

Download URLs are short-lived and private. The backend does not expose storage
credentials or object keys. Creator download queries can request an attachment
disposition; the default is inline for previewing. Before returning a URL, the
backend verifies that the referenced asset is ready and that storage metadata
matches its recorded size, MIME type, and SHA-256 checksum.

## Completion notifications

Each submitted signature or approval queues a signer receipt and a creator
notification. PDF publication queues a separate completion notification. The
creator, completed signers and approvers, and CC recipients receive scoped
private links to the same stored signed PDF. The email transport uses links for
document delivery. Link authorization is checked against the issued revision
for each request. The creator can also access the audit certificate. Recipient
storage URLs expire within five minutes.

`completionLinkInfo` and `completionArtifactDownloadUrl` are public GraphQL
queries authorized by the signed completion token. The submitting recipient can
poll status before publication. Provider acceptance and terminal failures are
recorded separately in the owner-authorized activity feed. Outbox retries keep
the provider idempotency key for each target and skip targets with recorded
acceptance. Email delivery failure leaves the stored artifacts available.

## Creator live signing preview

The source PDF remains immutable and is not rewritten when a recipient submits
fields. The creator can request `creatorSigningPreview` for an owned envelope
revision. That query uses the immutable revision snapshot for field geometry and
returns only `SUBMITTED` field values; draft recipient values are not exposed.
Signature previews are presigned only for verified image assets belonging to
the expected revision recipient.

The sample client polls this envelope-level query while the issued revision is
active, renders the submitted values as a separate read-only overlay on the
source PDF, and switches to the actual signed artifact after finalization. It
does not mix mutable working fields into the issued preview.

```mermaid
sequenceDiagram
    participant Recipient
    participant API
    participant DB
    participant Creator
    participant PDFWorker
    Recipient->>API: Submit signing action
    API->>DB: Commit submitted values, recipient status, audit event
    Creator->>API: Poll owned revision preview
    API->>DB: Read revision snapshot and SUBMITTED values only
    API-->>Creator: Revision geometry, submitted values, recipient progress
    Creator->>Creator: Overlay values on immutable source PDF
    API->>DB: Queue finalization when all required recipients complete
    PDFWorker->>DB: Publish signed PDF artifact
    Creator->>API: Request signed artifact after finalization
    API-->>Creator: Short-lived authorized download URL
```

## Limitations

- No PAdES, CMS/PKCS#7, X.509, timestamp-authority, or certificate-authority
  digital signature is implemented.
- The generated PDF and audit certificate are electronic signing artifacts;
  SHA-256 does not prove signer identity or legal compliance.
- Complex Arabic/Urdu shaping is not guaranteed by font embedding alone.
- pdf-lib loads PDF content into memory and is not a streaming renderer.
- Actual cross-worker integration, Neon storage throughput, and production
  PDF byte output require an isolated integration environment and are not
  claimed here.

## Implementation and verification

| Area | Main changes |
| --- | --- |
| Signing transaction | `src/modules/signing/signing.service.ts` queues the recipient action event and preserves the single PDF job per revision. |
| Startup and publication | `src/workers/workflow.worker.ts`, `src/modules/outbox/outbox-cron.routes.ts`, and `src/workers/pdf.worker.ts` schedule, fence, and publish finalization. |
| Authorized downloads | `src/modules/finalization/` provides phase status, recovery, artifact metadata, and signed URLs on the existing GraphQL and creator REST paths. |
| Delivery | `src/workers/outbox.worker.ts` and `src/infrastructure/email/` send action receipts, creator updates, and final PDF links with per-target idempotency. |
| Recovery | `src/scripts/reconcile-pdf-jobs.ts` reports available time, attempts, lease expiry, failure code, and artifact state. |
| Sample client | The signing portal, completed-document page, and envelope details use backend readiness. Shared components provide status badges, toast styling, skeletons, and circular loaders. The creator field editor supports keyboard deletion. |

## PDF limit incident and local changes

The original mismatch was that upload verification accepted up to 1,000 pages
while the renderer defaulted to 100. A 297-page source could therefore become
verified and signed, then fail only during finalization. Source size/page limits
are now centralized and applied by upload validation, file verification, and
the PDF worker. The final output remains capped at 128 MiB, and the audit
certificate has its own hard 100-page cap. Existing PDF active-content and
100,000-object checks remain in place.

Finalization errors are classified and logged without source contents or
credentials. Retry uses the existing revision job and verified artifact
checkpoints; it does not ask recipients to sign again or overwrite submitted
evidence. The Angular uploader distinguishes transfer progress from pending
verification and preserves resume behavior.

PDF-workflow files changed in the current worktree:

- Limits/configuration: `server/src/config/pdf-limits.ts`,
  `server/src/config/env.ts`, `server/.env.example`,
  `server/docs/phase-two-apis.md`.
- Upload/verification/rendering/retry: `server/src/modules/files/`,
  `server/src/modules/pdf/pdf-renderer.service.ts`,
  `server/src/workers/file-verification.worker.ts`,
  `server/src/workers/pdf.worker.ts`,
  `server/src/modules/finalization/pdf-job-policy.ts`.
- Regression coverage: the corresponding file-validation, renderer, worker,
  environment, and finalization tests under `server/src/`.
- Infrastructure: `server/aws/lib/dev-api-stack.ts` and
  `server/aws/test/dev-api.test.ts`.
- Angular upload/finalization UI and tests: `zepdoc/src/app/features/files/`,
  `zepdoc/src/app/features/documents/pdf-uploader.ts`,
  `zepdoc/src/app/features/finalization/`,
  `zepdoc/tests/file-upload.test.mjs`,
  `zepdoc/tests/document-upload.spec.ts`, and
  `zepdoc/tests/api.test.mjs`.
- Runbook: `server/docs/phase-eight-finalization.md`.

## Local verification results

- Backend regression suite: 58 files, 408 tests passed. It was run with
  `DATABASE_URL` explicitly set to a loopback-only test URL; no local
  PostgreSQL server was listening, so this verifies the suite without touching
  RDS but does not substitute for a DB-backed integration run. The initial
  parallel run had two 5-second timeouts; the uncontended rerun passed.
- Backend `npm run typecheck` and production `npm run build`: passed. The build
  regenerated the Prisma client.
- After adding upload-time and legacy-renderer rotation rejection, the focused
  file-validation, PDF-renderer, and PDF-worker suites passed (31 tests);
  backend typecheck and production build passed again. A fresh `npm ci` was
  blocked by Windows refusing to unlink a locked `esbuild.exe`; dependencies
  were restored with `npm install`, with `package.json` and `package-lock.json`
  preserved. A clean-install run remains unverified.
- Angular `npm test`: 42 tests passed. Two auth-refresh tests initially failed
  because their mocks still modeled a GraphQL refresh; the mocks now exercise
  the implemented `/api/auth/refresh` REST response.
- Playwright upload/wizard browser tests: 11 passed, covering mocked S3 upload,
  verification retry/cancel behavior, duplicate requests, and 320/390-pixel
  layouts. These tests do not exercise the live backend or S3.
- Angular typecheck, production build, and targeted uploader lint: passed. The
  build reports existing Sass `@import` deprecation warnings.
- CDK build/assertions: five tests passed, including API/worker PDF limits,
  memory, timeout, and SQS concurrency. No deployment or infrastructure
  changes were made.
- PDF boundary tests cover 100, 101, 297, 1,000, and 1,001 pages, plus
  corrupted/encrypted/oversized inputs, rotated-page rejection, and
  retry/checkpoint preservation.
- Existing local performance measurement: a low-content synthetic 100 MiB,
  1,000-page PDF took about 0.8 seconds to validate and 3.4 seconds to render,
  with 293 MiB peak process RSS and a 12,742-byte output. This does not measure
  upload duration or represent image-heavy/complex PDFs.

No representative real PDF fixtures were found in the checked workspace
artifact directories. Real-world small, 297-page, image-heavy 50 MiB, and
near-limit 100 MiB/1,000-page timings and memory therefore remain unverified.
No live upload, signing, S3 write, completion email, or production document
retry was performed. The full workflow requires an isolated database, private
test bucket, and controlled email recipients; production resources must not be
used for this verification.

## Consolidated pre-deployment checklist

Local PDF finalization work is complete; production verification is pending.
The owner authorized the reviewed backend-only GitHub release. No Angular
repository changes are included. Production infrastructure deployment and
database migrations still require the owner's consolidated approval.

Read-only AWS inspection on 2026-12-24 verified the `zep-docx-dev` profile in
`us-east-1`. The API is 1,024 MiB/29 seconds; the worker is 1,536 MiB/270
seconds with SQS batch size 1 and maximum concurrency 2. Neither Lambda has
explicit PDF-limit environment overrides. The currently deployed package was
previously found to use 25,000,000 source bytes, 100 pages, and 50,000,000
output bytes, so production does not yet have the local fix. Both functions
report the same `CodeSha256`. A read-only download of the worker package
matched that value when hashed in AWS's Base64 format; the earlier reported
mismatch was not reproduced. A local reviewed release ZIP was not available
for provenance comparison.

Read-only migration-ledger verification on 2026-12-24 used the existing SSM
tunnel and protected `zep_docx_migration` credential. All 27 local migrations
matched successful ledger entries with no checksum mismatches, missing files,
pending migrations, or incomplete entries. The guarded
`20261223120000_cognito_only_accounts` migration is already recorded as applied;
no database changes were made during this check.

- [x] Run the full backend unit/regression suite with a loopback-only database
  target: 58 files/408 tests passed. No PostgreSQL listener was available, so
  a DB-backed integration run remains open; never target RDS from tests.
- [x] Verify local backend and Angular typechecks/builds, Angular unit tests,
  and CDK synthesis assertions; see results above.
- [x] Investigate deployed `CodeSha256` using read-only AWS operations. Compare
  the eventual reviewed release ZIP and CloudFormation asset before release.
- [ ] Run DB-backed backend integration and the complete upload/sign/finalize/
  preview/download/email workflow in an isolated authorized test environment.
- [ ] Obtain representative non-customer PDFs and measure upload,
  verification, rendering, peak memory, output size, and failures across small,
  >100-page, 297-page, image-heavy ~50 MiB, and near-limit cases. Include
  corrupted, encrypted, and oversized inputs. Do not use production documents.
- [ ] Before deployment, verify the release artifact and CDK configure API,
  file verification, and PDF worker for 100 MiB/1,000 source pages, 128 MiB
  output, and the separate 100-page certificate cap; preserve 1,536 MiB,
  270-second timeout, and concurrency 2.
- [ ] After explicit deployment approval, retry the existing failed 297-page
  envelope. Verify recipients do not sign again and that submitted signatures,
  revision snapshots, audit history, idempotency, and valid S3 checkpoints are
  preserved; do not regenerate already-published artifacts.
- [ ] After that retry, monitor CloudWatch duration, maximum memory, timeouts,
  sanitized failure classifications, and remaining failures.
