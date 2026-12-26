# E-signature database foundation

> Historical record. See the [current documentation](../../README.md) for supported contracts and operational guidance.

This document describes the Prisma schema and the Phase 1-5 migrations. Phase 2 adds the API/storage layer and support fields; Phase 3 adds document/recipient APIs and single-document constraints; Phase 4 adds field types and a structural generation; Phase 5 adds immutable revision metadata and revision-recipient workflow state. All migrations through Phase 5 are applied to the existing development database; no reset or branch switch was performed. See [phase-two-apis.md](../implementation/phase-two-apis.md), [phase-three-apis.md](../implementation/phase-three-apis.md), [phase-four-fields.md](../implementation/phase-four-fields.md), and [phase-five-revisions.md](../implementation/phase-five-revisions.md) for runtime behavior.

The existing authentication tables and their data are unchanged. The new models reuse the existing `users` table. New timestamps use `TIMESTAMPTZ(3)`; pre-existing authentication tables retain their existing timestamp types.

## ERD

`PK`, `FK`, and `UK` denote primary, foreign, and unique keys. Composite foreign keys are used where the database can enforce same-envelope or same-template ownership.

```mermaid
erDiagram
    users {
        UUID id PK
        VARCHAR email UK
        VARCHAR first_name
        VARCHAR last_name
        TEXT avatar_url
        UserRole role
        UserStatus status
        TIMESTAMPTZ email_verified_at
        TIMESTAMPTZ last_login_at
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
    }
    auth_identities {
        UUID id PK
        UUID userId FK
        AuthProvider provider
        TEXT provider_subject
        TEXT password_hash
        TIMESTAMP created_at
        TIMESTAMP updated_at
    }
    auth_sessions {
        UUID id PK
        UUID userId FK
        TEXT refresh_token_hash UK
        TIMESTAMP expires_at
        TIMESTAMP absolute_expires_at
        TIMESTAMP revoked_at
        TEXT ip_address
        TEXT user_agent
        TIMESTAMP created_at
        TIMESTAMP updated_at
    }
    auth_refresh_tokens {
        UUID id PK
        UUID sessionId FK
        TEXT token_hash UK
        TIMESTAMP expires_at
        TIMESTAMP consumed_at
        TIMESTAMP revoked_at
        TEXT replaced_by_hash
        TIMESTAMP created_at
    }
    auth_security_tokens {
        UUID id PK
        UUID userId FK
        AuthTokenKind kind
        TEXT token_hash UK
        TIMESTAMP expires_at
        TIMESTAMP consumed_at
        TIMESTAMP created_at
    }
    envelopes {
        UUID id PK
        UUID creator_id FK
        UUID template_id FK
        VARCHAR title
        VARCHAR subject
        TEXT message
        EnvelopeStatus status
        SigningMode signing_mode
        UUID current_revision_id FK
        INTEGER configuration_version
        INTEGER structural_version
        INTEGER issued_configuration_version
        TIMESTAMPTZ expires_at
        TIMESTAMPTZ sent_at
        TIMESTAMPTZ completed_at
        TIMESTAMPTZ voided_at
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
        TIMESTAMPTZ deleted_at
    }
    file_assets {
        UUID id PK
        UUID owner_id FK
        StorageProvider provider
        VARCHAR bucket
        VARCHAR object_key
        VARCHAR temporary_object_key
        VARCHAR original_filename
        VARCHAR mime_type
        BIGINT size_bytes
        INTEGER pdf_page_count
        CHAR checksum
        FilePurpose purpose
        FileStatus status
        TIMESTAMPTZ verified_at
        TIMESTAMPTZ upload_expires_at
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
        TIMESTAMPTZ deleted_at
        TIMESTAMPTZ temporary_cleaned_at
    }
    documents {
        UUID id PK
        UUID envelope_id FK
        UUID source_asset_id FK
        UUID original_asset_id FK
        VARCHAR name
        INTEGER page_count
        INTEGER sort_order
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
        TIMESTAMPTZ deleted_at
    }
    recipients {
        UUID id PK
        UUID envelope_id FK
        UUID user_id FK
        VARCHAR name
        VARCHAR email
        VARCHAR phone
        VARCHAR company
        VARCHAR job_title
        RecipientRole role
        INTEGER signing_order
        RecipientStatus status
        TIMESTAMPTZ viewed_at
        TIMESTAMPTZ signed_at
        TIMESTAMPTZ declined_at
        TEXT decline_reason
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
        TIMESTAMPTZ deleted_at
    }
    document_fields {
        UUID id PK
        UUID envelope_id FK
        UUID document_id FK
        UUID recipient_id FK
        FieldType type
        VARCHAR label
        VARCHAR placeholder
        INTEGER page_number
        DOUBLE x
        DOUBLE y
        DOUBLE width
        DOUBLE height
        BOOLEAN required
        BOOLEAN read_only
        FieldValueSource value_source
        JSONB configuration
        VARCHAR radio_group_id
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
        TIMESTAMPTZ deleted_at
    }
    field_values {
        UUID id PK
        UUID envelope_id FK
        UUID field_id FK
        UUID recipient_id FK
        UUID envelope_revision_id FK
        JSONB value
        UUID asset_id FK
        FieldValueStatus status
        TIMESTAMPTZ submitted_at
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
    }
    envelope_revisions {
        UUID id PK
        UUID envelope_id FK
        INTEGER revision_number
        UUID created_by_id FK
        JSONB snapshot
        CHAR snapshot_checksum
        INTEGER snapshot_schema_version
        TIMESTAMPTZ created_at
    }
    templates {
        UUID id PK
        UUID creator_id FK
        VARCHAR name
        TEXT description
        VARCHAR subject
        TEXT message
        SigningMode signing_mode
        TemplateStatus status
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
        TIMESTAMPTZ deleted_at
    }
    template_documents {
        UUID id PK
        UUID template_id FK
        UUID source_asset_id FK
        UUID original_asset_id FK
        VARCHAR name
        INTEGER page_count
        INTEGER sort_order
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
    }
    template_recipients {
        UUID id PK
        UUID template_id FK
        VARCHAR role_name
        RecipientRole role
        VARCHAR default_name
        VARCHAR default_email
        INTEGER signing_order
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
    }
    template_fields {
        UUID id PK
        UUID template_id FK
        UUID template_document_id FK
        UUID template_recipient_id FK
        FieldType type
        VARCHAR label
        VARCHAR placeholder
        INTEGER page_number
        DOUBLE x
        DOUBLE y
        DOUBLE width
        DOUBLE height
        BOOLEAN required
        BOOLEAN read_only
        FieldValueSource value_source
        JSONB configuration
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
    }
    signing_sessions {
        UUID id PK
        UUID envelope_id FK
        UUID recipient_id FK
        UUID envelope_revision_id FK
        CHAR token_hash UK
        TIMESTAMPTZ expires_at
        TIMESTAMPTZ last_accessed_at
        TIMESTAMPTZ completed_at
        TIMESTAMPTZ revoked_at
        TIMESTAMPTZ created_at
    }
    audit_events {
        UUID id PK
        UUID envelope_id FK
        UUID template_id FK
        UUID envelope_revision_id FK
        UUID actor_user_id FK
        UUID actor_recipient_id FK
        AuditActorType actor_type
        VARCHAR event_type
        VARCHAR entity_type
        UUID entity_id
        JSONB metadata
        VARCHAR ip_address
        TEXT user_agent
        VARCHAR request_id
        TIMESTAMPTZ created_at
    }
    idempotency_keys {
        UUID id PK
        UUID user_id FK
        VARCHAR key
        VARCHAR operation
        CHAR request_hash
        IdempotencyStatus status
        UUID resource_id
        INTEGER response_status
        JSONB response_body
        TIMESTAMPTZ expires_at
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
    }
    pdf_generation_jobs {
        UUID id PK
        UUID envelope_revision_id FK
        UUID envelope_id FK
        JobStatus status
        INTEGER attempts
        INTEGER max_attempts
        TIMESTAMPTZ available_at
        TIMESTAMPTZ locked_at
        TIMESTAMPTZ lock_expires_at
        UUID lock_token
        TIMESTAMPTZ started_at
        TIMESTAMPTZ completed_at
        TEXT last_error
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
    }
    signed_documents {
        UUID id PK
        UUID envelope_id FK
        UUID job_id FK
        UUID document_id FK
        UUID asset_id FK
        TIMESTAMPTZ created_at
    }
    outbox_events {
        UUID id PK
        UUID envelope_id FK
        VARCHAR event_type
        VARCHAR aggregate_type
        UUID aggregate_id
        JSONB payload
        OutboxStatus status
        INTEGER attempts
        TIMESTAMPTZ available_at
        TIMESTAMPTZ locked_at
        TIMESTAMPTZ lock_expires_at
        UUID lock_token
        TIMESTAMPTZ processed_at
        TEXT last_error
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
    }

    users ||--o{ auth_identities : owns
    users ||--o{ auth_sessions : owns
    auth_sessions ||--o{ auth_refresh_tokens : rotates
    users ||--o{ auth_security_tokens : owns
    users ||--o{ envelopes : creates
    users ||--o{ templates : creates
    users ||--o{ envelope_revisions : authors
    users o|--o{ file_assets : owns
    users o|--o{ recipients : may_link
    users ||--o{ idempotency_keys : scopes
    users o|--o{ audit_events : acts
    templates o|--o{ envelopes : source_for
    envelopes ||--o| documents : contains
    envelopes ||--o{ recipients : involves
    envelopes ||--o{ envelope_revisions : versions
    envelopes o|--o| envelope_revisions : current_revision
    envelopes o|--o{ audit_events : records
    envelopes o|--o{ outbox_events : emits
    file_assets ||--o{ documents : source_file
    file_assets o|--o{ documents : original_file
    file_assets ||--o{ template_documents : source_file
    file_assets o|--o{ template_documents : original_file
    file_assets o|--o{ field_values : attachment
    file_assets ||--o{ signed_documents : generated_pdf
    documents ||--o{ document_fields : configures
    recipients ||--o{ document_fields : assigned_to
    document_fields ||--o{ field_values : captures
    recipients ||--o{ field_values : submits
    envelope_revisions ||--o{ field_values : snapshots
    envelope_revisions ||--o| pdf_generation_jobs : generates
    envelope_revisions ||--o{ signing_sessions : authorizes
    recipients ||--o{ signing_sessions : accesses_as
    templates ||--o| template_documents : contains
    templates ||--o{ template_recipients : defines
    template_documents ||--o{ template_fields : configures
    template_recipients ||--o{ template_fields : assigned_to
    templates o|--o{ audit_events : records
    envelope_revisions o|--o{ audit_events : records
    recipients o|--o{ audit_events : acts
    pdf_generation_jobs ||--o| signed_documents : produces
    documents ||--o{ signed_documents : output_for
```

