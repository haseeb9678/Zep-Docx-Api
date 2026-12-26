-- REVIEW ONLY. zep-doc-prod / zep / public. Read-only audit 2026-12-26T08:28:29.999Z
-- Effective permissions absent on zep_docx_runtime. Requires explicit approval.
BEGIN;
DO $$ BEGIN IF current_database() <> 'zep' OR current_user <> 'zep_docx_migration' THEN RAISE EXCEPTION 'Unexpected target'; END IF; END; $$;
GRANT SELECT ("id", "owner_id", "first_name", "last_name", "email", "phone", "company", "job_title", "notes", "created_at", "updated_at"),
      INSERT ("id", "owner_id", "first_name", "last_name", "email", "phone", "company", "job_title", "notes", "updated_at"),
      UPDATE ("first_name", "last_name", "email", "phone", "company", "job_title", "notes", "updated_at")
ON public.contacts TO zep_docx_runtime;
GRANT DELETE ON public.contacts TO zep_docx_runtime;
GRANT SELECT ("template_id", "subject", "message", "signing_mode", "share_submitted_fields", "configuration_version", "structural_version", "issued_configuration_version", "completed_at", "voided_at"),
      INSERT ("id", "creator_id", "template_id", "title", "subject", "message", "status", "signing_mode", "current_revision_id", "updated_at"),
      UPDATE ("title", "subject", "message", "signing_mode", "share_submitted_fields", "current_revision_id", "configuration_version", "structural_version", "issued_configuration_version", "expires_at", "sent_at", "voided_at", "deleted_at")
ON public.envelopes TO zep_docx_runtime;
GRANT SELECT ("id", "envelope_id", "source_asset_id", "original_asset_id", "name", "page_count", "sort_order", "created_at", "updated_at", "deleted_at"),
      INSERT ("id", "envelope_id", "source_asset_id", "original_asset_id", "name", "page_count", "sort_order", "updated_at"),
      UPDATE ("source_asset_id", "original_asset_id", "name", "page_count", "deleted_at", "updated_at")
ON public.documents TO zep_docx_runtime;
GRANT SELECT ("envelope_id", "user_id", "email", "phone", "company", "job_title", "role", "signing_order", "color_index", "status", "viewed_at", "signed_at", "declined_at", "decline_reason", "created_at", "updated_at", "deleted_at"),
      INSERT ("id", "envelope_id", "user_id", "name", "email", "phone", "company", "job_title", "role", "signing_order", "color_index", "status", "updated_at"),
      UPDATE ("name", "email", "phone", "company", "job_title", "role", "signing_order", "color_index", "deleted_at", "updated_at")
ON public.recipients TO zep_docx_runtime;
GRANT SELECT ("id", "envelope_id", "document_id", "recipient_id", "type", "label", "placeholder", "page_number", "x", "y", "width", "height", "required", "read_only", "value_source", "configuration", "radio_group_id", "created_at", "updated_at", "deleted_at"),
      INSERT ("id", "envelope_id", "document_id", "recipient_id", "type", "label", "placeholder", "page_number", "x", "y", "width", "height", "required", "read_only", "value_source", "configuration", "radio_group_id", "updated_at"),
      UPDATE ("recipient_id", "type", "label", "placeholder", "page_number", "x", "y", "width", "height", "required", "read_only", "value_source", "configuration", "radio_group_id", "deleted_at", "updated_at")
ON public.document_fields TO zep_docx_runtime;
GRANT SELECT ("id", "creator_id", "name", "description", "subject", "message", "signing_mode", "status", "configuration_version", "structural_version", "created_at", "updated_at", "deleted_at"),
      INSERT ("id", "creator_id", "name", "description", "subject", "message", "signing_mode", "status", "updated_at"),
      UPDATE ("name", "description", "subject", "message", "signing_mode", "status", "configuration_version", "structural_version", "deleted_at", "updated_at")
ON public.templates TO zep_docx_runtime;
GRANT SELECT ("id", "template_id", "source_asset_id", "original_asset_id", "name", "page_count", "sort_order", "created_at", "updated_at", "deleted_at"),
      INSERT ("id", "template_id", "source_asset_id", "original_asset_id", "name", "page_count", "sort_order", "updated_at"),
      UPDATE ("source_asset_id", "original_asset_id", "name", "page_count", "deleted_at", "updated_at")
