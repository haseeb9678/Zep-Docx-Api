import { cognitoCodeTemplate, renderCompletionEmail, renderRecipientActionEmail, renderSigningInvitationEmail, renderWelcomeEmail } from "./email.templates.js";
import type { EmailTemplateConfig } from "./email.types.js";

export function createEmailPreviews() {
    const config: EmailTemplateConfig = {
        clientUrl: "https://app.example.test",
        signingUrl: "https://sign.example.test",
        supportEmail: "support@example.test",
    };
    const name = { firstName: "Ada" };
    const token = "synthetic-preview-token";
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
        "cognito-code": { ...cognitoCodeTemplate, html: cognitoCodeTemplate.html.replace("{####}", "824 613"), text: cognitoCodeTemplate.text.replace("{####}", "824 613") },
        welcome: renderWelcomeEmail(config, name),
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