The ERD shows logical cardinalities. Composite foreign keys additionally ensure that each document field's document and recipient share its `envelope_id`, each field value's field/recipient/revision share an envelope, template fields' document and recipient share a template, and signing sessions/jobs/signed documents reference the same envelope as their revision or document.

## Data dictionary

| Table | Purpose and important columns |
|---|---|
| `envelopes` | Mutable working transaction. `creator_id` grants future service-level owner access independent of status; `template_id` is nullable provenance; `configuration_version` tracks editable configuration; `structural_version` changes when document or recipient structure can invalidate field batches; `current_revision_id` points only to an immutable revision of this envelope. |
| `file_assets` | Private-storage object reference and verification metadata only, never file bytes or public URLs. `(provider,bucket,object_key)` is unique; `checksum` is lowercase SHA-256 hex when supplied; `pdf_page_count` is nullable for legacy verified assets and constrained to 1-1000 when present. Physical deletion is prohibited by trigger; use soft deletion/status and a later retention workflow. |
| `documents` | The single current working document configuration per envelope. `source_asset_id` and optional `original_asset_id` refer to asset identities; the legacy `sort_order` column remains for compatibility but no longer determines ordering. Issued asset references are kept in revision snapshots. |
| `recipients` | Current participant configuration. `user_id` is nullable for external recipients; email is intentionally not unique. `signing_order` and status drive future signing rules, not historical evidence. |
| `document_fields` | Editable field configuration. Coordinates are normalized to `[0,1]`, measured from the rendered page's top-left and accepted to six decimal places. `envelope_id` is a denormalized integrity key so composite FKs enforce that document and recipient are from the same envelope. `radio_group_id` groups radio choices; submitted content is not stored here. |
| `field_values` | Revision-specific submitted/draft answers. The unique key is `(field_id,recipient_id,envelope_revision_id)`; optional `asset_id` points to uploaded signature/initial/attachment content. A DB trigger prevents changes or deletion after status becomes `SUBMITTED`. |
| `envelope_revisions` | Immutable issued configuration snapshot. `revision_number` is unique per envelope, `snapshot_schema_version` versions its JSON shape, and `snapshot_checksum` protects canonical serialized content. |
| `templates` | Reusable configuration owned by a user; status is independent of envelopes generated earlier. Template versions are intentionally out of scope. |
| `template_documents` | The single current working document configuration per template, with reusable source/original asset references. |
| `template_recipients` | Named role placeholders such as “HR Manager”; not actual envelope participants. |
| `template_fields` | Template field placements. `template_id` supports composite FKs that prevent mixing documents and roles from different templates. |
| `signing_sessions` | Restricted recipient access to one immutable revision. Store only a one-way token hash; raw bearer tokens are never persisted. |
| `audit_events` | Append-only activity and security record. Keep metadata minimal and never include passwords, raw tokens, signature binaries, or unnecessary agreement contents. |
| `idempotency_keys` | User/operation-scoped retry record. The unique `(user_id,operation,key)` key serializes duplicates; compare `request_hash` before replay. `resource_id` is polymorphic and deliberately has no FK. Do not retain sensitive authentication responses. |
| `pdf_generation_jobs` | One logical generation job per revision (`envelope_revision_id` unique); lease fields support atomic worker claiming and recovery. |
| `signed_documents` | Immutable mapping from one generation job and envelope document to the resulting `FileAsset`; unique `job_id` permits one signed output per job. |
| `outbox_events` | Transactionally written event for future asynchronous delivery. `aggregate_type`/`aggregate_id` identify any aggregate; envelope is an optional convenience FK. |
| `users` | Existing user model reused for creators, linked recipients, asset owners, revision authors, and idempotency scope. No existing authentication fields or relations were changed. |
| `auth_identities`, `auth_sessions`, `auth_refresh_tokens`, `auth_security_tokens` | Existing authentication models, unchanged by this phase. Signing sessions are separate and do not reuse auth sessions. |

