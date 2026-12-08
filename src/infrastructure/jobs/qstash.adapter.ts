import { Client, Receiver } from "@upstash/qstash";
import { setTimeout as delay } from "node:timers/promises";
import { jobPath, type JobMessage, type JobType, type QueueProvider } from "./job-message.js";

interface QStashSettings {
    token: string;
    currentSigningKey: string;
    nextSigningKey: string;
    publicUrl: string;
    timeoutSeconds: number;
}

export class QStashAdapter implements QueueProvider {
    private readonly client: Client;
    private readonly receiver: Receiver;

    constructor(private readonly settings: QStashSettings) {
        this.client = new Client({
            token: settings.token,
            retry: false,
            devMode: false,
            enableTelemetry: false,
        });
        this.receiver = new Receiver({
            currentSigningKey: settings.currentSigningKey,
            nextSigningKey: settings.nextSigningKey,
            devMode: false,
        });
    }

    private destination(type: JobType): string {
        return new URL(jobPath(type), this.settings.publicUrl).href;
    }

    async publish(message: JobMessage): Promise<void> {
        const deadline = new AbortController();
        try {
            await Promise.race([this.client.publishJSON({
                url: this.destination(message.type),
                body: message,
                retries: 2,
                timeout: this.settings.timeoutSeconds,
                flowControl: {
                    key: `zep-docx-${new URL(this.settings.publicUrl).hostname}-${message.type.toLowerCase()}`,
                    parallelism: message.type === "PDF" ? 1 : 2,
                },
            }), delay(3_000, undefined, { signal: deadline.signal }).then(() => {
                throw new Error("QStash publication exceeded the request budget");
            })]);
        } finally {
            deadline.abort();
        }
    }

    async verify(type: JobType, signature: string, body: string): Promise<boolean> {
        try {
            return await this.receiver.verify({ signature, body, url: this.destination(type) });
        } catch {
            return false;
        }
    }
}

