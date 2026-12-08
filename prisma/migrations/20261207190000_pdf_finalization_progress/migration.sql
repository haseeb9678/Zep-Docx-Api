CREATE TYPE "PdfProcessingStage" AS ENUM (
    'QUEUED',
    'REVISION_VALIDATED',
    'ASSETS_LOADED',
    'SIGNED_PDF_RENDERED',
    'CERTIFICATE_RENDERED',
    'ARTIFACTS_UPLOADED',
    'ARTIFACTS_VERIFIED',
    'PUBLISHED'
);

ALTER TABLE "pdf_generation_jobs"
    ADD COLUMN "processing_stage" "PdfProcessingStage" NOT NULL DEFAULT 'QUEUED',
    ADD COLUMN "signed_checkpoint" JSONB;