The complete machine-readable phase schema is in [database-foundation.dbml](database-foundation.dbml).

## Enums and lifecycle meanings

| Enum | Values and meaning |
|---|---|
| `EnvelopeStatus` | `DRAFT` is editable and unissued; `SENT` is issued and awaiting activity; `IN_PROGRESS` has recipient activity; `FINALIZING` is in post-sign processing; `COMPLETED` is finalized; `DECLINED`, `VOIDED`, and `EXPIRED` are terminal business outcomes. A creator's edit permission is not determined by this status. |
| `SigningMode` | `SEQUENTIAL` enforces ordered turns; `PARALLEL` permits simultaneous eligible recipients. Enforcement is a future service concern. |
| `RecipientRole` | `SIGNER` supplies signing input, `APPROVER` approves, `CC` is notified without signing. |
| `RecipientStatus` | `PENDING`, `SENT`, `VIEWED`, `SIGNED`, `APPROVED`, or `DECLINED` describes the current participant lifecycle, not historical revision evidence. |
| `FieldType` | Existing values remain; Phase 4 adds `FULL_NAME`, `EMAIL`, and `DATE_SIGNED`. |
| `FieldValueSource` | `MANUAL` entered by recipient, `PREFILLED` fixed agreement content, `SYSTEM` populated by the platform. |
| `FieldValueStatus` | `DRAFT` is mutable; `SUBMITTED` is immutable evidence. A DB check requires a submission timestamp for submitted values. |
| `TemplateStatus` | `DRAFT`, `ACTIVE`, `ARCHIVED`; template state does not alter envelopes already copied from it. |
| `StorageProvider` | `NEON` and `AWS_S3` identify the Phase 2 S3-compatible adapter providers. Neon compatibility findings and remaining limitations are documented in [phase-two-apis.md](../implementation/phase-two-apis.md). |
| `FilePurpose` | `ORIGINAL_DOCUMENT`, `SOURCE_PDF`, `SIGNATURE`, `INITIALS`, `ATTACHMENT`, `SIGNED_PDF`. |
| `FileStatus` | `PENDING` upload intent, `UPLOADED` received but unverified, `READY` verified, `FAILED` unusable, `DELETED` soft-deleted. |
| `AuditActorType` | `USER`, `RECIPIENT`, or `SYSTEM`. |
| `IdempotencyStatus` | `PROCESSING`, `COMPLETED`, `FAILED`; envelope, document, and recipient creation atomically store and replay completed results, reject conflicting payloads, and permit key reuse after expiry. Failed transactions roll back their idempotency claim. |
| `JobStatus` | `PENDING`, `PROCESSING`, `COMPLETED`, `FAILED`. |
| `OutboxStatus` | `PENDING`, `PROCESSING`, `PROCESSED`, `FAILED`. |

