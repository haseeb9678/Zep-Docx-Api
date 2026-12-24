-- Approval required. Review both transactions before provisioning the shared-RDS development login.
-- First transaction: run as the authorized RDS operator in database zep.
BEGIN;
CREATE ROLE zep_docx_development NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
    NOREPLICATION NOBYPASSRLS NOINHERIT CONNECTION LIMIT 5;
GRANT CONNECT ON DATABASE zep TO zep_docx_development;
GRANT USAGE ON SCHEMA public TO zep_docx_development;
COMMIT;

-- Second transaction: run as zep_docx_migration, the application-table owner.
BEGIN;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.audit_events,
    public.auth_identities,
    public.auth_refresh_tokens,
    public.auth_security_tokens,
    public.auth_sessions,
    public.contacts,
    public.document_fields,
    public.documents,
    public.electronic_consents,
    public.envelope_revisions,
    public.envelopes,
    public.field_values,
    public.file_assets,
    public.finalization_artifacts,
    public.idempotency_keys,
    public.outbox_events,
    public.pdf_generation_jobs,
    public.recipients,
    public.revision_recipients,
    public.signature_artifacts,
    public.signed_documents,
    public.signing_sessions,
    public.template_documents,
    public.template_fields,
    public.template_recipients,
    public.templates,
    public.users
TO zep_docx_development;
COMMIT;

-- The current schema has no application sequences. The Prisma ledger is excluded.
-- The operator sets a strong password with psql \password zep_docx_development,
-- then enables login with ALTER ROLE zep_docx_development LOGIN after reviewing privileges.
