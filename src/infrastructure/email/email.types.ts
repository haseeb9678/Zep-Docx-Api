import type { EmailFailureDisposition } from "./email.provider.error.js";

export type EmailDeliveryStatus = "ACCEPTED" | "FAILED" | "NOT_SENT" | "QUEUED";

export interface EmailMessage extends PreparedEmail {
    to: string;
    idempotencyKey: string;
    attachments?: readonly {
        filename: string;
        contentType: string;
        content: Uint8Array;
    }[];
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
    disposition?: EmailFailureDisposition;
    failureCategory?: string;
}

export interface EmailTemplateConfig {
    clientUrl: string;
    signingUrl?: string;
    supportEmail?: string;
    allowLocalSigningLinks?: boolean;
}

export type SigningInvitationVariant = "initial" | "sequential" | "reminder";

export interface RenderedEmail {
    subject: string;
    html: string;
    text: string;
}

export interface StoredTemplateData {
    html: Record<string, string>;
    text: Record<string, string>;
}

export interface PreparedEmail extends RenderedEmail {
    storedTemplate?: { name: string; data: StoredTemplateData };
}
