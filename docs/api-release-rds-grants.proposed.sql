-- Review only. Target zep on zep-doc-prod through the approved private tunnel.
-- Execute only after approval as zep_docx_migration. See api-release-rds-grant-review.md.
BEGIN;
DO $guard$
BEGIN
    IF current_database() <> 'zep' OR current_user <> 'zep_docx_migration' THEN
        RAISE EXCEPTION 'Expected the zep database and zep_docx_migration role';
    END IF;
END;
$guard$;

-- Cognito provisioning, workspace identity, session rotation, and account rate limits.
GRANT CONNECT ON DATABASE zep TO zep_docx_runtime;
GRANT USAGE ON SCHEMA public TO zep_docx_runtime;
GRANT SELECT (id, email, first_name, last_name, avatar_url, role, status,
              email_verified_at, last_login_at, created_at, updated_at),
      INSERT (id, email, first_name, last_name, email_verified_at, role, status, updated_at),
      UPDATE (first_name, last_name, avatar_url, updated_at)
ON public.users TO zep_docx_runtime;
GRANT SELECT (id, "userId", provider, provider_subject, created_at, updated_at),
      INSERT (id, "userId", provider, provider_subject, updated_at)
ON public.auth_identities TO zep_docx_runtime;
GRANT SELECT (id, "userId", refresh_token_hash, expires_at, absolute_expires_at,
              revoked_at, ip_address, user_agent, created_at),
      INSERT (id, "userId", refresh_token_hash, expires_at, absolute_expires_at, updated_at),
      UPDATE (refresh_token_hash, revoked_at, updated_at)
ON public.auth_sessions TO zep_docx_runtime;
GRANT SELECT (action, subject_hash, bucket, attempts),
      INSERT (action, subject_hash, bucket, attempts),
      UPDATE (bucket, attempts, updated_at)
ON public.cognito_auth_limits TO zep_docx_runtime;

-- Contacts, draft envelopes, source documents, recipient order, and editable fields.
GRANT SELECT (id, owner_id, first_name, last_name, email, phone, company, job_title,
              notes, created_at, updated_at),
      INSERT (id, owner_id, first_name, last_name, email, phone, company, job_title, notes, updated_at),
      UPDATE (first_name, last_name, email, phone, company, job_title, notes, updated_at)
ON public.contacts TO zep_docx_runtime;
GRANT DELETE ON public.contacts TO zep_docx_runtime;
GRANT SELECT (id, creator_id, template_id, title, subject, message, status, signing_mode,
              share_submitted_fields, current_revision_id, configuration_version, structural_version,
              issued_configuration_version, expires_at, sent_at, completed_at, voided_at,
              created_at, updated_at, deleted_at),
      INSERT (id, creator_id, template_id, title, subject, message, status, signing_mode,
              current_revision_id, updated_at),
      UPDATE (title, subject, message, status, signing_mode, share_submitted_fields,
              current_revision_id, configuration_version, structural_version,
              issued_configuration_version, expires_at, sent_at, completed_at, voided_at,
              updated_at, deleted_at)
ON public.envelopes TO zep_docx_runtime;
GRANT SELECT (id, envelope_id, source_asset_id, original_asset_id, name, page_count,
              sort_order, created_at, updated_at, deleted_at),
      INSERT (id, envelope_id, source_asset_id, original_asset_id, name, page_count, sort_order, updated_at),
      UPDATE (source_asset_id, original_asset_id, name, page_count, deleted_at, updated_at)
ON public.documents TO zep_docx_runtime;
GRANT SELECT (id, envelope_id, user_id, name, email, phone, company, job_title, role,
              signing_order, color_index, status, viewed_at, signed_at, declined_at, decline_reason,
              created_at, updated_at, deleted_at),
      INSERT (id, envelope_id, user_id, name, email, phone, company, job_title, role,
              signing_order, color_index, status, updated_at),
      UPDATE (name, email, phone, company, job_title, role, signing_order, color_index, deleted_at, updated_at)
ON public.recipients TO zep_docx_runtime;
GRANT SELECT (id, envelope_id, document_id, recipient_id, type, label, placeholder, page_number,
              x, y, width, height, required, read_only, value_source, configuration, radio_group_id,
              created_at, updated_at, deleted_at),
      INSERT (id, envelope_id, document_id, recipient_id, type, label, placeholder, page_number,
              x, y, width, height, required, read_only, value_source, configuration, radio_group_id, updated_at),
      UPDATE (recipient_id, type, label, placeholder, page_number, x, y, width, height, required,
              read_only, value_source, configuration, radio_group_id, deleted_at, updated_at)
