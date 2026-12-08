ALTER TABLE "finalization_artifacts"
ADD CONSTRAINT "finalization_artifacts_revision_fk"
FOREIGN KEY ("envelope_revision_id", "envelope_id")
REFERENCES "envelope_revisions"("id", "envelope_id")
ON DELETE RESTRICT ON UPDATE CASCADE;
