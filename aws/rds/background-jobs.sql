BEGIN;

GRANT SELECT, INSERT (id, envelope_id, envelope_revision_id, created_at, updated_at),
      UPDATE (status, attempts, available_at, locked_at, lock_expires_at, lock_token, claim_version,
              processing_stage, signed_checkpoint, started_at, completed_at, last_error_code, last_error, updated_at)
ON TABLE public.pdf_generation_jobs TO zep_docx_runtime;

GRANT SELECT,
      INSERT (id, envelope_id, event_type, aggregate_type, aggregate_id, payload, status, attempts, available_at, created_at, updated_at),
      UPDATE (status, attempts, available_at, locked_at, lock_expires_at, lock_token, processed_at, last_error, payload, updated_at)
ON TABLE public.outbox_events TO zep_docx_runtime;

GRANT SELECT (id, creator_id, status, title, current_revision_id, created_at, sent_at, expires_at, deleted_at, updated_at),
      UPDATE (status, completed_at, updated_at)
ON TABLE public.envelopes TO zep_docx_runtime;

GRANT SELECT ON TABLE public.envelope_revisions, public.field_values, public.signature_artifacts,
                      public.electronic_consents, public.revision_recipients TO zep_docx_runtime;
GRANT UPDATE (status, invited_at, expired_at, updated_at) ON TABLE public.revision_recipients TO zep_docx_runtime;
GRANT SELECT (id, name) ON TABLE public.recipients TO zep_docx_runtime;

GRANT SELECT (id, envelope_id, envelope_revision_id, revoked_at, completed_at, expires_at),
      UPDATE (revoked_at)
ON TABLE public.signing_sessions TO zep_docx_runtime;

GRANT SELECT (id, job_id, envelope_id), INSERT (id, envelope_id, job_id, document_id, asset_id, created_at)
ON TABLE public.signed_documents TO zep_docx_runtime;
GRANT SELECT, INSERT (id, envelope_id, envelope_revision_id, job_id, asset_id, artifact_type,
                      filename, mime_type, size_bytes, page_count, checksum_sha256, rendering_version, generated_at, published_at)
ON TABLE public.finalization_artifacts TO zep_docx_runtime;

GRANT INSERT (checksum, verified_at, pdf_page_count) ON TABLE public.file_assets TO zep_docx_runtime;
GRANT SELECT (id, envelope_id, envelope_revision_id, actor_user_id, actor_recipient_id,
              actor_type, event_type, ip_address, created_at),
      INSERT (envelope_id, envelope_revision_id, actor_recipient_id)
ON TABLE public.audit_events TO zep_docx_runtime;

COMMIT;
