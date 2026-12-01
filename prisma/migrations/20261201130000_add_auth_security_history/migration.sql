CREATE TYPE "AuthTokenKind" AS ENUM ('EMAIL_VERIFICATION', 'PASSWORD_RESET');

ALTER TABLE "auth_sessions"
ADD COLUMN "absolute_expires_at" TIMESTAMP(3);

UPDATE "auth_sessions"
SET "absolute_expires_at" = "expires_at"
WHERE "absolute_expires_at" IS NULL;

ALTER TABLE "auth_sessions"
ALTER COLUMN "absolute_expires_at" SET NOT NULL;

CREATE TABLE "auth_refresh_tokens" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "consumed_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "replaced_by_hash" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "auth_refresh_tokens_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "auth_refresh_tokens_token_hash_key"
ON "auth_refresh_tokens"("token_hash");

CREATE INDEX "auth_refresh_tokens_sessionId_idx"
ON "auth_refresh_tokens"("sessionId");

CREATE INDEX "auth_refresh_tokens_expires_at_idx"
ON "auth_refresh_tokens"("expires_at");

ALTER TABLE "auth_refresh_tokens"
ADD CONSTRAINT "auth_refresh_tokens_sessionId_fkey"
FOREIGN KEY ("sessionId") REFERENCES "auth_sessions"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "auth_security_tokens" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "kind" "AuthTokenKind" NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "consumed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "auth_security_tokens_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "auth_security_tokens_token_hash_key"
ON "auth_security_tokens"("token_hash");

CREATE INDEX "auth_security_tokens_userId_kind_idx"
ON "auth_security_tokens"("userId", "kind");

CREATE INDEX "auth_security_tokens_expires_at_idx"
ON "auth_security_tokens"("expires_at");

ALTER TABLE "auth_security_tokens"
ADD CONSTRAINT "auth_security_tokens_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "users"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
