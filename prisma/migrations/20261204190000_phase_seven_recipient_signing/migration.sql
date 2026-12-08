ALTER TABLE "signing_sessions"
ADD COLUMN "credential_hash" CHAR(64),
ADD COLUMN "credential_expires_at" TIMESTAMPTZ(3);

CREATE UNIQUE INDEX "signing_sessions_credential_hash_key"
ON "signing_sessions"("credential_hash")
WHERE "credential_hash" IS NOT NULL;

ALTER TABLE "signing_sessions"
ADD CONSTRAINT "signing_sessions_credential_hash_sha256_check"
CHECK ("credential_hash" IS NULL OR btrim("credential_hash") ~ '^[0-9a-f]{64}$');

ALTER TABLE "field_values"
ADD COLUMN "revision_recipient_id" UUID;

ALTER TABLE "field_values"
ADD CONSTRAINT "field_values_revision_recipient_fk"
FOREIGN KEY ("revision_recipient_id")
REFERENCES "revision_recipients"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "field_values_revision_recipient_id_envelope_revision_id_idx"
ON "field_values"("revision_recipient_id", "envelope_revision_id");

CREATE INDEX "field_values_field_id_envelope_revision_id_idx"
ON "field_values"("field_id", "envelope_revision_id");

CREATE TABLE "electronic_consents" (
    "id" UUID NOT NULL,
    "envelope_id" UUID NOT NULL,
    "envelope_revision_id" UUID NOT NULL,
    "revision_recipient_id" UUID NOT NULL,
    "signing_session_id" UUID NOT NULL,
    "policy_version" VARCHAR(100) NOT NULL,
    "consent_text_hash" CHAR(64) NOT NULL,
    "accepted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ip_address" VARCHAR(45),
    "user_agent" TEXT,
    CONSTRAINT "electronic_consents_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "electronic_consents"
ADD CONSTRAINT "electronic_consents_revision_recipient_fk"
FOREIGN KEY ("revision_recipient_id")
REFERENCES "revision_recipients"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "electronic_consents_session_fk"
FOREIGN KEY ("signing_session_id")
REFERENCES "signing_sessions"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "electronic_consents_consent_hash_check"
CHECK (btrim("consent_text_hash") ~ '^[0-9a-f]{64}$');

CREATE UNIQUE INDEX "electronic_consents_revision_recipient_id_envelope_revision_id_policy_version_key"
ON "electronic_consents"("revision_recipient_id", "envelope_revision_id", "policy_version");

CREATE INDEX "electronic_consents_envelope_revision_id_revision_recipient_id_idx"
ON "electronic_consents"("envelope_revision_id", "revision_recipient_id");

CREATE TYPE "SignatureArtifactType" AS ENUM ('TYPED', 'DRAWN', 'UPLOADED');

CREATE TABLE "signature_artifacts" (
    "id" UUID NOT NULL,
    "envelope_id" UUID NOT NULL,
    "envelope_revision_id" UUID NOT NULL,
    "revision_recipient_id" UUID NOT NULL,
    "type" "SignatureArtifactType" NOT NULL,
    "asset_id" UUID,
    "adopted_text" VARCHAR(200),
    "style_id" VARCHAR(100),
    "rendering_version" INTEGER NOT NULL DEFAULT 1,
    "checksum" CHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "signature_artifacts_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "signature_artifacts"
ADD CONSTRAINT "signature_artifacts_revision_recipient_fk"
FOREIGN KEY ("revision_recipient_id")
REFERENCES "revision_recipients"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "signature_artifacts_asset_fk"
FOREIGN KEY ("asset_id")
REFERENCES "file_assets"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "signature_artifacts_checksum_check"
CHECK (btrim("checksum") ~ '^[0-9a-f]{64}$');

CREATE UNIQUE INDEX "signature_artifacts_revision_recipient_id_envelope_revision_id_checksum_key"
ON "signature_artifacts"("revision_recipient_id", "envelope_revision_id", "checksum");

CREATE INDEX "signature_artifacts_envelope_revision_id_revision_recipient_id_idx"
ON "signature_artifacts"("envelope_revision_id", "revision_recipient_id");