ON public.document_fields TO zep_docx_runtime;

-- Template authoring, duplication, assignment, and materialization into an envelope.
GRANT SELECT (id, creator_id, name, description, subject, message, signing_mode, status,
              configuration_version, structural_version, created_at, updated_at, deleted_at),
      INSERT (id, creator_id, name, description, subject, message, signing_mode, status, updated_at),
      UPDATE (name, description, subject, message, signing_mode, status,
              configuration_version, structural_version, deleted_at, updated_at)
ON public.templates TO zep_docx_runtime;
GRANT SELECT (id, template_id, source_asset_id, original_asset_id, name, page_count, sort_order,
              created_at, updated_at, deleted_at),
      INSERT (id, template_id, source_asset_id, original_asset_id, name, page_count, sort_order, updated_at),
      UPDATE (source_asset_id, original_asset_id, name, page_count, deleted_at, updated_at)
ON public.template_documents TO zep_docx_runtime;
GRANT SELECT (id, template_id, role_name, role, default_name, default_email, signing_order,
              color_index, created_at, updated_at, deleted_at),
      INSERT (id, template_id, role_name, role, default_name, default_email, signing_order, color_index, updated_at),
      UPDATE (role_name, role, default_name, default_email, signing_order, color_index, deleted_at, updated_at)
ON public.template_recipients TO zep_docx_runtime;
GRANT SELECT (id, template_id, template_document_id, template_recipient_id, type, label, placeholder,
              page_number, x, y, width, height, required, read_only, value_source, configuration,
              radio_group_id, created_at, updated_at, deleted_at),
      INSERT (id, template_id, template_document_id, template_recipient_id, type, label, placeholder,
              page_number, x, y, width, height, required, read_only, value_source, configuration, radio_group_id, updated_at),
      UPDATE (template_recipient_id, type, label, placeholder, page_number, x, y, width, height,
              required, read_only, value_source, configuration, radio_group_id, deleted_at, updated_at)
ON public.template_fields TO zep_docx_runtime;

-- Issued revisions, invitation exchange, evidence, and draft-to-submitted transitions.
GRANT SELECT (id, envelope_id, revision_number, created_by_id, configuration_version, content_hash,
              issued_at, reason, snapshot, snapshot_checksum, snapshot_schema_version, created_at),
      INSERT (id, envelope_id, revision_number, created_by_id, configuration_version, content_hash,
              issued_at, reason, snapshot, snapshot_checksum, snapshot_schema_version)
ON public.envelope_revisions TO zep_docx_runtime;
GRANT SELECT (id, envelope_id, envelope_revision_id, recipient_id, name, email, role, signing_order,
              status, invited_at, viewed_at, completed_at, declined_at, voided_at, expired_at,
              superseded_at, created_at, updated_at),
      INSERT (id, envelope_id, envelope_revision_id, recipient_id, name, email, role,
              signing_order, status, invited_at, updated_at),
      UPDATE (status, invited_at, viewed_at, completed_at, declined_at, voided_at, expired_at, superseded_at, updated_at)
ON public.revision_recipients TO zep_docx_runtime;
GRANT SELECT (id, envelope_id, recipient_id, revision_recipient_id, envelope_revision_id, purpose,
              token_hash, expires_at, last_accessed_at, completed_at, revoked_at, credential_hash,
              credential_expires_at, created_at),
      INSERT (id, envelope_id, recipient_id, revision_recipient_id, envelope_revision_id,
              purpose, token_hash, expires_at, created_at),
      UPDATE (last_accessed_at, completed_at, revoked_at, credential_hash, credential_expires_at)
ON public.signing_sessions TO zep_docx_runtime;
GRANT SELECT (id, envelope_id, envelope_revision_id, revision_recipient_id, signing_session_id,
              policy_version, consent_text_hash, accepted_at, ip_address, user_agent),
      INSERT (id, envelope_id, envelope_revision_id, revision_recipient_id, signing_session_id,
              policy_version, consent_text_hash, ip_address, user_agent)
ON public.electronic_consents TO zep_docx_runtime;
GRANT SELECT (id, envelope_id, envelope_revision_id, revision_recipient_id, type, asset_id,
              adopted_text, style_id, rendering_version, checksum, created_at),
      INSERT (id, envelope_id, envelope_revision_id, revision_recipient_id, type, asset_id,
              adopted_text, style_id, rendering_version, checksum)
