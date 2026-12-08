ALTER TYPE "FieldType" ADD VALUE IF NOT EXISTS 'FULL_NAME';
ALTER TYPE "FieldType" ADD VALUE IF NOT EXISTS 'EMAIL';
ALTER TYPE "FieldType" ADD VALUE IF NOT EXISTS 'DATE_SIGNED';

ALTER TABLE "envelopes"
ADD COLUMN "structural_version" INTEGER NOT NULL DEFAULT 1,
ADD CONSTRAINT "envelopes_structural_version_positive_check"
    CHECK ("structural_version" > 0);

ALTER TABLE "document_fields"
ADD COLUMN "radio_group_id" VARCHAR(100);

CREATE INDEX "document_fields_document_id_radio_group_id_idx"
ON "document_fields"("document_id", "radio_group_id");
