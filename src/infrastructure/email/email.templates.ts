import {
    accountEmailUrl, documentEmailUrl, documentInfo, emailBrand, escapeHtml, paragraph,
    primaryAction, renderEmail, securityNotice, senderMessage, verificationCode,
    InvalidEmailLinkError, type EmailBlock,
} from "./email.layout.js";
import { isEmailMailbox } from "./email.address.js";
import type { EmailTemplateConfig, PreparedEmail, RenderedEmail, SigningInvitationVariant, StoredTemplateData } from "./email.types.js";

export const businessEmailNames = {
    invitation: "zep-docx-signing-invitation",
    reminder: "zep-docx-signing-reminder",
    completed: "zep-docx-envelope-completed",
    action: "zep-docx-recipient-action",
} as const;

type BusinessEmailKind = keyof typeof businessEmailNames;
const token = (field: string, channel = "html") => "{{{" + channel + "." + field + "}}}";
const optional = (field: string, block: EmailBlock): EmailBlock => {
    const start = "{{#if text." + field + "}}";
    return { html: start + block.html + "{{/if}}", text: start + block.text + "{{/if}}" };
};

const footer: EmailBlock = optional("supportEmail", {
    html: 'Need help? <a href="mailto:' + token("supportEmail") + '" style="color:#115E59">Contact support</a>',
    text: "Need help? Contact " + token("supportEmail") + ".",
});
footer.html = "{{#unless text.supportEmail}}Zep docx{{/unless}}" + footer.html;

const blocks = {
    invitation: [
        paragraph(token("introduction")), documentInfo(token("documentName"), [{ label: "From", value: token("senderName") }]),
        optional("customSubject", paragraph("Subject: " + token("customSubject"), true)),
        optional("expirationDate", paragraph("Link expires: " + token("expirationDate"), true)),
        optional("customMessage", senderMessage(token("customMessage"))),
        primaryAction(token("actionLabel"), token("signingUrl")), securityNotice(token("notice")),
    ],
    completed: [
        paragraph(token("introduction")),
        documentInfo(token("documentName"), [{ label: "Status", value: "Completed" }, { label: "Revision", value: token("revision") }]),
        optional("completedAt", paragraph("Completed at: " + token("completedAt"), true)),
        primaryAction("Download signed document", token("documentUrl")), securityNotice(token("notice")),
    ],
    action: [
        paragraph(token("introduction")), documentInfo(token("documentName"), []),
        optional("completedAt", paragraph("Recorded at: " + token("completedAt"), true)),
        paragraph("The completed PDF is shared separately once all required actions and document processing are complete.", true),
    ],
};

const compile = (layout: keyof typeof blocks, preview: string): RenderedEmail => {
    const result = renderEmail({ clientUrl: "https://example.invalid" }, {
        subject: token("subject", "text"), heading: token("heading"), preview, blocks: blocks[layout], footer,
    });
    return { ...result, text: result.text.replaceAll("{{{html.", "{{{text.") };
};

export const storedBusinessTemplates: Readonly<Record<BusinessEmailKind, RenderedEmail>> = {
    invitation: compile("invitation", "Open your private invitation to review the document."),
    reminder: compile("invitation", "A private invitation is awaiting your response."),
    completed: compile("completed", "Your completed agreement is ready to download."),
    action: compile("action", "A recipient step has been recorded."),
};

export const cognitoCodeTemplate = renderEmail({ clientUrl: "https://example.invalid" }, {
    subject: "Your Zep docx security code",
    heading: "Your security code",
    preview: "Use this code to continue securely in Zep docx.",
    blocks: [
        paragraph("Enter this code in Zep docx to verify your email address or continue recovering your account."),
        verificationCode("{####}", "For your security, keep this code private."),
        securityNotice("If you didn't request this code, you can ignore this email."),
    ],
});

export class InvalidEmailTemplateDataError extends Error {
    constructor() { super("Required email template data is missing or invalid"); }
}

