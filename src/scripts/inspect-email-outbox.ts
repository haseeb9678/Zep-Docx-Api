import { Client } from "pg";

import { env } from "../config/env.js";
import { emailRuntimeSummary } from "../config/email-runtime.js";
import { databaseConnectionOptions } from "../infrastructure/database/connection.js";

const claimableEvents = [
    "SIGNING_INVITATION_REQUESTED", "ENVELOPE_FINALIZED", "RECIPIENT_ACTION_COMPLETED",
];
const client = new Client({
    ...databaseConnectionOptions(env), connectionTimeoutMillis: 5_000, statement_timeout: 5_000,
});
try {
    await client.connect();
    await client.query("BEGIN READ ONLY");
    const where = `WHERE (event_type = ANY($1) AND aggregate_type = 'EnvelopeRevision')
        OR (event_type = 'ACCOUNT_EMAIL_REQUESTED' AND aggregate_type = 'Account')`;
    const eligible = `(status = 'PENDING' AND available_at <= CURRENT_TIMESTAMP)
        OR (status = 'PROCESSING' AND (lock_expires_at IS NULL OR lock_expires_at <= CURRENT_TIMESTAMP))`;
    const counts = await client.query(`SELECT status::text, count(*)::int AS jobs,
        count(*) FILTER (WHERE (${eligible}) AND attempts < $2)::int AS eligible_to_send
        FROM outbox_events ${where} GROUP BY status ORDER BY status`, [claimableEvents, env.OUTBOX_MAX_ATTEMPTS]);
    const latest = await client.query(`SELECT id AS job_id, event_type, status::text, attempts, created_at,
        available_at, locked_at, lock_expires_at, processed_at,
        CASE WHEN payload->>'provider' IN ('ses','resend','development-outbox') THEN payload->>'provider' END AS provider,
        payload->>'providerAccepted' = 'true' AS accepted,
        payload ? 'providerId' AS has_provider_receipt,
        payload ? 'encrypted' AS has_encrypted_payload,
        payload ? 'sesInFlight' AS has_ses_send_marker,
        CASE WHEN payload->>'failureCategory' = ANY($2) THEN payload->>'failureCategory'
             WHEN last_error = 'SUPPRESSED' THEN 'suppressed'
             WHEN last_error LIKE '%configuration%' THEN 'configuration_unspecified'
             WHEN last_error LIKE '%acceptance unknown%' THEN 'acceptance_unknown'
             WHEN last_error IS NOT NULL THEN 'other'
        END AS outcome
        FROM outbox_events ${where} ORDER BY created_at DESC LIMIT 12`, [claimableEvents, [
        "credentials", "aws_access_denied", "invalid_configuration", "unverified_sender", "unverified_recipient",
        "unverified_identity", "acceptance_unknown", "throttled", "preconnect_failure", "daily_quota", "rejected",
        "invalid_recipient_or_subject", "invalid_attachment", "message_too_large",
    ]]);
    console.info({ ...emailRuntimeSummary(), readOnly: true, maxAttempts: env.OUTBOX_MAX_ATTEMPTS });
    console.table(counts.rows);
    console.table(latest.rows);
    await client.query("ROLLBACK");
} catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    console.error("Read-only outbox inspection failed.", typeof code === "string" && /^[A-Z0-9_]{1,24}$/.test(code) ? code : "unknown_error");
    process.exitCode = 1;
} finally {
    await client.end().catch(() => {});
}
