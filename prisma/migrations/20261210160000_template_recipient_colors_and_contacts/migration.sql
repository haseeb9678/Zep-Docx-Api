ALTER TABLE "recipients" ADD COLUMN "color_index" INTEGER CHECK ("color_index" BETWEEN 0 AND 7);
ALTER TABLE "template_recipients" ADD COLUMN "color_index" INTEGER CHECK ("color_index" BETWEEN 0 AND 7);

CREATE TABLE "contacts" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "first_name" VARCHAR(100) NOT NULL,
    "last_name" VARCHAR(100),
    "email" VARCHAR(254) NOT NULL,
    "phone" VARCHAR(50),
    "company" VARCHAR(200),
    "job_title" VARCHAR(200),
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "contacts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "contacts_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "contacts_normalized_email" CHECK ("email" = lower(btrim("email")))
);
CREATE UNIQUE INDEX "contacts_owner_id_email_key" ON "contacts" ("owner_id", "email");
CREATE INDEX "contacts_owner_id_first_name_id_idx" ON "contacts" ("owner_id", "first_name", "id");
CREATE INDEX "contacts_owner_id_updated_at_id_idx" ON "contacts" ("owner_id", "updated_at", "id");
