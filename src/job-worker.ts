import { logger } from "./config/logger.js";
import { createEmailService, emailProvider } from "./infrastructure/email/email.service.js";
import { randomUUID } from "node:crypto";
import { initializeJobRuntime } from "./infrastructure/jobs/job-runtime.js";
import { handleJob, reconciliationHandler } from "./infrastructure/jobs/job-handlers.js";
import { jobMessageSchema } from "./infrastructure/jobs/job-message.js";
import { sqsJobQueue } from "./infrastructure/jobs/sqs.queue.js";

initializeJobRuntime();

interface SqsRecord {
    readonly messageId: string;
    readonly body: string;
}

type WorkerEvent = { readonly Records: readonly SqsRecord[] } |
    { readonly action: "reconcile" | "verify-ses" };

export async function handler(event: WorkerEvent) {
    if (!sqsJobQueue) throw new Error("SQS job queue is not configured");
    const queue = sqsJobQueue;
    if ("Records" in event) {
        const batchItemFailures: { itemIdentifier: string }[] = [];
        for (const record of event.Records) {
            try {
                const message = jobMessageSchema.parse(JSON.parse(record.body));
                await handleJob(message);
            } catch (error) {
                logger.warn({ messageId: record.messageId, errorName: error instanceof Error ? error.name : "UnknownError" },
                    "Worker could not process SQS message");
                batchItemFailures.push({ itemIdentifier: record.messageId });
            }
        }
        return { batchItemFailures };
    }

    if (event.action === "reconcile") return reconciliationHandler(queue);
    if (event.action === "verify-ses" && emailProvider?.name === "ses") {
        const clientUrl = "http://localhost:4200";
        const result = await createEmailService(emailProvider, { clientUrl, allowLocalSigningLinks: true })
            .sendSigningInvitationEmail("success@simulator.amazonses.com", {
                recipientName: "SES mailbox simulator",
                envelopeTitle: "Zep docx worker verification",
                envelopeSubject: "Synthetic invitation",
                signingLink: `${clientUrl}/sign/simulator-check`,
            }, randomUUID());
        return { status: result.status, messageId: result.providerId, category: result.failureCategory };
    }
    throw new Error("Unsupported worker invocation");
}
