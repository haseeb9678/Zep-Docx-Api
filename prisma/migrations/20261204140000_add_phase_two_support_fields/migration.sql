ALTER TABLE "envelopes"
ADD COLUMN "issued_configuration_version" INTEGER;

ALTER TABLE "file_assets"
ADD COLUMN "temporary_cleaned_at" TIMESTAMPTZ(3);

ALTER TABLE "file_assets"
ADD COLUMN "temporary_object_key" VARCHAR(1024);
