import { createHash } from "node:crypto";

import { env } from "./env.js";

export function emailRuntimeSummary() {
    const database = new URL(env.DATABASE_URL);
    const databaseTarget = JSON.stringify([database.hostname, database.port || "5432", database.pathname]);
    return {
        pid: process.pid,
        databaseFingerprint: createHash("sha256").update(databaseTarget).digest("hex").slice(0, 16),
        jobQueueConfigured: Boolean(env.SQS_JOB_QUEUE_URL),
        emailProvider: env.EMAIL_PROVIDER,
        awsRegion: env.AWS_REGION,
        awsProfileConfigured: Boolean(process.env.AWS_PROFILE),
        configurationSetConfigured: Boolean(env.SES_CONFIGURATION_SET),
    };
}
