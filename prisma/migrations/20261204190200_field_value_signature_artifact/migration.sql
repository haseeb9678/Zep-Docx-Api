ALTER TABLE "field_values"
ADD COLUMN "signature_artifact_id" UUID;

ALTER TABLE "field_values"
ADD CONSTRAINT "field_values_signature_artifact_fk"
FOREIGN KEY ("signature_artifact_id")
REFERENCES "signature_artifacts"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "field_values_signature_artifact_id_idx"
ON "field_values"("signature_artifact_id");