const normalizeSubject = (value: string) =>
    Array.from(value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").trim()).slice(0, 200).join("");

function prepare(kind: BusinessEmailKind, config: EmailTemplateConfig, fields: Record<string, string>, required: string[]): PreparedEmail {
    if (required.some(field => typeof fields[field] !== "string" || !fields[field].trim())) {
        throw new InvalidEmailTemplateDataError();
    }
    const supportEmail = config.supportEmail && isEmailMailbox(config.supportEmail) ? config.supportEmail : "";
    const text = { ...fields, subject: normalizeSubject(fields.subject), supportEmail };
    if (!text.subject) throw new InvalidEmailTemplateDataError();
    const html = Object.fromEntries(Object.entries(text).map(([key, value]) =>
        [key, escapeHtml(value).replace(/\r\n|\r|\n/g, "<br>")],
    ));
    const data: StoredTemplateData = { text, html };
    const template = storedBusinessTemplates[kind];
    const preview = (markup: string) => markup
        .replace(/{{#(if|unless) text\.(\w+)}}([\s\S]*?){{\/\1}}/g,
            (_, condition: string, key: string, content: string) => Boolean(text[key as keyof typeof text]) === (condition === "if") ? content : "")
        .replace(/{{{(text|html)\.(\w+)}}}/g, (_, channel: keyof StoredTemplateData, key: string) => data[channel][key] ?? "");
    return { subject: preview(template.subject), text: preview(template.text).trim(), html: preview(template.html),
        storedTemplate: { name: businessEmailNames[kind], data } };
}

const utcFormat = new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit",
    timeZone: "UTC", timeZoneName: "short", hourCycle: "h23",
});
const utc = (value?: string): string => {
    const date = value ? new Date(value) : undefined;
    return date && !Number.isNaN(date.getTime()) ? utcFormat.format(date) : "";
};
const displayName = (value: string) => value.replace(/\s+/g, " ").trim();
const intro = (name: string, message: string) => displayName(name) ? "Hi " + displayName(name) + ",\n" + message : message;

function privateActionUrl(config: EmailTemplateConfig, value: string, purpose: "sign" | "completed"): string {
    const href = documentEmailUrl(config, value, purpose);
    const url = new URL(href);
    const authorizedLocalLink = config.allowLocalSigningLinks === true && url.origin === "http://localhost:4200";
    if (process.env.NODE_ENV === "production" && !authorizedLocalLink &&
        (url.protocol !== "https:" || /^(?:localhost|.+\.localhost|127(?:\.\d+){3}|\[::1\])$/i.test(url.hostname))) {
        throw new InvalidEmailLinkError();
    }
    return href;
}

export const renderWelcomeEmail = (config: EmailTemplateConfig, input: { firstName: string }): RenderedEmail => renderEmail(config, {
    subject: "Welcome to " + emailBrand, heading: "Welcome to " + emailBrand, preview: "Your email is verified and your account is ready.",
    blocks: [paragraph(intro(input.firstName, "Your email is verified and your account is ready.")),
        primaryAction("Open your account", accountEmailUrl(config, "/"))],
});

interface SigningInvitation {
    recipientName: string;
    envelopeTitle: string;
    envelopeSubject: string;
    creatorName?: string | null;
    creatorMessage?: string | null;
    signingLink: string;
    expiresAt?: string;
    variant?: SigningInvitationVariant;
    approver?: boolean;
}

export function renderSigningInvitationEmail(config: EmailTemplateConfig, input: SigningInvitation): PreparedEmail {
    const sender = displayName(input.creatorName ?? "") || "The document sender";
    const verb = input.approver ? "approve" : "sign";
    const request = input.approver ? "approval" : "signature";
    const reminder = input.variant === "reminder";
    const sequential = input.variant === "sequential";
    const heading = reminder ? "A reminder to complete your " + request : sequential
        ? "It's your turn to " + verb : "Your " + request + " is requested";
    const subject = reminder ? "Reminder from " + sender + " to complete your " + request : sequential
        ? "It's your turn to " + verb : sender + " has requested your " + request;
    return prepare(reminder ? "reminder" : "invitation", config, {
        subject, heading, senderName: sender, documentName: input.envelopeTitle,
        introduction: intro(input.recipientName, reminder
            ? "A document from " + sender + " is awaiting your " + request + "."
            : sender + " has invited you to review and " + verb + " a document."),
        customSubject: input.envelopeSubject.trim(), customMessage: input.creatorMessage?.trim() ?? "",
        expirationDate: utc(input.expiresAt), signingUrl: privateActionUrl(config, input.signingLink, "sign"),
        actionLabel: reminder ? (input.approver ? "Continue review" : "Continue signing") : "Review and " + verb + " document",
        notice: "This private link is assigned to you. Please don't forward it.",
    }, ["subject", "documentName", "signingUrl"]);
}

export function renderCompletionEmail(config: EmailTemplateConfig, input: {
    recipientName: string; envelopeTitle: string; revisionNumber: number;
    completedAt: string; linkExpiresAt: string; completedDocumentLink: string; hasApprovers?: boolean;
}): PreparedEmail {
    const expiry = utc(input.linkExpiresAt);
    return prepare("completed", config, {
        subject: "Completed: " + input.envelopeTitle, heading: "Your completed agreement is ready",
        introduction: intro(input.recipientName, input.hasApprovers
            ? "All required participants have completed their steps."
            : "All required participants have signed this document."),
        documentName: input.envelopeTitle, revision: String(input.revisionNumber), completedAt: utc(input.completedAt),
        documentUrl: privateActionUrl(config, input.completedDocumentLink, "completed"),
        notice: "This private link is assigned to you." + (expiry ? " It expires at " + expiry + "." : "") + " Please don't forward it.",
    }, ["documentName", "documentUrl"]);
}

export function renderRecipientActionEmail(config: EmailTemplateConfig, input: {
    name: string; signerName: string; documentTitle: string; action: "signed" | "approved";
    creatorNotice: boolean; completedAt: string;
}): PreparedEmail {
    const approval = input.action === "approved";
    const heading = input.creatorNotice ? "A recipient " + input.action + " your document"
        : "Your " + (approval ? "approval" : "signature") + " was recorded";
    return prepare("action", config, {
        heading, subject: heading + " - " + input.documentTitle, documentName: input.documentTitle,
        introduction: intro(input.name, input.creatorNotice
            ? (displayName(input.signerName) || "A recipient") + " " + input.action + " your document."
            : "We recorded that you " + input.action + " the document below."),
        completedAt: utc(input.completedAt),
    }, ["documentName"]);
}
