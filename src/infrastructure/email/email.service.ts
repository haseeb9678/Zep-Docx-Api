import { createHash, randomUUID } from "node:crypto";

import { AppError } from "../../common/errors/app.error.js";
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import { EmailProviderError } from "./email.provider.error.js";
import { OutboxEmailProvider } from "./outbox.provider.js";
import { ResendEmailProvider } from "./resend.provider.js";
import {
    renderNewLoginEmail,
    renderAuthOtpEmail,
    renderPasswordChangedEmail,
    renderPasswordResetEmail,
    renderVerificationEmail,
    renderWelcomeEmail,
    renderSigningInvitationEmail,
    renderCompletionEmail,
    renderRecipientActionEmail,
} from "./email.templates.js";
import type {
    EmailDeliveryResult,
    EmailMessage,
    EmailProvider,
    EmailTemplateConfig,
    RenderedEmail,
} from "./email.types.js";

export interface EmailLogger {
    warn(fields: Record<string, unknown>, message: string): void;
}

const resendErrorCategories = new Set([
    "invalid_idempotency_key",
    "validation_error",
    "testing_recipient_not_allowed",
    "sender_domain_not_verified",
    "inbox_plan_limit",
    "missing_api_key",
    "restricted_api_key",
    "invalid_api_key",
    "not_found",
    "method_not_allowed",
    "invalid_idempotent_request",
    "concurrent_idempotent_requests",
    "invalid_attachment",
    "invalid_from_address",
    "invalid_access",
    "invalid_parameter",
    "invalid_region",
    "missing_required_field",
    "monthly_quota_exceeded",
    "daily_quota_exceeded",
    "rate_limit_exceeded",
    "security_error",
    "application_error",
    "internal_server_error",
]);

const templateConfig: EmailTemplateConfig = {
    brandName: env.EMAIL_BRAND_NAME,
    clientUrl: env.CLIENT_URL,
    supportEmail: env.EMAIL_SUPPORT_EMAIL,
};

const configuredProvider = (): EmailProvider | null => {
    if (env.EMAIL_DELIVERY_MODE === "resend") {
        if (!env.RESEND_API_KEY || !env.EMAIL_FROM) {
            throw new AppError(
                "Resend email delivery is not configured",
                503,
                "SERVICE_UNAVAILABLE"
            );
        }
        return new ResendEmailProvider(
            env.RESEND_API_KEY,
            env.EMAIL_FROM,
            env.EMAIL_REPLY_TO,
            env.EMAIL_TIMEOUT_MS
        );
    }
    if (env.EMAIL_DELIVERY_MODE === "console" && env.NODE_ENV === "development") {
        return new OutboxEmailProvider();
    }
    return null;
};

export const createEmailService = (
    provider: EmailProvider | null,
    config: EmailTemplateConfig = templateConfig,
    log: EmailLogger = logger
) => {
    const ensureAvailable = (): void => {
        if (!provider) {
            throw new AppError(
                "Email delivery is not configured for this environment",
                503,
                "SERVICE_UNAVAILABLE"
            );
        }
    };

    const send = async (
        to: string,
        rendered: RenderedEmail,
        idempotencyKey?: string
    ): Promise<EmailDeliveryResult> => {
        if (!provider) {
            return { status: "NOT_SENT", provider: "none" };
        }
        const message: EmailMessage = {
            to,
            ...rendered,
            idempotencyKey: idempotencyKey ?? randomUUID(),
        };

        try {
            const receipt = await provider.send(message);
            return {
                status: "ACCEPTED",
                provider: provider.name,
                ...(receipt.id && { providerId: receipt.id }),
            };
        } catch (error) {
            const category = error instanceof EmailProviderError
                && resendErrorCategories.has(error.category)
                ? error.category
                : "provider_error";
            const statusCode = error instanceof EmailProviderError
                ? error.statusCode
                : undefined;
            log.warn({
                provider: provider.name,
                category,
                ...(statusCode !== undefined && { statusCode }),
            }, "Email provider rejected or failed to accept a message");
            const retryable = statusCode == null || statusCode === 408 || statusCode === 429 || statusCode >= 500 ||
                category === "concurrent_idempotent_requests";
            return { status: "FAILED", provider: provider.name, ...(!retryable && { retryable: false }) };
        }
    };

    const stableIdempotencyKey = (kind: string, token: string): string =>
        createHash("sha256").update(`${kind}:${token}`).digest("hex");

    return {
        ensureAvailable,
        sendVerificationEmail(to: string, firstName: string, token: string, expiresInMinutes: number) {
            return send(
                to,
                renderVerificationEmail(config, { firstName, token, expiresInMinutes }),
                stableIdempotencyKey("verification", token)
            );
        },
        sendAuthOtpEmail(to: string, firstName: string, code: string, expiresInMinutes: number, challengeId: string, purpose?: "reset" | "verify" | "change") {
            return send(
                to,
                renderAuthOtpEmail(config, { firstName, code, expiresInMinutes, ...(purpose && { purpose }) }),
                stableIdempotencyKey("auth-otp", `${challengeId}:${code}`)
            );
        },
        sendWelcomeEmail(to: string, firstName: string, key?: string) {
            return send(to, renderWelcomeEmail(config, { firstName }), key);
        },
        sendPasswordResetEmail(to: string, firstName: string, token: string, expiresInMinutes: number) {
            return send(
                to,
                renderPasswordResetEmail(config, { firstName, token, expiresInMinutes }),
                stableIdempotencyKey("password-reset", token)
            );
        },
        sendPasswordChangedEmail(to: string, firstName: string, key?: string, changedAt = new Date()) {
            return send(to, renderPasswordChangedEmail(config, {
                firstName,
                changedAt,
            }), key);
        },
        sendNewLoginEmail(to: string, input: {
            firstName: string;
            loggedInAt: Date;
            ipAddress?: string;
            userAgent?: string;
        }, key?: string) {
            return send(to, renderNewLoginEmail(config, input), key);
        },
        sendSigningInvitationEmail(to: string, input: {
            recipientName: string;
            envelopeTitle: string;
            envelopeSubject: string;
            creatorName?: string | null;
            creatorMessage?: string | null;
            signingLink: string;
            expiresAt: string;
        }, invitationSeed: string) {
            return send(
                to,
                renderSigningInvitationEmail(config, input),
                stableIdempotencyKey("signing-invitation", invitationSeed)
            );
        },
        sendCompletionEmail(to: string, input: {
            recipientName: string;
            envelopeTitle: string;
            revisionNumber: number;
            completedAt: string;
            linkExpiresAt: string;
            completedDocumentLink: string;
        }, deliverySeed: string) {
            return send(
                to,
                renderCompletionEmail(config, input),
                stableIdempotencyKey("completion", deliverySeed)
            );
        },
        sendRecipientActionEmail(to: string, input: Parameters<typeof renderRecipientActionEmail>[1], deliverySeed: string) {
            return send(to, renderRecipientActionEmail(config, input), stableIdempotencyKey("recipient-action", deliverySeed));
        },
    };
};

export const emailService = createEmailService(configuredProvider());