ON public.signature_artifacts TO zep_docx_runtime;
GRANT SELECT (id, envelope_id, field_id, recipient_id, envelope_revision_id, revision_recipient_id,
              value, asset_id, signature_artifact_id, status, submitted_at, created_at, updated_at),
      INSERT (id, envelope_id, field_id, recipient_id, envelope_revision_id, revision_recipient_id,
              value, signature_artifact_id, status, submitted_at, updated_at),
      UPDATE (value, signature_artifact_id, revision_recipient_id, status, submitted_at, updated_at)
ON public.field_values TO zep_docx_runtime;

-- Upload verification, immutable audit history, and idempotent request recovery.
GRANT SELECT (id, owner_id, provider, bucket, object_key, temporary_object_key, pdf_page_count,
              original_filename, mime_type, size_bytes, checksum, purpose, status, verified_at,
              upload_expires_at, created_at, updated_at, deleted_at, temporary_cleaned_at),
      INSERT (id, owner_id, provider, bucket, object_key, temporary_object_key, pdf_page_count,
              original_filename, mime_type, size_bytes, checksum, purpose, status,
              verified_at, upload_expires_at, updated_at),
      UPDATE (pdf_page_count, checksum, status, verified_at, updated_at, deleted_at, temporary_cleaned_at)
ON public.file_assets TO zep_docx_runtime;
GRANT SELECT (id, envelope_id, template_id, envelope_revision_id, actor_user_id,
              actor_recipient_id, actor_type, event_type, entity_type, entity_id, metadata,
              ip_address, user_agent, request_id, created_at),
      INSERT (id, envelope_id, template_id, envelope_revision_id, actor_user_id,
              actor_recipient_id, actor_type, event_type, entity_type, entity_id, metadata,
              ip_address, user_agent, request_id)
ON public.audit_events TO zep_docx_runtime;
GRANT SELECT (id, user_id, recipient_actor_id, key, operation, request_hash, status, resource_id,
              response_status, response_body, expires_at, created_at, updated_at),
      INSERT (id, user_id, recipient_actor_id, key, operation, request_hash, status, expires_at, updated_at),
      UPDATE (request_hash, status, resource_id, response_status, response_body, expires_at, updated_at)
ON public.idempotency_keys TO zep_docx_runtime;

-- The deployed worker and API share this PostgreSQL role. Keep worker job processing intact.
GRANT SELECT (id, envelope_id, event_type, aggregate_type, aggregate_id, payload, status,
              attempts, available_at, locked_at, lock_expires_at, lock_token, processed_at,
              last_error, created_at, updated_at),
      INSERT (id, envelope_id, event_type, aggregate_type, aggregate_id, payload, status,
              attempts, available_at, updated_at),
      UPDATE (payload, status, attempts, available_at, locked_at, lock_expires_at, lock_token,
              processed_at, last_error, updated_at)
ON public.outbox_events TO zep_docx_runtime;
GRANT SELECT (id, envelope_revision_id, envelope_id, status, attempts, max_attempts, available_at,
              locked_at, lock_expires_at, lock_token, claim_version, processing_stage, signed_checkpoint,
              started_at, completed_at, last_error_code, last_error, created_at, updated_at),
      INSERT (id, envelope_revision_id, envelope_id, status, attempts, updated_at),
      UPDATE (status, attempts, available_at, locked_at, lock_expires_at, lock_token,
              claim_version, processing_stage, signed_checkpoint, started_at, completed_at,
              last_error_code, last_error, updated_at)
ON public.pdf_generation_jobs TO zep_docx_runtime;
GRANT SELECT (id, job_id, envelope_id),
      INSERT (id, envelope_id, job_id, document_id, asset_id)
ON public.signed_documents TO zep_docx_runtime;
GRANT SELECT (id, envelope_id, envelope_revision_id, job_id, asset_id, artifact_type,
              filename, mime_type, size_bytes, page_count, checksum_sha256, rendering_version,
              generated_at, published_at),
      INSERT (id, envelope_id, envelope_revision_id, job_id, asset_id, artifact_type,
              filename, mime_type, size_bytes, page_count, checksum_sha256, rendering_version, published_at)
ON public.finalization_artifacts TO zep_docx_runtime;

COMMIT;
