import { env } from "../../config/env.js";
import { LocalQueueAdapter } from "./job-message.js";
import { QStashAdapter } from "./qstash.adapter.js";

export const createJobQueue = () => env.JOB_PROVIDER === "qstash"
    ? new QStashAdapter({
        token: env.QSTASH_TOKEN!,
        currentSigningKey: env.QSTASH_CURRENT_SIGNING_KEY!,
        nextSigningKey: env.QSTASH_NEXT_SIGNING_KEY!,
        publicUrl: env.PUBLIC_BACKEND_URL!,
        timeoutSeconds: env.JOB_EXECUTION_BUDGET_SECONDS + 25,
    })
    : new LocalQueueAdapter();

