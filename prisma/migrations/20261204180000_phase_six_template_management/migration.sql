ALTER TABLE "templates"
ADD COLUMN "configuration_version" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "structural_version" INTEGER NOT NULL DEFAULT 1,
ADD CONSTRAINT "templates_configuration_version_positive_check"
    CHECK ("configuration_version" > 0),
ADD CONSTRAINT "templates_structural_version_positive_check"
    CHECK ("structural_version" > 0);

ALTER TABLE "template_documents"
ADD COLUMN "deleted_at" TIMESTAMPTZ(3);

ALTER TABLE "template_recipients"
ADD COLUMN "deleted_at" TIMESTAMPTZ(3);

ALTER TABLE "template_fields"
ADD COLUMN "deleted_at" TIMESTAMPTZ(3);

CREATE UNIQUE INDEX "template_documents_active_template_id_key"
ON "template_documents"("template_id")
WHERE "deleted_at" IS NULL;

CREATE INDEX "template_recipients_active_template_signing_order_idx"
ON "template_recipients"("template_id", "signing_order", "id")
WHERE "deleted_at" IS NULL;

CREATE INDEX "template_fields_active_document_page_idx"
ON "template_fields"("template_document_id", "page_number", "id")
WHERE "deleted_at" IS NULL;

CREATE INDEX "template_fields_active_recipient_idx"
ON "template_fields"("template_recipient_id", "template_id", "id")
WHERE "deleted_at" IS NULL;