## Index strategy

The Phase 3 migration adds the single-document unique keys and removes the now-obsolete document-order and signed-output indexes. Phase 4 adds enum values, `structural_version`, and `radio_group_id` with its index; no historical rows or evidence are deleted. Composite unique keys containing `id` remain where PostgreSQL needs a unique referenced tuple to enforce same-envelope or same-template foreign keys.

| Query pattern | Indexes / constraints |
|---|---|
| Creator's envelope list, status-filtered and stable cursor | `envelopes(creator_id,status,created_at,id)` and `envelopes(creator_id,created_at,id)`; cursor must use `(created_at,id)` with a strict tie-breaker. |
| Load one current envelope document | Unique `documents(envelope_id)`; recipients use `recipients(envelope_id,signing_order,id)`. |
| Load one current template document | Unique `template_documents(template_id)`. |
| Load one signed output per job | Unique `signed_documents(job_id)`. |
| Recipient queue by status | `recipients(envelope_id,status,signing_order)`. |
| Fields for one document/page | `document_fields(document_id,page_number,id)`. Recipient field assignments use `document_fields(recipient_id,envelope_id,id)`. |
| Revision values | Unique `(field_id,recipient_id,envelope_revision_id)` prevents duplicate answers; `field_values(recipient_id,envelope_revision_id)` and `(envelope_revision_id,field_id)` support recipient/revision retrieval. |
| Revision history | Unique `(envelope_id,revision_number)` and `(envelope_id,created_at,id)` support lookup and deterministic pagination. |
| User template list | `templates(creator_id,status,created_at,id)` and `(creator_id,created_at,id)`. |
| Active signing session lookup / expiry cleanup | Unique token hash; normal recipient/revision and expiry indexes; partial indexes exclude revoked/completed sessions and speed expiration scans. |
| Audit timeline | `(envelope_id,created_at,id)` or `(template_id,created_at,id)`; actor and revision indexes support focused lookups. |
| Idempotency claim and retention | Unique `(user_id,operation,key)`; expiry index for cleanup. |
| PDF / outbox work and lease recovery | `(status,available_at,created_at,id)` for ordered eligible work; lock expiry indexes plus partial indexes limited to processing leases. |
| Upload cleanup | `(status,upload_expires_at)` plus a partial index over pending/uploaded assets with an expiry. |
| Asset object identity | Unique `(provider,bucket,object_key)` prevents duplicate metadata for the same provider object. |

