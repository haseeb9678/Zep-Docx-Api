import { appendFile, mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";

import type {
    EmailMessage,
    EmailProvider,
    EmailProviderReceipt,
} from "./email.types.js";

export class OutboxEmailProvider implements EmailProvider {
    readonly name = "development-outbox";

    constructor(
        private readonly path = resolve(process.cwd(), ".zep-dot-email-outbox.jsonl")
    ) {}

    async send(message: EmailMessage): Promise<EmailProviderReceipt> {
        await mkdir(dirname(this.path), { recursive: true });
        const id = `outbox-${randomUUID()}`;
        await appendFile(this.path, `${JSON.stringify({
            id,
            to: message.to,
            subject: message.subject,
            text: message.text,
            html: message.html,
            createdAt: new Date().toISOString(),
        })}\n`, "utf8");
        return { id };
    }
}
