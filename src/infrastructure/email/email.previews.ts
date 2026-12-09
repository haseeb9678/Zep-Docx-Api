import {
    renderAuthOtpEmail, renderCompletionEmail, renderNewLoginEmail, renderPasswordChangedEmail,
    renderPasswordResetEmail, renderRecipientActionEmail, renderSigningInvitationEmail,
    renderVerificationEmail, renderWelcomeEmail,
} from "./email.templates.js";
import type { EmailTemplateConfig } from "./email.types.js";

export function createEmailPreviews() {
    const config: EmailTemplateConfig = {
        clientUrl: "https://app.example.test",
        signingUrl: "https://sign.example.test",
        supportEmail: "support@example.test",
    };
    const name = { firstName: "Ada" };
    const token = "synthetic-preview-token";
    const accountCode = { ...name, code: "042681", expiresInMinutes: 10 } as const;
    const invitation = {
        recipientName: "Ada Lovelace",
        envelopeTitle: "Northstar Studio Service Agreement",
        envelopeSubject: "Service agreement for the January project",
        creatorName: "Grace Hopper",
        creatorMessage: "Please review the scope and payment schedule before signing.\nThank you, Ada.",
        signingLink: `https://sign.example.test/sign/${token}`,
        expiresAt: "2026-01-20T12:00:00.000Z",
    };
    const completedAt = "2026-01-15T12:04:21.000Z";
    const receipt = {
        name: "Ada", signerName: "Ada Lovelace", documentTitle: invitation.envelopeTitle, completedAt,
    };
    return {
        verification: renderAuthOtpEmail(config, { ...accountCode, purpose: "verify" }),
        "verification-link": renderVerificationEmail(config, { ...name, token, expiresInMinutes: 60 }),
        "sign-in-code": renderAuthOtpEmail(config, accountCode),
        "password-reset": renderAuthOtpEmail(config, { ...accountCode, purpose: "reset" }),
        "password-reset-link": renderPasswordResetEmail(config, { ...name, token, expiresInMinutes: 30 }),
        "password-change-code": renderAuthOtpEmail(config, { ...accountCode, purpose: "change" }),
        welcome: renderWelcomeEmail(config, name),
        "password-changed": renderPasswordChangedEmail(config, { ...name, changedAt: new Date(completedAt) }),
        "new-login": renderNewLoginEmail(config, {
            ...name, loggedInAt: new Date(completedAt), ipAddress: "203.0.113.42", userAgent: "Preview browser",
        }),
        "signing-invitation": renderSigningInvitationEmail(config, invitation),
        "sequential-signing": renderSigningInvitationEmail(config, { ...invitation, variant: "sequential" }),
        "signing-reminder": renderSigningInvitationEmail(config, { ...invitation, variant: "reminder" }),
        "approval-invitation": renderSigningInvitationEmail(config, { ...invitation, approver: true }),
        "completed-document": renderCompletionEmail(config, {
            recipientName: name.firstName, envelopeTitle: invitation.envelopeTitle, revisionNumber: 2,
            completedAt, linkExpiresAt: "2026-01-22T12:04:21.000Z",
            completedDocumentLink: `https://sign.example.test/completed?token=${token}`,
        }),
        "signature-receipt": renderRecipientActionEmail(config, { ...receipt, action: "signed", creatorNotice: false }),
        "approval-receipt": renderRecipientActionEmail(config, { ...receipt, action: "approved", creatorNotice: false }),
        "recipient-signed": renderRecipientActionEmail(config, { ...receipt, name: "Grace", action: "signed", creatorNotice: true }),
        "recipient-approved": renderRecipientActionEmail(config, { ...receipt, name: "Grace", action: "approved", creatorNotice: true }),
    };
}
