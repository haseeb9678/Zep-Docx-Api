import { env } from "../config/env.js";
import { logger } from "../config/logger.js";

if (env.NODE_ENV !== "test" || env.EMAIL_PROVIDER !== "console" || env.SQS_JOB_QUEUE_URL) {
    throw new Error("Fixture email requires NODE_ENV=test, EMAIL_PROVIDER=console and no SQS queue.");
}

const { disconnectDatabase } = await import("../infrastructure/database/prisma.js");
const { claimOutboxBatch, processOutboxEvent } = await import("../workers/outbox.worker.js");

try {
    const events = await claimOutboxBatch();
    for (const event of events) await processOutboxEvent(event);
    logger.info({ jobs: events.length }, "Processed fixture email outbox batch");
} finally {
    await disconnectDatabase();
}
