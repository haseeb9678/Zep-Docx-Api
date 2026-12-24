BEGIN;

GRANT SELECT ON TABLE public.file_assets TO zep_docx_runtime, zep_docx_development;
GRANT INSERT (id, owner_id, provider, bucket, object_key, temporary_object_key,
              original_filename, mime_type, size_bytes, purpose, status, upload_expires_at, created_at, updated_at),
      UPDATE (object_key, status, checksum, pdf_page_count, verified_at, updated_at, deleted_at, temporary_cleaned_at)
ON TABLE public.file_assets TO zep_docx_runtime, zep_docx_development;

GRANT INSERT (id, actor_user_id, actor_type, event_type, entity_type, entity_id,
              metadata, ip_address, user_agent, request_id, created_at),
      SELECT (id)
ON TABLE public.audit_events TO zep_docx_runtime, zep_docx_development;

GRANT SELECT (id, email, first_name, last_name, avatar_url, role, status,
              email_verified_at, last_login_at, created_at, updated_at),
      UPDATE (first_name, last_name, avatar_url, updated_at)
ON TABLE public.users TO zep_docx_runtime, zep_docx_development;

COMMIT;
