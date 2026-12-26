# API release database grant review

Target database `zep` on the existing private RDS instance `zep-doc-prod`, schema `public`. Connect through the existing SSM tunnel as `zep_docx_migration`. The recipient is the existing `zep_docx_runtime` role.

The previous live read-only check established effective access at the table/action level. The checked-in [worker grants](../aws/rds/background-jobs.sql) show the intended column lists for the worker. Those lists are the source for the column-level baseline below. Live column ACLs, role memberships, and migration-role grant authority were not re-queried for this review.

| Table | Previous live result | Why the API needs the proposed grant |
| --- | --- | --- |
| `public.contacts` | No SELECT, INSERT, or UPDATE access | Directory list and lookup read all current Contact fields. Count, search, sort, and ownership use the same columns. |
| `public.templates` | No SELECT, INSERT, or UPDATE access | List, ownership lookup, filtering, and cursor pagination read the template summary and use `deleted_at` as a predicate. |
| `public.envelopes` | Column SELECT/UPDATE present. No INSERT access. | Draft creation and creation from a template supply the listed columns. Prisma supplies the UUID and `updated_at`. Create and list also need the additional summary fields in the SELECT grant. |
| `public.signing_sessions` | Column SELECT/UPDATE present. No INSERT access. | Issuance and resend write invitation identifiers, digest, purpose, and timestamps. Invitation exchange reads the session and updates only the credential digest, its expiry, and the last access timestamp. Signing completion updates `completed_at`. |
| `public.electronic_consents` | SELECT present. No INSERT or UPDATE access. | Consent acceptance creates an actor- and revision-bound record. Prisma supplies its UUID and PostgreSQL supplies `accepted_at`. Existing SELECT supports the replay check and INSERT RETURNING. |

## Proposed SQL for review

This proposal covers the five audited tables and includes the column reads needed by their inspected create, list, and exchange queries. Apply only after approval and confirmation of the live column grants and grant authority.

```sql
BEGIN;

GRANT SELECT (id, owner_id, first_name, last_name, email, phone, company,
              job_title, notes, created_at, updated_at)
ON TABLE public.contacts TO zep_docx_runtime;

GRANT SELECT (id, creator_id, name, description, subject, message, signing_mode,
              status, configuration_version, structural_version, created_at,
              updated_at, deleted_at)
ON TABLE public.templates TO zep_docx_runtime;

GRANT INSERT (id, creator_id, template_id, title, subject, message, status,
              signing_mode, current_revision_id, updated_at),
      SELECT (subject, message, signing_mode, share_submitted_fields,
              configuration_version, structural_version, issued_configuration_version,
              expires_at, voided_at)
ON TABLE public.envelopes TO zep_docx_runtime;

GRANT INSERT (id, envelope_id, envelope_revision_id, revision_recipient_id,
              recipient_id, purpose, token_hash, expires_at, created_at),
      SELECT (recipient_id, revision_recipient_id, purpose, token_hash,
              last_accessed_at, credential_hash, credential_expires_at, created_at),
      UPDATE (credential_hash, credential_expires_at, last_accessed_at, completed_at)
ON TABLE public.signing_sessions TO zep_docx_runtime;

GRANT INSERT (id, envelope_id, envelope_revision_id, revision_recipient_id,
              signing_session_id, policy_version, consent_text_hash, ip_address, user_agent)
ON TABLE public.electronic_consents TO zep_docx_runtime;

COMMIT;
```

## Related privileges to verify before release

- The five tables use UUIDs supplied by Prisma or the application. Their inspected inserts need no sequence privilege. Existing schema access and referenced enum usage must remain available.
- Template listing joins `public.template_recipients` to count active recipients. It requires SELECT on `template_id` and `deleted_at`. Template changes use `templates`, `template_recipients`, `template_documents`, and `template_fields`. The template row lock also needs UPDATE privilege on at least one column. Contact writes call create, update, and hard delete on `public.contacts`. Those management privileges are outside this five-table grant proposal.
- Envelope creation reads and writes `public.idempotency_keys` and inserts `public.audit_events` in the same transaction. Verify the audit INSERT columns and Prisma RETURNING projection. Document and template application also access `documents`, `document_fields`, `recipients`, and `file_assets`.
- Issuance inserts into `envelope_revisions`, `revision_recipients`, and `outbox_events` and updates version and state on `envelopes`. Invitation exchange loads the corresponding `recipients`, `revision_recipients`, `envelope_revisions`, and `envelopes` rows and updates `revision_recipients.viewed_at`. Consent writes audit evidence. Field entry and signing completion additionally write `field_values` and `signature_artifacts`.
- Confirm effective privileges for these related operations and compare exact application projections before proposing a further grant. The previous live check already found missing INSERT on `envelope_revisions`, `recipients`, `field_values`, and `signature_artifacts`. The SQL above alone is insufficient for end-to-end workspace and signing writes.
