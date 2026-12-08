ALTER TABLE "pdf_generation_jobs"
ADD COLUMN "claim_version" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "last_error_code" VARCHAR(100);

ALTER TABLE "pdf_generation_jobs"
ADD CONSTRAINT "pdf_generation_jobs_claim_version_nonnegative_check"
CHECK ("claim_version" >= 0);

CREATE TYPE "FinalizationArtifactType" AS ENUM (
    'SIGNED_PDF',
    'AUDIT_CERTIFICATE',
    'COMBINED_PACKAGE'
);

CREATE TABLE "finalization_artifacts" (
    "id" UUID NOT NULL,
    "envelope_id" UUID NOT NULL,
    "envelope_revision_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "artifact_type" "FinalizationArtifactType" NOT NULL,
    "filename" VARCHAR(255) NOT NULL,
    "mime_type" VARCHAR(100) NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "page_count" INTEGER,
    "checksum_sha256" CHAR(64) NOT NULL,
    "rendering_version" INTEGER NOT NULL DEFAULT 1,
    "generated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "finalization_artifacts_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "finalization_artifacts"
ADD CONSTRAINT "finalization_artifacts_job_fk"
FOREIGN KEY ("job_id", "envelope_id")
REFERENCES "pdf_generation_jobs"("id", "envelope_id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "finalization_artifacts_asset_fk"
FOREIGN KEY ("asset_id")
REFERENCES "file_assets"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "finalization_artifacts_size_check"
CHECK ("size_bytes" >= 0),
ADD CONSTRAINT "finalization_artifacts_page_count_check"
CHECK ("page_count" IS NULL OR "page_count" > 0),
ADD CONSTRAINT "finalization_artifacts_checksum_check"
CHECK (btrim("checksum_sha256") ~ '^[0-9a-f]{64}$');

CREATE UNIQUE INDEX "finalization_artifacts_job_id_artifact_type_key"
ON "finalization_artifacts"("job_id", "artifact_type");

CREATE INDEX "finalization_artifacts_envelope_id_envelope_revision_id_artifact_type_idx"
ON "finalization_artifacts"("envelope_id", "envelope_revision_id", "artifact_type");

CREATE INDEX "finalization_artifacts_asset_id_idx"
ON "finalization_artifacts"("asset_id");
