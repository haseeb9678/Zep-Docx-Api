DO $$
BEGIN
    IF to_regclass('"envelope_revisions_envelope_id_revision_number_idx"') IS NOT NULL THEN
        DROP INDEX "envelope_revisions_envelope_id_revision_number_idx";
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = to_regclass('revision_recipients')
          AND conname = 'revision_recipients_recipient_fk'
    ) THEN
        ALTER TABLE "revision_recipients"
        RENAME CONSTRAINT "revision_recipients_recipient_fk"
        TO "revision_recipients_recipient_id_envelope_id_fkey";
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = to_regclass('revision_recipients')
          AND conname = 'revision_recipients_revision_fk'
    ) THEN
        ALTER TABLE "revision_recipients"
        RENAME CONSTRAINT "revision_recipients_revision_fk"
        TO "revision_recipients_envelope_revision_id_envelope_id_fkey";
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = to_regclass('signing_sessions')
          AND conname = 'signing_sessions_revision_recipient_fk'
    ) THEN
        ALTER TABLE "signing_sessions"
        RENAME CONSTRAINT "signing_sessions_revision_recipient_fk"
        TO "signing_sessions_revision_recipient_id_fkey";
    END IF;
END
$$;
