-- DropForeignKey
ALTER TABLE "electronic_consents" DROP CONSTRAINT "electronic_consents_session_fk";

-- DropIndex
DROP INDEX "field_values_signature_artifact_id_idx";

-- DropIndex
DROP INDEX "template_fields_template_document_id_radio_group_id_idx";

-- RenameForeignKey
ALTER TABLE "electronic_consents" RENAME CONSTRAINT "electronic_consents_revision_recipient_fk" TO "electronic_consents_revision_recipient_id_fkey";

-- RenameForeignKey
ALTER TABLE "field_values" RENAME CONSTRAINT "field_values_revision_recipient_fk" TO "field_values_revision_recipient_id_fkey";

-- RenameForeignKey
ALTER TABLE "field_values" RENAME CONSTRAINT "field_values_signature_artifact_fk" TO "field_values_signature_artifact_id_fkey";

-- RenameForeignKey
ALTER TABLE "finalization_artifacts" RENAME CONSTRAINT "finalization_artifacts_asset_fk" TO "finalization_artifacts_asset_id_fkey";

-- RenameForeignKey
ALTER TABLE "finalization_artifacts" RENAME CONSTRAINT "finalization_artifacts_job_fk" TO "finalization_artifacts_job_id_envelope_id_fkey";

-- RenameForeignKey
ALTER TABLE "finalization_artifacts" RENAME CONSTRAINT "finalization_artifacts_revision_fk" TO "finalization_artifacts_envelope_revision_id_envelope_id_fkey";

-- RenameForeignKey
ALTER TABLE "signature_artifacts" RENAME CONSTRAINT "signature_artifacts_asset_fk" TO "signature_artifacts_asset_id_fkey";

-- RenameForeignKey
ALTER TABLE "signature_artifacts" RENAME CONSTRAINT "signature_artifacts_revision_recipient_fk" TO "signature_artifacts_revision_recipient_id_fkey";

-- RenameIndex
ALTER INDEX "electronic_consents_envelope_revision_id_revision_recipient_id_" RENAME TO "electronic_consents_envelope_revision_id_revision_recipient_idx";

-- RenameIndex
ALTER INDEX "electronic_consents_revision_recipient_id_envelope_revision_id_" RENAME TO "electronic_consents_revision_recipient_id_envelope_revision_key";

-- RenameIndex
ALTER INDEX "finalization_artifacts_envelope_id_envelope_revision_id_artifac" RENAME TO "finalization_artifacts_envelope_id_envelope_revision_id_art_idx";

-- RenameIndex
ALTER INDEX "signature_artifacts_envelope_revision_id_revision_recipient_id_" RENAME TO "signature_artifacts_envelope_revision_id_revision_recipient_idx";

-- RenameIndex
ALTER INDEX "signature_artifacts_revision_recipient_id_envelope_revision_id_" RENAME TO "signature_artifacts_revision_recipient_id_envelope_revision_key";
