import { Resend } from "resend";

import { EmailProviderError } from "./email.provider.error.js";
import type {
    EmailMessage,
    EmailProvider,
    EmailProviderReceipt,
} from "./email.types.js";

export class ResendEmailProvider implements EmailProvider {
    readonly name = "resend";
    private readonly client: Resend;

    constructor(
        private readonly apiKey: string,
        private readonly from: string,
        private readonly replyTo?: string,
        private readonly timeoutMs = 10_000
    ) {
        this.client = new Resend(apiKey);
    }

    async send(message: EmailMessage): Promise<EmailProviderReceipt> {
        const { data, error } = await this.client.emails.send({
            from: this.from,
            to: message.to,
            subject: message.subject,
            html: message.html,
            text: message.text,
            ...(this.replyTo && { replyTo: this.replyTo }),
        }, {
            idempotencyKey: message.idempotencyKey,
            signal: AbortSignal.timeout(this.timeoutMs),
        });

        if (error) {
            throw new EmailProviderError(
                this.name,
                error.name,
                error.statusCode
            );
        }

        return { id: data.id };
    }
}

