CREATE INDEX "audit_events_created_at_id_idx"
ON "audit_events" ("created_at", "id");

CREATE INDEX "audit_events_actor_user_id_created_at_id_idx"
ON "audit_events" ("actor_user_id", "created_at", "id");

CREATE INDEX "audit_events_entity_type_entity_id_created_at_id_idx"
ON "audit_events" ("entity_type", "entity_id", "created_at", "id");