No JSONB snapshot/metadata index is added: there is no query requirement for searching inside those payloads. Low-cardinality status indexes are only used as leading columns where paired with the queue's scheduling fields.

## Lifecycle diagrams

### Envelope

```mermaid
stateDiagram-v2
    [*] --> DRAFT
    DRAFT --> SENT: issue revision
    SENT --> IN_PROGRESS: recipient views or signs
    IN_PROGRESS --> FINALIZING: all required actions accepted
    FINALIZING --> COMPLETED: signed PDFs finalized
    SENT --> DECLINED: recipient declines
    IN_PROGRESS --> DECLINED: recipient declines
    DRAFT --> VOIDED: creator voids
    SENT --> VOIDED: creator voids
    IN_PROGRESS --> VOIDED: creator voids
    SENT --> EXPIRED: expiry reached
    IN_PROGRESS --> EXPIRED: expiry reached
    COMPLETED --> DRAFT: creator starts a later edit
    DRAFT --> SENT: issue a materially changed revision
```

The final transition is a new issue, not a rewrite of completed evidence. A materially changed agreement requires a new revision and fresh recipient consent; sessions bound to older revisions must not authorize signing the new revision. Creator authorization remains a future service rule and must not permit editing submitted values, revisions, audit events, or generated PDFs.

