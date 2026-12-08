CREATE TYPE "RevisionRecipientStatus" AS ENUM (
    'WAITING',
    'ELIGIBLE',
    'INVITED',
    'VIEWED',
    'COMPLETED',
    'DECLINED',
    'VOIDED',
    'EXPIRED',
    'SUPERSEDED'
);

ALTER TABLE "envelope_revisions"
ADD COLUMN "configuration_version" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "content_hash" CHAR(64) NOT NULL DEFAULT '0000000000000000000000000000000000000000000000000000000000000000',
ADD COLUMN "issued_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "reason" TEXT;

ALTER TABLE "envelope_revisions"
ADD CONSTRAINT "envelope_revisions_configuration_version_positive_check"
    CHECK ("configuration_version" > 0),
ADD CONSTRAINT "envelope_revisions_content_hash_sha256_check"
    CHECK (btrim("content_hash") ~ '^[0-9a-f]{64}$');

CREATE TABLE "revision_recipients" (
    "id" UUID NOT NULL,
    "envelope_id" UUID NOT NULL,
    "envelope_revision_id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "role" "RecipientRole" NOT NULL,
    "signing_order" INTEGER NOT NULL,
    "status" "RevisionRecipientStatus" NOT NULL DEFAULT 'WAITING',
    "invited_at" TIMESTAMPTZ(3),
    "viewed_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "declined_at" TIMESTAMPTZ(3),
    "voided_at" TIMESTAMPTZ(3),
    "expired_at" TIMESTAMPTZ(3),
    "superseded_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "revision_recipients_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "revision_recipients"
ADD CONSTRAINT "revision_recipients_signing_order_nonnegative_check"
    CHECK ("signing_order" >= 0),
ADD CONSTRAINT "revision_recipients_revision_fk"
    FOREIGN KEY ("envelope_revision_id", "envelope_id")
    REFERENCES "envelope_revisions"("id", "envelope_id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "revision_recipients_recipient_fk"
    FOREIGN KEY ("recipient_id", "envelope_id")
    REFERENCES "recipients"("id", "envelope_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "revision_recipients_envelope_revision_id_recipient_id_key"
ON "revision_recipients"("envelope_revision_id", "recipient_id");

CREATE UNIQUE INDEX "revision_recipients_id_envelope_revision_id_envelope_id_key"
ON "revision_recipients"("id", "envelope_revision_id", "envelope_id");

CREATE INDEX "revision_recipients_envelope_revision_id_signing_order_id_idx"
ON "revision_recipients"("envelope_revision_id", "signing_order", "id");

CREATE INDEX "revision_recipients_recipient_id_envelope_revision_id_idx"
ON "revision_recipients"("recipient_id", "envelope_revision_id");

CREATE INDEX "revision_recipients_status_signing_order_idx"
ON "revision_recipients"("status", "signing_order");

ALTER TABLE "signing_sessions"
ADD COLUMN "revision_recipient_id" UUID,
ADD COLUMN "purpose" VARCHAR(50) NOT NULL DEFAULT 'SIGNING';

ALTER TABLE "signing_sessions"
ADD CONSTRAINT "signing_sessions_purpose_check"
    CHECK ("purpose" IN ('SIGNING')),
ADD CONSTRAINT "signing_sessions_revision_recipient_fk"
    FOREIGN KEY ("revision_recipient_id")
    REFERENCES "revision_recipients"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "signing_sessions_revision_recipient_id_expires_at_idx"
ON "signing_sessions"("revision_recipient_id", "expires_at");

CREATE INDEX "envelope_revisions_envelope_id_revision_number_idx"
ON "envelope_revisions"("envelope_id", "revision_number");
