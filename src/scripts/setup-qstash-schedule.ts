import { createHash } from "node:crypto";
import { Client } from "@upstash/qstash";
import { env } from "../config/env.js";
import { jobPath, RECONCILIATION_JOB_ID } from "../infrastructure/jobs/job-message.js";

async function main() {
    if (!env.PUBLIC_BACKEND_URL) throw new Error("Set PUBLIC_BACKEND_URL before planning the schedule");
    const destination = new URL(jobPath("RECONCILE"), env.PUBLIC_BACKEND_URL).href;
    const cron = "*/5 * * * *";
    const body = JSON.stringify({ version: 1, type: "RECONCILE", jobId: RECONCILIATION_JOB_ID });
    const scheduleId = `zep-docx-reconcile-${createHash("sha256").update(destination).digest("hex").slice(0, 16)}`;

    if (!process.argv.includes("--apply")) {
        console.log(JSON.stringify({ mode: "dry-run", destination, cron, body, scheduleId }));
        return;
    }

    if (env.JOB_PROVIDER !== "qstash" || !env.QSTASH_TOKEN) throw new Error("Select JOB_PROVIDER=qstash before applying");
    const client = new Client({ token: env.QSTASH_TOKEN, devMode: false, enableTelemetry: false, retry: false });
    const existing = (await client.schedules.list()).filter((schedule) => schedule.destination === destination);
    if (existing.length) {
        console.log(JSON.stringify({ mode: "already-exists", scheduleIds: existing.map((schedule) => schedule.scheduleId) }));
        return;
    }

    const created = await client.schedules.create({
        scheduleId, destination, cron, body, method: "POST",
        headers: { "Content-Type": "application/json" },
        retries: 1, timeout: 45,
    });
    console.log(JSON.stringify({ mode: "created", scheduleId: created.scheduleId }));
}

void main().catch(() => {
    console.error("Schedule setup failed. Check local settings and the QStash schedule dashboard.");
    process.exitCode = 1;
});

