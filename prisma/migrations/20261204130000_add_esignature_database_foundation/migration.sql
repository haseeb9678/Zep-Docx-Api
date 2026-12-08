-- CreateEnum
CREATE TYPE "EnvelopeStatus" AS ENUM ('DRAFT', 'SENT', 'IN_PROGRESS', 'FINALIZING', 'COMPLETED', 'DECLINED', 'VOIDED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "SigningMode" AS ENUM ('SEQUENTIAL', 'PARALLEL');

-- CreateEnum
CREATE TYPE "RecipientRole" AS ENUM ('SIGNER', 'APPROVER', 'CC');

-- CreateEnum
CREATE TYPE "RecipientStatus" AS ENUM ('PENDING', 'SENT', 'VIEWED', 'SIGNED', 'APPROVED', 'DECLINED');

-- CreateEnum
CREATE TYPE "FieldType" AS ENUM ('SIGNATURE', 'INITIALS', 'TEXT', 'TEXTAREA', 'NUMBER', 'DATE', 'CHECKBOX', 'RADIO', 'DROPDOWN', 'ATTACHMENT');

-- CreateEnum
CREATE TYPE "FieldValueSource" AS ENUM ('MANUAL', 'PREFILLED', 'SYSTEM');

-- CreateEnum
CREATE TYPE "FieldValueStatus" AS ENUM ('DRAFT', 'SUBMITTED');

-- CreateEnum
CREATE TYPE "TemplateStatus" AS ENUM ('DRAFT', 'ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "StorageProvider" AS ENUM ('NEON', 'AWS_S3');

-- CreateEnum
CREATE TYPE "FilePurpose" AS ENUM ('ORIGINAL_DOCUMENT', 'SOURCE_PDF', 'SIGNATURE', 'INITIALS', 'ATTACHMENT', 'SIGNED_PDF');

-- CreateEnum
CREATE TYPE "FileStatus" AS ENUM ('PENDING', 'UPLOADED', 'READY', 'FAILED', 'DELETED');

-- CreateEnum
CREATE TYPE "AuditActorType" AS ENUM ('USER', 'RECIPIENT', 'SYSTEM');

-- CreateEnum
CREATE TYPE "IdempotencyStatus" AS ENUM ('PROCESSING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "OutboxStatus" AS ENUM ('PENDING', 'PROCESSING', 'PROCESSED', 'FAILED');

-- CreateTable
CREATE TABLE "envelopes" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "template_id" UUID,
    "title" VARCHAR(255) NOT NULL,
    "subject" VARCHAR(255) NOT NULL,
    "message" TEXT,
    "status" "EnvelopeStatus" NOT NULL DEFAULT 'DRAFT',
    "signing_mode" "SigningMode" NOT NULL DEFAULT 'SEQUENTIAL',
    "current_revision_id" UUID,
    "configuration_version" INTEGER NOT NULL DEFAULT 1,
    "expires_at" TIMESTAMPTZ(3),
    "sent_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "voided_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "envelopes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "file_assets" (
    "id" UUID NOT NULL,
    "owner_id" UUID,
    "provider" "StorageProvider" NOT NULL,
    "bucket" VARCHAR(255) NOT NULL,
    "object_key" VARCHAR(1024) NOT NULL,
    "original_filename" VARCHAR(255) NOT NULL,
    "mime_type" VARCHAR(255) NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "checksum" CHAR(64),
    "purpose" "FilePurpose" NOT NULL,
    "status" "FileStatus" NOT NULL DEFAULT 'PENDING',
    "verified_at" TIMESTAMPTZ(3),
    "upload_expires_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "file_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "documents" (
    "id" UUID NOT NULL,
    "envelope_id" UUID NOT NULL,
    "source_asset_id" UUID NOT NULL,
    "original_asset_id" UUID,
    "name" VARCHAR(255) NOT NULL,
    "page_count" INTEGER NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recipients" (
    "id" UUID NOT NULL,
    "envelope_id" UUID NOT NULL,
    "user_id" UUID,
    "name" VARCHAR(200) NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "phone" VARCHAR(32),
    "company" VARCHAR(255),
    "job_title" VARCHAR(255),
    "role" "RecipientRole" NOT NULL,
    "signing_order" INTEGER NOT NULL,
    "status" "RecipientStatus" NOT NULL DEFAULT 'PENDING',
    "viewed_at" TIMESTAMPTZ(3),
    "signed_at" TIMESTAMPTZ(3),
    "declined_at" TIMESTAMPTZ(3),
    "decline_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "recipients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_fields" (
    "id" UUID NOT NULL,
    "envelope_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,
    "type" "FieldType" NOT NULL,
    "label" VARCHAR(255),
    "placeholder" VARCHAR(255),
    "page_number" INTEGER NOT NULL,
    "x" DOUBLE PRECISION NOT NULL,
    "y" DOUBLE PRECISION NOT NULL,
    "width" DOUBLE PRECISION NOT NULL,
    "height" DOUBLE PRECISION NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT true,
    "read_only" BOOLEAN NOT NULL DEFAULT false,
    "value_source" "FieldValueSource" NOT NULL DEFAULT 'MANUAL',
    "configuration" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "document_fields_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "field_values" (
    "id" UUID NOT NULL,
    "envelope_id" UUID NOT NULL,
    "field_id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,
    "envelope_revision_id" UUID NOT NULL,
    "value" JSONB,
    "asset_id" UUID,
    "status" "FieldValueStatus" NOT NULL DEFAULT 'DRAFT',
    "submitted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "field_values_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "envelope_revisions" (
    "id" UUID NOT NULL,
    "envelope_id" UUID NOT NULL,
    "revision_number" INTEGER NOT NULL,
    "created_by_id" UUID NOT NULL,
    "snapshot" JSONB NOT NULL,
    "snapshot_checksum" CHAR(64) NOT NULL,
    "snapshot_schema_version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "envelope_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "templates" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "subject" VARCHAR(255) NOT NULL,
    "message" TEXT,
    "signing_mode" "SigningMode" NOT NULL DEFAULT 'SEQUENTIAL',
    "status" "TemplateStatus" NOT NULL DEFAULT 'DRAFT',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "template_documents" (
    "id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "source_asset_id" UUID NOT NULL,
    "original_asset_id" UUID,
    "name" VARCHAR(255) NOT NULL,
    "page_count" INTEGER NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "template_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "template_recipients" (
    "id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "role_name" VARCHAR(100) NOT NULL,
    "role" "RecipientRole" NOT NULL,
    "default_name" VARCHAR(200),
    "default_email" VARCHAR(254),
    "signing_order" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "template_recipients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "template_fields" (
    "id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "template_document_id" UUID NOT NULL,
    "template_recipient_id" UUID NOT NULL,
    "type" "FieldType" NOT NULL,
    "label" VARCHAR(255),
    "placeholder" VARCHAR(255),
    "page_number" INTEGER NOT NULL,
    "x" DOUBLE PRECISION NOT NULL,
    "y" DOUBLE PRECISION NOT NULL,
    "width" DOUBLE PRECISION NOT NULL,
    "height" DOUBLE PRECISION NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT true,
    "read_only" BOOLEAN NOT NULL DEFAULT false,
    "value_source" "FieldValueSource" NOT NULL DEFAULT 'MANUAL',
    "configuration" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "template_fields_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "signing_sessions" (
    "id" UUID NOT NULL,
    "envelope_id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,
    "envelope_revision_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "last_accessed_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "signing_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_events" (
    "id" UUID NOT NULL,
    "envelope_id" UUID,
    "template_id" UUID,
    "envelope_revision_id" UUID,
    "actor_user_id" UUID,
    "actor_recipient_id" UUID,
    "actor_type" "AuditActorType" NOT NULL,
    "event_type" VARCHAR(100) NOT NULL,
    "entity_type" VARCHAR(100),
    "entity_id" UUID,
    "metadata" JSONB,
    "ip_address" VARCHAR(45),
    "user_agent" TEXT,
    "request_id" VARCHAR(128),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_keys" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "key" VARCHAR(255) NOT NULL,
    "operation" VARCHAR(100) NOT NULL,
    "request_hash" CHAR(64) NOT NULL,
    "status" "IdempotencyStatus" NOT NULL DEFAULT 'PROCESSING',
    "resource_id" UUID,
    "response_status" INTEGER,
    "response_body" JSONB,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pdf_generation_jobs" (
    "id" UUID NOT NULL,
    "envelope_revision_id" UUID NOT NULL,
    "envelope_id" UUID NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 5,
    "available_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_at" TIMESTAMPTZ(3),
    "lock_expires_at" TIMESTAMPTZ(3),
    "lock_token" UUID,
    "started_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pdf_generation_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "signed_documents" (
    "id" UUID NOT NULL,
    "envelope_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "signed_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_events" (
    "id" UUID NOT NULL,
    "envelope_id" UUID,
    "event_type" VARCHAR(100) NOT NULL,
    "aggregate_type" VARCHAR(100) NOT NULL,
    "aggregate_id" UUID NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "OutboxStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "available_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_at" TIMESTAMPTZ(3),
    "lock_expires_at" TIMESTAMPTZ(3),
    "lock_token" UUID,
    "processed_at" TIMESTAMPTZ(3),
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "envelopes_creator_id_status_created_at_id_idx" ON "envelopes"("creator_id", "status", "created_at", "id");

-- CreateIndex
CREATE INDEX "envelopes_creator_id_created_at_id_idx" ON "envelopes"("creator_id", "created_at", "id");

-- CreateIndex
CREATE INDEX "envelopes_template_id_idx" ON "envelopes"("template_id");

-- CreateIndex
CREATE UNIQUE INDEX "envelopes_current_revision_id_id_key" ON "envelopes"("current_revision_id", "id");

-- CreateIndex
CREATE INDEX "file_assets_owner_id_created_at_id_idx" ON "file_assets"("owner_id", "created_at", "id");

-- CreateIndex
CREATE INDEX "file_assets_status_upload_expires_at_idx" ON "file_assets"("status", "upload_expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "file_assets_provider_bucket_object_key_key" ON "file_assets"("provider", "bucket", "object_key");

-- CreateIndex
CREATE INDEX "documents_envelope_id_sort_order_id_idx" ON "documents"("envelope_id", "sort_order", "id");

-- CreateIndex
CREATE INDEX "documents_source_asset_id_idx" ON "documents"("source_asset_id");

-- CreateIndex
CREATE INDEX "documents_original_asset_id_idx" ON "documents"("original_asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "documents_id_envelope_id_key" ON "documents"("id", "envelope_id");

-- CreateIndex
CREATE INDEX "recipients_envelope_id_signing_order_id_idx" ON "recipients"("envelope_id", "signing_order", "id");

-- CreateIndex
CREATE INDEX "recipients_envelope_id_status_signing_order_idx" ON "recipients"("envelope_id", "status", "signing_order");

-- CreateIndex
CREATE INDEX "recipients_user_id_idx" ON "recipients"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "recipients_id_envelope_id_key" ON "recipients"("id", "envelope_id");

-- CreateIndex
CREATE INDEX "document_fields_document_id_page_number_id_idx" ON "document_fields"("document_id", "page_number", "id");

-- CreateIndex
CREATE INDEX "document_fields_recipient_id_envelope_id_id_idx" ON "document_fields"("recipient_id", "envelope_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "document_fields_id_recipient_id_envelope_id_key" ON "document_fields"("id", "recipient_id", "envelope_id");

-- CreateIndex
CREATE INDEX "field_values_recipient_id_envelope_revision_id_idx" ON "field_values"("recipient_id", "envelope_revision_id");

-- CreateIndex
CREATE INDEX "field_values_envelope_revision_id_field_id_idx" ON "field_values"("envelope_revision_id", "field_id");

-- CreateIndex
CREATE INDEX "field_values_asset_id_idx" ON "field_values"("asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "field_values_field_id_recipient_id_envelope_revision_id_key" ON "field_values"("field_id", "recipient_id", "envelope_revision_id");

-- CreateIndex
CREATE INDEX "envelope_revisions_envelope_id_created_at_id_idx" ON "envelope_revisions"("envelope_id", "created_at", "id");

-- CreateIndex
CREATE INDEX "envelope_revisions_created_by_id_idx" ON "envelope_revisions"("created_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "envelope_revisions_envelope_id_revision_number_key" ON "envelope_revisions"("envelope_id", "revision_number");

-- CreateIndex
CREATE UNIQUE INDEX "envelope_revisions_id_envelope_id_key" ON "envelope_revisions"("id", "envelope_id");

-- CreateIndex
CREATE INDEX "templates_creator_id_status_created_at_id_idx" ON "templates"("creator_id", "status", "created_at", "id");

-- CreateIndex
CREATE INDEX "templates_creator_id_created_at_id_idx" ON "templates"("creator_id", "created_at", "id");

-- CreateIndex
CREATE INDEX "template_documents_template_id_sort_order_id_idx" ON "template_documents"("template_id", "sort_order", "id");

-- CreateIndex
CREATE INDEX "template_documents_source_asset_id_idx" ON "template_documents"("source_asset_id");

-- CreateIndex
CREATE INDEX "template_documents_original_asset_id_idx" ON "template_documents"("original_asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "template_documents_id_template_id_key" ON "template_documents"("id", "template_id");

-- CreateIndex
CREATE INDEX "template_recipients_template_id_signing_order_id_idx" ON "template_recipients"("template_id", "signing_order", "id");

-- CreateIndex
CREATE UNIQUE INDEX "template_recipients_id_template_id_key" ON "template_recipients"("id", "template_id");

-- CreateIndex
CREATE INDEX "template_fields_template_document_id_page_number_id_idx" ON "template_fields"("template_document_id", "page_number", "id");

-- CreateIndex
CREATE INDEX "template_fields_template_recipient_id_template_id_id_idx" ON "template_fields"("template_recipient_id", "template_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "signing_sessions_token_hash_key" ON "signing_sessions"("token_hash");

-- CreateIndex
CREATE INDEX "signing_sessions_recipient_id_envelope_revision_id_idx" ON "signing_sessions"("recipient_id", "envelope_revision_id");

-- CreateIndex
CREATE INDEX "signing_sessions_expires_at_idx" ON "signing_sessions"("expires_at");

-- CreateIndex
CREATE INDEX "audit_events_envelope_id_created_at_id_idx" ON "audit_events"("envelope_id", "created_at", "id");

-- CreateIndex
CREATE INDEX "audit_events_template_id_created_at_id_idx" ON "audit_events"("template_id", "created_at", "id");

-- CreateIndex
CREATE INDEX "audit_events_envelope_revision_id_idx" ON "audit_events"("envelope_revision_id");

-- CreateIndex
CREATE INDEX "audit_events_actor_user_id_idx" ON "audit_events"("actor_user_id");

-- CreateIndex
CREATE INDEX "audit_events_actor_recipient_id_idx" ON "audit_events"("actor_recipient_id");

-- CreateIndex
CREATE INDEX "idempotency_keys_expires_at_idx" ON "idempotency_keys"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_keys_user_id_operation_key_key" ON "idempotency_keys"("user_id", "operation", "key");

-- CreateIndex
CREATE UNIQUE INDEX "pdf_generation_jobs_envelope_revision_id_key" ON "pdf_generation_jobs"("envelope_revision_id");

-- CreateIndex
CREATE INDEX "pdf_generation_jobs_status_available_at_created_at_id_idx" ON "pdf_generation_jobs"("status", "available_at", "created_at", "id");

-- CreateIndex
CREATE INDEX "pdf_generation_jobs_lock_expires_at_idx" ON "pdf_generation_jobs"("lock_expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "pdf_generation_jobs_id_envelope_id_key" ON "pdf_generation_jobs"("id", "envelope_id");

-- CreateIndex
CREATE UNIQUE INDEX "pdf_generation_jobs_envelope_revision_id_envelope_id_key" ON "pdf_generation_jobs"("envelope_revision_id", "envelope_id");

-- CreateIndex
CREATE INDEX "signed_documents_document_id_idx" ON "signed_documents"("document_id");

-- CreateIndex
CREATE INDEX "signed_documents_asset_id_idx" ON "signed_documents"("asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "signed_documents_job_id_document_id_key" ON "signed_documents"("job_id", "document_id");

-- CreateIndex
CREATE INDEX "outbox_events_status_available_at_created_at_id_idx" ON "outbox_events"("status", "available_at", "created_at", "id");

-- CreateIndex
CREATE INDEX "outbox_events_envelope_id_created_at_id_idx" ON "outbox_events"("envelope_id", "created_at", "id");

-- CreateIndex
CREATE INDEX "outbox_events_aggregate_type_aggregate_id_created_at_idx" ON "outbox_events"("aggregate_type", "aggregate_id", "created_at");

-- CreateIndex
CREATE INDEX "outbox_events_lock_expires_at_idx" ON "outbox_events"("lock_expires_at");

-- AddForeignKey
ALTER TABLE "envelopes" ADD CONSTRAINT "envelopes_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "envelopes" ADD CONSTRAINT "envelopes_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "envelopes" ADD CONSTRAINT "envelopes_current_revision_id_id_fkey" FOREIGN KEY ("current_revision_id", "id") REFERENCES "envelope_revisions"("id", "envelope_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "file_assets" ADD CONSTRAINT "file_assets_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_envelope_id_fkey" FOREIGN KEY ("envelope_id") REFERENCES "envelopes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_source_asset_id_fkey" FOREIGN KEY ("source_asset_id") REFERENCES "file_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_original_asset_id_fkey" FOREIGN KEY ("original_asset_id") REFERENCES "file_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recipients" ADD CONSTRAINT "recipients_envelope_id_fkey" FOREIGN KEY ("envelope_id") REFERENCES "envelopes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recipients" ADD CONSTRAINT "recipients_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_fields" ADD CONSTRAINT "document_fields_document_id_envelope_id_fkey" FOREIGN KEY ("document_id", "envelope_id") REFERENCES "documents"("id", "envelope_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_fields" ADD CONSTRAINT "document_fields_recipient_id_envelope_id_fkey" FOREIGN KEY ("recipient_id", "envelope_id") REFERENCES "recipients"("id", "envelope_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "field_values" ADD CONSTRAINT "field_values_field_id_recipient_id_envelope_id_fkey" FOREIGN KEY ("field_id", "recipient_id", "envelope_id") REFERENCES "document_fields"("id", "recipient_id", "envelope_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "field_values" ADD CONSTRAINT "field_values_recipient_id_envelope_id_fkey" FOREIGN KEY ("recipient_id", "envelope_id") REFERENCES "recipients"("id", "envelope_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "field_values" ADD CONSTRAINT "field_values_envelope_revision_id_envelope_id_fkey" FOREIGN KEY ("envelope_revision_id", "envelope_id") REFERENCES "envelope_revisions"("id", "envelope_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "field_values" ADD CONSTRAINT "field_values_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "file_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "envelope_revisions" ADD CONSTRAINT "envelope_revisions_envelope_id_fkey" FOREIGN KEY ("envelope_id") REFERENCES "envelopes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "envelope_revisions" ADD CONSTRAINT "envelope_revisions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "templates" ADD CONSTRAINT "templates_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "template_documents" ADD CONSTRAINT "template_documents_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "template_documents" ADD CONSTRAINT "template_documents_source_asset_id_fkey" FOREIGN KEY ("source_asset_id") REFERENCES "file_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "template_documents" ADD CONSTRAINT "template_documents_original_asset_id_fkey" FOREIGN KEY ("original_asset_id") REFERENCES "file_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "template_recipients" ADD CONSTRAINT "template_recipients_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "template_fields" ADD CONSTRAINT "template_fields_template_document_id_template_id_fkey" FOREIGN KEY ("template_document_id", "template_id") REFERENCES "template_documents"("id", "template_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "template_fields" ADD CONSTRAINT "template_fields_template_recipient_id_template_id_fkey" FOREIGN KEY ("template_recipient_id", "template_id") REFERENCES "template_recipients"("id", "template_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signing_sessions" ADD CONSTRAINT "signing_sessions_recipient_id_envelope_id_fkey" FOREIGN KEY ("recipient_id", "envelope_id") REFERENCES "recipients"("id", "envelope_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signing_sessions" ADD CONSTRAINT "signing_sessions_envelope_revision_id_envelope_id_fkey" FOREIGN KEY ("envelope_revision_id", "envelope_id") REFERENCES "envelope_revisions"("id", "envelope_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_envelope_id_fkey" FOREIGN KEY ("envelope_id") REFERENCES "envelopes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_envelope_revision_id_fkey" FOREIGN KEY ("envelope_revision_id") REFERENCES "envelope_revisions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_recipient_id_fkey" FOREIGN KEY ("actor_recipient_id") REFERENCES "recipients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pdf_generation_jobs" ADD CONSTRAINT "pdf_generation_jobs_envelope_revision_id_envelope_id_fkey" FOREIGN KEY ("envelope_revision_id", "envelope_id") REFERENCES "envelope_revisions"("id", "envelope_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signed_documents" ADD CONSTRAINT "signed_documents_job_id_envelope_id_fkey" FOREIGN KEY ("job_id", "envelope_id") REFERENCES "pdf_generation_jobs"("id", "envelope_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signed_documents" ADD CONSTRAINT "signed_documents_document_id_envelope_id_fkey" FOREIGN KEY ("document_id", "envelope_id") REFERENCES "documents"("id", "envelope_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signed_documents" ADD CONSTRAINT "signed_documents_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "file_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_envelope_id_fkey" FOREIGN KEY ("envelope_id") REFERENCES "envelopes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Add domain constraints not expressible in the Prisma schema.
ALTER TABLE "envelopes"
    ADD CONSTRAINT "envelopes_configuration_version_positive_check" CHECK ("configuration_version" > 0);

ALTER TABLE "file_assets"
    ADD CONSTRAINT "file_assets_size_bytes_nonnegative_check" CHECK ("size_bytes" >= 0),
    ADD CONSTRAINT "file_assets_checksum_sha256_check" CHECK ("checksum" IS NULL OR btrim("checksum") ~ '^[0-9a-f]{64}$');

ALTER TABLE "documents"
    ADD CONSTRAINT "documents_page_count_positive_check" CHECK ("page_count" > 0),
    ADD CONSTRAINT "documents_sort_order_nonnegative_check" CHECK ("sort_order" >= 0);

ALTER TABLE "recipients"
    ADD CONSTRAINT "recipients_signing_order_nonnegative_check" CHECK ("signing_order" >= 0);

ALTER TABLE "document_fields"
    ADD CONSTRAINT "document_fields_coordinate_bounds_check"
        CHECK (
            "page_number" >= 1
            AND "x" >= 0 AND "x" <= 1
            AND "y" >= 0 AND "y" <= 1
            AND "width" > 0 AND "height" > 0
            AND "x" + "width" <= 1
            AND "y" + "height" <= 1
        );

ALTER TABLE "field_values"
    ADD CONSTRAINT "field_values_submitted_at_check"
        CHECK ("status" <> 'SUBMITTED' OR "submitted_at" IS NOT NULL);

ALTER TABLE "envelope_revisions"
    ADD CONSTRAINT "envelope_revisions_number_positive_check" CHECK ("revision_number" > 0),
    ADD CONSTRAINT "envelope_revisions_schema_version_positive_check" CHECK ("snapshot_schema_version" > 0),
    ADD CONSTRAINT "envelope_revisions_snapshot_checksum_sha256_check"
        CHECK (btrim("snapshot_checksum") ~ '^[0-9a-f]{64}$');

ALTER TABLE "template_documents"
    ADD CONSTRAINT "template_documents_page_count_positive_check" CHECK ("page_count" > 0),
    ADD CONSTRAINT "template_documents_sort_order_nonnegative_check" CHECK ("sort_order" >= 0);

ALTER TABLE "template_recipients"
    ADD CONSTRAINT "template_recipients_signing_order_nonnegative_check" CHECK ("signing_order" >= 0);

ALTER TABLE "template_fields"
    ADD CONSTRAINT "template_fields_coordinate_bounds_check"
        CHECK (
            "page_number" >= 1
            AND "x" >= 0 AND "x" <= 1
            AND "y" >= 0 AND "y" <= 1
            AND "width" > 0 AND "height" > 0
            AND "x" + "width" <= 1
            AND "y" + "height" <= 1
        );

ALTER TABLE "signing_sessions"
    ADD CONSTRAINT "signing_sessions_token_hash_sha256_check" CHECK (btrim("token_hash") ~ '^[0-9a-f]{64}$');

ALTER TABLE "idempotency_keys"
    ADD CONSTRAINT "idempotency_keys_request_hash_sha256_check"
        CHECK (btrim("request_hash") ~ '^[0-9a-f]{64}$'),
    ADD CONSTRAINT "idempotency_keys_response_status_check"
        CHECK ("response_status" IS NULL OR "response_status" BETWEEN 100 AND 599);

ALTER TABLE "pdf_generation_jobs"
    ADD CONSTRAINT "pdf_generation_jobs_attempts_check"
        CHECK ("attempts" >= 0 AND "max_attempts" > 0 AND "attempts" <= "max_attempts");

ALTER TABLE "outbox_events"
    ADD CONSTRAINT "outbox_events_attempts_nonnegative_check" CHECK ("attempts" >= 0);

-- Partial indexes for active-session lookup and worker/cleanup scans.
CREATE INDEX "signing_sessions_active_recipient_revision_idx"
    ON "signing_sessions" ("recipient_id", "envelope_revision_id", "expires_at")
    WHERE "revoked_at" IS NULL AND "completed_at" IS NULL;

CREATE INDEX "signing_sessions_expiry_cleanup_idx"
    ON "signing_sessions" ("expires_at")
    WHERE "revoked_at" IS NULL;

CREATE INDEX "file_assets_upload_cleanup_idx"
    ON "file_assets" ("upload_expires_at")
    WHERE "status" IN ('PENDING', 'UPLOADED') AND "upload_expires_at" IS NOT NULL;

CREATE INDEX "pdf_generation_jobs_expired_lock_idx"
    ON "pdf_generation_jobs" ("lock_expires_at")
    WHERE "status" = 'PROCESSING' AND "lock_expires_at" IS NOT NULL;

CREATE INDEX "outbox_events_expired_lock_idx"
    ON "outbox_events" ("lock_expires_at")
    WHERE "status" = 'PROCESSING' AND "lock_expires_at" IS NOT NULL;

-- Append-only evidence must not be changed after it is written.
CREATE FUNCTION "reject_immutable_row_mutation"() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'Rows in % are immutable', TG_TABLE_NAME USING ERRCODE = '55000';
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "envelope_revisions_immutable_trigger"
    BEFORE UPDATE OR DELETE ON "envelope_revisions"
    FOR EACH ROW EXECUTE FUNCTION "reject_immutable_row_mutation"();

CREATE TRIGGER "audit_events_immutable_trigger"
    BEFORE UPDATE OR DELETE ON "audit_events"
    FOR EACH ROW EXECUTE FUNCTION "reject_immutable_row_mutation"();

CREATE TRIGGER "signed_documents_immutable_trigger"
    BEFORE UPDATE OR DELETE ON "signed_documents"
    FOR EACH ROW EXECUTE FUNCTION "reject_immutable_row_mutation"();

CREATE FUNCTION "guard_submitted_field_value_mutation"() RETURNS trigger AS $$
BEGIN
    IF OLD."status" = 'SUBMITTED' THEN
        RAISE EXCEPTION 'Submitted field values are immutable' USING ERRCODE = '55000';
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "field_values_submitted_immutable_trigger"
    BEFORE UPDATE OR DELETE ON "field_values"
    FOR EACH ROW EXECUTE FUNCTION "guard_submitted_field_value_mutation"();

CREATE FUNCTION "guard_file_asset_identity_mutation"() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'File assets must be retained as soft-deleted records' USING ERRCODE = '55000';
    END IF;
    IF NEW."provider" IS DISTINCT FROM OLD."provider"
        OR NEW."bucket" IS DISTINCT FROM OLD."bucket"
        OR NEW."object_key" IS DISTINCT FROM OLD."object_key" THEN
        RAISE EXCEPTION 'File asset object identity is immutable' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "file_assets_identity_immutable_trigger"
    BEFORE UPDATE OR DELETE ON "file_assets"
    FOR EACH ROW EXECUTE FUNCTION "guard_file_asset_identity_mutation"();
