BEGIN;

CREATE UNIQUE INDEX "users_email_canonical_key" ON "public"."users" (lower(btrim("email")));

ALTER TABLE "public"."auth_identities" ADD COLUMN "sign_in_method" VARCHAR(16)
    CHECK ("sign_in_method" IN ('Google', 'Facebook'));

COMMIT;