ON public.template_documents TO zep_docx_runtime;
GRANT SELECT ("id", "template_id", "role_name", "role", "default_name", "default_email", "signing_order", "color_index", "created_at", "updated_at", "deleted_at"),
      INSERT ("id", "template_id", "role_name", "role", "default_name", "default_email", "signing_order", "color_index", "updated_at"),
      UPDATE ("role_name", "role", "default_name", "default_email", "signing_order", "color_index", "deleted_at", "updated_at")
ON public.template_recipients TO zep_docx_runtime;
GRANT SELECT ("id", "template_id", "template_document_id", "template_recipient_id", "type", "label", "placeholder", "page_number", "x", "y", "width", "height", "required", "read_only", "value_source", "configuration", "radio_group_id", "created_at", "updated_at", "deleted_at"),
      INSERT ("id", "template_id", "template_document_id", "template_recipient_id", "type", "label", "placeholder", "page_number", "x", "y", "width", "height", "required", "read_only", "value_source", "configuration", "radio_group_id", "updated_at"),
      UPDATE ("template_recipient_id", "type", "label", "placeholder", "page_number", "x", "y", "width", "height", "required", "read_only", "value_source", "configuration", "radio_group_id", "deleted_at", "updated_at")
ON public.template_fields TO zep_docx_runtime;
GRANT INSERT ("id", "envelope_id", "revision_number", "created_by_id", "configuration_version", "content_hash", "issued_at", "reason", "snapshot", "snapshot_checksum", "snapshot_schema_version")
ON public.envelope_revisions TO zep_docx_runtime;
GRANT INSERT ("id", "envelope_id", "envelope_revision_id", "recipient_id", "name", "email", "role", "signing_order", "status", "invited_at", "updated_at"),
      UPDATE ("viewed_at", "completed_at", "declined_at", "voided_at", "superseded_at")
ON public.revision_recipients TO zep_docx_runtime;
GRANT SELECT ("recipient_id", "revision_recipient_id", "purpose", "token_hash", "last_accessed_at", "credential_hash", "credential_expires_at", "created_at"),
      INSERT ("id", "envelope_id", "recipient_id", "revision_recipient_id", "envelope_revision_id", "purpose", "token_hash", "expires_at", "created_at"),
      UPDATE ("last_accessed_at", "completed_at", "credential_hash", "credential_expires_at")
ON public.signing_sessions TO zep_docx_runtime;
GRANT INSERT ("id", "envelope_id", "envelope_revision_id", "revision_recipient_id", "signing_session_id", "policy_version", "consent_text_hash", "ip_address", "user_agent")
ON public.electronic_consents TO zep_docx_runtime;
GRANT INSERT ("id", "envelope_id", "envelope_revision_id", "revision_recipient_id", "type", "asset_id", "adopted_text", "style_id", "rendering_version", "checksum")
ON public.signature_artifacts TO zep_docx_runtime;
GRANT INSERT ("id", "envelope_id", "field_id", "recipient_id", "envelope_revision_id", "revision_recipient_id", "value", "signature_artifact_id", "status", "submitted_at", "updated_at"),
      UPDATE ("value", "signature_artifact_id", "revision_recipient_id", "status", "submitted_at", "updated_at")
ON public.field_values TO zep_docx_runtime;
GRANT SELECT ("template_id", "entity_type", "entity_id", "metadata", "user_agent", "request_id"),
      INSERT ("template_id")
ON public.audit_events TO zep_docx_runtime;
GRANT SELECT ("id", "user_id", "recipient_actor_id", "key", "operation", "request_hash", "status", "resource_id", "response_status", "response_body", "expires_at", "created_at", "updated_at"),
      INSERT ("id", "user_id", "recipient_actor_id", "key", "operation", "request_hash", "status", "expires_at", "updated_at"),
      UPDATE ("request_hash", "status", "resource_id", "response_status", "response_body", "expires_at", "updated_at")
ON public.idempotency_keys TO zep_docx_runtime;
GRANT INSERT ("status", "attempts")
ON public.pdf_generation_jobs TO zep_docx_runtime;
COMMIT;
