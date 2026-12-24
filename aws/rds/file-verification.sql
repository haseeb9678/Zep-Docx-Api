-- Apply only after approval using zep_docx_migration over the private SSM tunnel.
BEGIN;
GRANT UPDATE (object_key) ON TABLE public.file_assets TO zep_docx_runtime, zep_docx_development;
GRANT SELECT,
 INSERT (id, event_type, aggregate_type, aggregate_id, payload, status, attempts, available_at, created_at, updated_at),
 UPDATE (status, attempts, available_at, locked_at, lock_expires_at, lock_token, processed_at, last_error, updated_at)
ON TABLE public.outbox_events TO zep_docx_runtime, zep_docx_development;
COMMIT;