### Template copied into an independent envelope

```mermaid
flowchart LR
    T[Template configuration] -->|copy current config| E[New independent envelope]
    T -->|share immutable source asset references| A[FileAsset records]
    E --> D[Envelope documents]
    E --> R[Actual envelope recipients]
    D --> F[Envelope fields]
    R --> F
    E -. later template edits do not mutate .-> T
```

Copy all document/recipient/field configuration in a transaction; create new envelope-owned rows and map template role placeholders to actual recipients. Do not mutate a source template as part of this operation.

### Revision lifecycle

```mermaid
sequenceDiagram
    participant C as Creator configuration
    participant DB as PostgreSQL
    participant R as Immutable revision
    C->>DB: conditional structural update (configurationVersion)
    C->>DB: issue transaction creates snapshot and checksum
    DB->>R: insert next revisionNumber
    DB->>DB: update currentRevisionId to same-envelope revision
    Note over R: Existing revisions are never updated or deleted
    C->>DB: material edit after issue
    C->>DB: create a new revision only when reissued
```

The snapshot contains envelope configuration, signing mode, ordered document and immutable asset IDs/checksums, recipient identities/assignments/order, field identifiers/positions/types/configuration, required flags, and agreement-forming prefilled values. Canonical serialization and checksum calculation are future service responsibilities.

### Signing session and field value

```mermaid
flowchart LR
    S[SigningSession: token hash] -->|recipient_id + envelope_id| R[Recipient]
    S -->|revision_id + envelope_id| V[EnvelopeRevision]
    F[DocumentField configuration] -->|field and recipient composite FK| FV[FieldValue]
    R -->|recipient and envelope composite FK| FV
    V -->|revision and envelope composite FK| FV
    FV -->|optional attachment/signature asset| A[FileAsset]
    FV -->|DRAFT -> SUBMITTED once| I[Immutable submitted evidence]
```

### File asset

```mermaid
stateDiagram-v2
    [*] --> PENDING: create upload intent metadata
    PENDING --> UPLOADED: upload complete
    PENDING --> FAILED: upload fails or expires
    UPLOADED --> READY: verify size, MIME, signature and checksum
    UPLOADED --> FAILED: verification fails
    READY --> DELETED: soft-delete metadata after retention checks
    DELETED --> [*]
```

The Phase 2 storage adapter implements disabled-by-default private object operations, temporary upload intents, bounded PDF verification, immutable final keys and bounded cleanup. No bucket has been provisioned; enablement and the verified Neon compatibility limits are documented in [phase-two-apis.md](../implementation/phase-two-apis.md).

## Consistency, concurrency, and idempotency

- **Working configuration:** envelope, document, recipient, and field mutations increment `configuration_version`; document/recipient structural changes also increment `structural_version` while holding the envelope row lock. Field batch saves compare the structural generation, not the general configuration version, so ordinary field patches remain last-write-wins. All writes and audit events commit in the same transaction. Request-scoped GraphQL DataLoaders batch document, recipient, and field reads.
- **Issue/revision:** create the canonical snapshot and immutable revision, advance `current_revision_id`, and write any resulting outbox/job records atomically. The pointer's composite FK prevents a revision from another envelope being selected.
- **Reissue after material edits:** require fresh consent against the new revision and revoke/retire prior revision-bound sessions for further submissions; retain their submitted values and signing evidence unchanged.
- **Sign submission:** lock or conditionally update the recipient/revision state, validate current eligibility and required fields, insert submitted values, and append audit/outbox records in one short transaction. The database trigger prevents later mutation of submitted values.
- **Sequential signing:** enforce eligible signing order in the same transaction as submission, using row-level locking or atomic conditional updates; a normal read-then-write transaction is insufficient. Parallel mode can accept concurrent submissions, still requiring per-recipient idempotency.
- **Idempotency:** claim the unique `(user_id,operation,key)` row before processing; compare canonical request hashes; perform domain write and response record in the same transaction. Reusing the key with a different request hash must conflict. Never use idempotency response storage for credentials/tokens.
- **PDF job claim:** future workers atomically claim available jobs with a lease and unique lock token (typically `FOR UPDATE SKIP LOCKED` or conditional update), then generate outside the transaction. Lease expiry permits recovery; job uniqueness prevents duplicate logical generation for a revision.
- **Outbox:** write domain transition and outbox row together; claim rows with the same lease pattern and deliver only after commit. Delivery is at-least-once, so consumers must deduplicate.
- **Transactions:** keep database transactions short. Never perform network calls, storage transfers, email, or PDF generation inside a transaction. Use serializable transactions with bounded retries only where conditional/locking designs cannot express the invariant.
- **Last Write Wins and debounce:** client debounce reduces load but is not a consistency control. Every write still needs authorization, validation and an appropriate version/state predicate.

