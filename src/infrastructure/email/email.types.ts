export type EmailDeliveryStatus = "ACCEPTED" | "FAILED" | "NOT_SENT" | "QUEUED";

export interface EmailMessage {
    to: string;
    subject: string;
    html: string;
    text: string;
    idempotencyKey: string;
}

export interface EmailProviderReceipt {
    id?: string;
}

export interface EmailProvider {
    readonly name: string;
    send(message: EmailMessage): Promise<EmailProviderReceipt>;
}

export interface EmailDeliveryResult {
    status: Exclude<EmailDeliveryStatus, "QUEUED">;
    provider: string;
    providerId?: string;
    retryable?: boolean;
}

export interface EmailTemplateConfig {
    brandName: string;
    clientUrl: string;
    supportEmail?: string;
}

export interface RenderedEmail {
    subject: string;
    html: string;
    text: string;
}
