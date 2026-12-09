import { Resend } from "resend";

import { EmailProviderError } from "./email.provider.error.js";
import type {
    EmailMessage,
    EmailProvider,
    EmailProviderReceipt,
} from "./email.types.js";

const getErrorCategory = (error: {
    name: string;
    message: string;
    statusCode?: number | null;
}): string => {
    if (error.name !== "validation_error" || error.statusCode !== 403) {
        return error.name;
    }
    if (/only send testing emails to your own email address/i.test(error.message)) {
        return "testing_recipient_not_allowed";
    }
    if (/\bdomain is not verified/i.test(error.message)) {
        return "sender_domain_not_verified";
    }
    if (/reached the inboxes included in your plan/i.test(error.message)) {
        return "inbox_plan_limit";
    }
    return error.name;
};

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
            ...(message.attachments?.length && { attachments: message.attachments.map((attachment) => ({
                filename: attachment.filename,
                contentType: attachment.contentType,
                content: Buffer.from(attachment.content),
            })) }),
        }, {
            idempotencyKey: message.idempotencyKey,
            signal: AbortSignal.timeout(this.timeoutMs),
        });

        if (error) {
            throw new EmailProviderError(
                this.name,
                getErrorCategory(error),
                error.statusCode
            );
        }

        return { id: data.id };
    }
}

