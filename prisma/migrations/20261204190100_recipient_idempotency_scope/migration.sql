ALTER TABLE "idempotency_keys"
ALTER COLUMN "user_id" DROP NOT NULL,
ADD COLUMN "recipient_actor_id" UUID;

CREATE UNIQUE INDEX "idempotency_keys_recipient_actor_id_operation_key_key"
ON "idempotency_keys"("recipient_actor_id", "operation", "key")
WHERE "recipient_actor_id" IS NOT NULL;

ALTER TABLE "idempotency_keys"
ADD CONSTRAINT "idempotency_keys_actor_scope_check"
CHECK (
    ("user_id" IS NOT NULL AND "recipient_actor_id" IS NULL)
    OR ("user_id" IS NULL AND "recipient_actor_id" IS NOT NULL)
);
