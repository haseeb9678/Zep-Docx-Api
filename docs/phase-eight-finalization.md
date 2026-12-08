# Phase 8: final PDF and audit artifacts

## Architecture

The last required signature or approval commits submitted evidence and the single
revision-scoped `PdfGenerationJob` in the same PostgreSQL transaction. The
worker claims jobs with `SKIP LOCKED`, an expiring lease and a fencing token.
It loads the issued snapshot and scoped, submitted evidence, renders the signed
PDF and audit certificate, writes private storage objects, and verifies their
size, MIME type, and SHA-256 metadata. In one fenced transaction it creates the
artifact records, marks the envelope and job complete, and queues final delivery.

The backend remains authoritative. The Next.js app is only a sample client.

## Worker

Run a bounded PDF worker batch locally:

```powershell
npm run worker:pdf
```

For continuous PDF and notification processing, run the worker separately from the API:

```powershell
npm run worker:workflow:watch
```

The deployed `/api/internal/outbox` cron uses the same workflow runner. The
previous route processed email events only. A database dry run found three
envelopes in `FINALIZING`, each with a pending PDF job, zero claims, and no
published PDF. Worker tests also caught a byte-stream issue in the upload path.
Existing pending jobs are eligible for the next worker batch.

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

The worker uses `PDF_WORKER_CONCURRENT`, `PDF_CLAIM_LEASE_SECONDS`,
`PDF_WORKER_POLL_INTERVAL_MS`, `PDF_MAX_SOURCE_BYTES`, `PDF_MAX_OUTPUT_BYTES`,
and `PDF_MAX_PAGES`.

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

The full server test suite passed 114 tests. Worker fixtures generated real PDF
bytes and covered checksum verification, stale claims, retries, artifact reuse,
authorized concurrent downloads, and partial notification failures. The client
signing suite passed three tests. A browser with fixture API responses verified
signature submission, automatic PDF readiness, download, and the creator's
keyboard deletion flow. The database check was read-only. Live storage writes
and email delivery require running the updated workflow with provider credentials.
