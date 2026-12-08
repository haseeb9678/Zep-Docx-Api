BEGIN;

ALTER TABLE "file_assets"
ADD COLUMN "pdf_page_count" INTEGER,
ADD CONSTRAINT "file_assets_pdf_page_count_check"
    CHECK ("pdf_page_count" IS NULL OR "pdf_page_count" BETWEEN 1 AND 1000);

CREATE UNIQUE INDEX "documents_envelope_id_key"
ON "documents"("envelope_id");

CREATE UNIQUE INDEX "template_documents_template_id_key"
ON "template_documents"("template_id");

CREATE UNIQUE INDEX "signed_documents_job_id_key"
ON "signed_documents"("job_id");

DROP INDEX "documents_envelope_id_sort_order_id_idx";
DROP INDEX "template_documents_template_id_sort_order_id_idx";
DROP INDEX "signed_documents_job_id_document_id_key";

COMMIT;
