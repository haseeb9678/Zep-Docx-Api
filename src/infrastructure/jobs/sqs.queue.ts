import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { NodeHttpHandler } from "@smithy/node-http-handler";
import { env } from "../../config/env.js";
import { jobMessageSchema, type QueueProvider } from "./job-message.js";

const queueUrl = env.SQS_JOB_QUEUE_URL;
const client = queueUrl && new SQSClient({
    region: env.AWS_REGION,
    maxAttempts: 2,
    requestHandler: new NodeHttpHandler({ connectionTimeout: 1_000, requestTimeout: 2_000 }),
});

export const sqsJobQueue: QueueProvider | undefined = client && queueUrl ? {
    async publish(message) {
        await client.send(new SendMessageCommand({
            QueueUrl: queueUrl,
            MessageBody: JSON.stringify(jobMessageSchema.parse(message)),
        }), { abortSignal: AbortSignal.timeout(2_500) });
    },
} : undefined;
