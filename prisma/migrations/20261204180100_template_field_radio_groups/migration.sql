ALTER TABLE "template_fields"
ADD COLUMN "radio_group_id" VARCHAR(100);

CREATE INDEX "template_fields_template_document_id_radio_group_id_idx"
ON "template_fields"("template_document_id", "radio_group_id");