## Referential integrity and retention

- All new relations use restrictive deletes unless nulling nonessential ownership/provenance preserves the record (`template_id` on an envelope, optional user ownership, or optional outbox envelope). Audit references are restrictive so foreign-key actions cannot mutate append-only events.
- Working envelopes, documents, recipients, fields, templates, and assets are soft-deleted where the model has `deleted_at`; do not cascade-delete business history.
- Revisions, audit events, signed-document mappings, and submitted field values are append-only through database triggers. `FileAsset` object identity cannot be changed and its row cannot be hard-deleted.
- Composite foreign keys enforce document-field same-envelope membership, template-field same-template membership, revision/recipient consistency for values and sessions, same-envelope PDF job/revision association, and same-envelope signed output/document association.
- `IdempotencyKey.resource_id` is polymorphic; `AuditEvent`'s optional subject/actor combinations and matching actor type are service-level invariants.
- Revision snapshots store asset IDs as JSON; PostgreSQL cannot make JSON IDs into normal FKs. The current migration therefore keeps asset rows permanently and blocks hard deletion; the future retention service must additionally prevent physical object deletion while any issued snapshot or signed document references the object. Asset deletion is a privileged retention workflow, not ordinary CRUD.
- A creator's future full editing permission is an authorization rule, not a DB status constraint. It must never permit editing historical revisions, submitted values, audit rows, or signed assets.
- Applying soft delete and lifecycle transitions must not rely on `ON DELETE CASCADE`.

## Query shape and N+1 prevention

Schema design does not itself prevent N+1 queries. Envelope lists use a selective projection and stable keyset pagination; nested document and recipient GraphQL reads use request-scoped DataLoaders. Future nested services should:

1. Select only list fields and never load revision snapshots on normal envelope lists.
2. Paginate with stable `(created_at,id)` cursor ordering.
3. Use selective Prisma `select`/`include` and request-scoped GraphQL DataLoaders for repeated relation lookups.
4. Batch by IDs with `IN` predicates; do not query inside recipient/document/field loops.
5. Fetch only the requested envelope subgraph; paginate large audit, recipient, or document collections.
6. Measure query count and latency in endpoint tests before and after loader changes.

## Deletion and privacy notes

Audit metadata must be allowlisted and bounded; do not put document contents, access tokens, passwords, signature images, or unnecessary personal data in it. Audit foreign keys use `RESTRICT` because the append-only trigger prevents even referential `SET NULL` updates. Apply a legally reviewed account-retention/anonymization policy rather than directly deleting referenced users or mutating audit evidence.

## Remaining endpoint implementation roadmap

1. Template configuration and snapshot workflows, reusing the existing ownership, audit and idempotency patterns.
2. Field APIs, including restricted signing-session issuance, field reads and atomic submission.
3. Transactional PDF job/outbox creation, leased workers and immutable signed outputs.
4. Query-count/performance tests, security tests, failure/retry tests, and deployment/migration review before production rollout.

The Phase 2 support, Phase 3 single-document, and Phase 4 field migrations remain pending on the currently configured development database. Before enabling these APIs against a database, verify its migration status, review each SQL file, and apply pending migrations only to an isolated development database; never use a production target for migration testing.
