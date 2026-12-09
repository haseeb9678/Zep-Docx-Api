import {
    accountEmailUrl, documentEmailUrl, documentInfo, emailBrand, metadata, paragraph,
    primaryAction, renderEmail, securityNotice, senderMessage, successIndicator, verificationCode,
} from "./email.layout.js";
import type { EmailTemplateConfig, RenderedEmail, SigningInvitationVariant } from "./email.types.js";

const utcFormat = new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit",
    timeZone: "UTC", timeZoneName: "short", hourCycle: "h23",
});

const utc = (value: string | Date): string | undefined => {
    const date = typeof value === "string" ? new Date(value) : value;
    return Number.isNaN(date.getTime()) ? undefined : utcFormat.format(date);
};

const displayName = (value: string): string => value.replace(/\s+/g, " ").trim();
const intro = (name: string, message: string) => {
    const recipient = displayName(name);
    return paragraph(recipient ? `Hi ${recipient},\n${message}` : message);
};
const productSubject = (title: string) => `${title} | ${emailBrand}`;
const expiresIn = (minutes: number) => `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;

const otpContent = {
    verify: {
        subject: "Verify your email address",
        heading: "Verify your email address.",
        intro: "You're one step away from getting started with Zep docx. Enter the verification code below to confirm your email address.",
        preview: "Confirm your email address to finish setting up your account.",
    },
    reset: {
        subject: "Your password reset code",
        heading: "Let's reset your password.",
        intro: "We received a request to reset your Zep docx password. Use the security code below to continue.",
        preview: "Continue with your password reset.",
    },
    change: {
        subject: "Your password change code",
        heading: "Confirm your password change.",
        intro: "Enter this code to confirm the password change you requested.",
        preview: "Confirm your password change.",
    },
    signIn: {
        subject: "Your sign-in verification code",
        heading: "Confirm your sign-in.",
        intro: "Enter this verification code to finish signing in to Zep docx.",
        preview: "Finish signing in to your account.",
    },
} as const;

export const renderAuthOtpEmail = (
    config: EmailTemplateConfig,
    input: { firstName: string; code: string; expiresInMinutes: number; purpose?: "reset" | "verify" | "change" },
): RenderedEmail => {
    const copy = otpContent[input.purpose ?? "signIn"];
    return renderEmail(config, {
        subject: productSubject(copy.subject),
        heading: copy.heading,
        preview: copy.preview,
        blocks: [
            intro(input.firstName, copy.intro),
            verificationCode(input.code, `This code expires in ${expiresIn(input.expiresInMinutes)}.`),
            securityNotice("Keep this code to yourself. If you didn't request it, you can ignore this email.",
                input.purpose === "reset" ? "Your security comes first." : undefined),
        ],
    });
};

export const renderVerificationEmail = (
    config: EmailTemplateConfig,
    input: { firstName: string; token: string; expiresInMinutes: number },
): RenderedEmail => renderEmail(config, {
    subject: productSubject("Verify your email address"),
    heading: "Verify your email address.",
    preview: "Confirm your email address to finish setting up your account.",
    blocks: [
        intro(input.firstName, "Confirm your email address to finish setting up your Zep docx account."),
        primaryAction("Verify email address", accountEmailUrl(config, "/verify-email", input.token)),
        securityNotice(`This link expires in ${expiresIn(input.expiresInMinutes)}. If you didn't request verification, you can ignore this email.`),
    ],
});

export const renderPasswordResetEmail = (
    config: EmailTemplateConfig,
    input: { firstName: string; token: string; expiresInMinutes: number },
): RenderedEmail => renderEmail(config, {
    subject: productSubject("Reset your password"),
    heading: "Let's reset your password.",
    preview: "Continue with your password reset.",
    blocks: [
        intro(input.firstName, "We received a request to reset your Zep docx password. Use the private link below to continue."),
        primaryAction("Reset password", accountEmailUrl(config, "/reset-password", input.token)),
        securityNotice(`This link expires in ${expiresIn(input.expiresInMinutes)}. Keep it private. If you didn't request a reset, you can ignore this email.`,
            "Your security comes first."),
    ],
});

export const renderWelcomeEmail = (
    config: EmailTemplateConfig,
    input: { firstName: string },
): RenderedEmail => renderEmail(config, {
    subject: `Welcome to ${emailBrand}`,
    heading: `Welcome to ${emailBrand}.`,
    preview: "Your email is verified and your account is ready.",
    blocks: [
        intro(input.firstName, "Your email is verified and your account is ready. You can now sign in and start preparing documents."),
        primaryAction("Open your account", accountEmailUrl(config, "/")),
    ],
});

export const renderPasswordChangedEmail = (
    config: EmailTemplateConfig,
    input: { firstName: string; changedAt: Date },
): RenderedEmail => {
    const when = utc(input.changedAt);
    return renderEmail(config, {
        subject: productSubject("Your password was changed"),
        heading: "Your password changed.",
        preview: "Confirmation of a recent change to your account.",
        blocks: [
            intro(input.firstName, "The password for your Zep docx account was changed."),
            ...(when ? [metadata([{ label: "Changed at", value: when }])] : []),
            securityNotice("If you didn't make this change, reset your password immediately and contact support if you need help."),
        ],
    });
};

export const renderNewLoginEmail = (
    config: EmailTemplateConfig,
    input: { firstName: string; loggedInAt: Date; ipAddress?: string; userAgent?: string },
): RenderedEmail => {
    const when = utc(input.loggedInAt);
    const details = [
        ...(when ? [{ label: "Sign-in time", value: when }] : []),
        ...(input.ipAddress ? [{ label: "IP address", value: input.ipAddress }] : []),
        ...(input.userAgent ? [{ label: "Browser or device", value: input.userAgent }] : []),
    ];
    return renderEmail(config, {
        subject: productSubject("New sign-in to your account"),
        heading: "New sign-in detected.",
        preview: "Review a new sign-in to your Zep docx account.",
        blocks: [
            intro(input.firstName, "We noticed a new sign-in to your Zep docx account."),
            ...(details.length ? [metadata(details)] : []),
            securityNotice("If this wasn't you, change your password and review your active sessions."),
        ],
    });
};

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

const signingCopy = (sender: string, variant: SigningInvitationVariant | undefined, approver: boolean) => {
    const verb = approver ? "approve" : "sign";
    const label = `Review and ${verb} document`;
    if (variant === "sequential") {
        return { heading: `It's your turn to ${verb}.`, label,
            intro: `Your ${approver ? "approval" : "signing"} step for ${sender}'s document is now available.` };
    }
    if (variant === "reminder") {
        return { heading: `A reminder to complete your ${approver ? "approval" : "signature"}.`,
            label: approver ? "Continue review" : "Continue signing",
            intro: `A document from ${sender} is awaiting your ${approver ? "approval" : "signature"}.` };
    }
    return { heading: `Your ${approver ? "approval" : "signature"} is requested.`, label,
        intro: `${sender} has invited you to review and ${approver ? "approve" : "electronically sign"} a document using Zep docx.` };
};

export const renderSigningInvitationEmail = (config: EmailTemplateConfig, input: SigningInvitation): RenderedEmail => {
    const sender = displayName(input.creatorName ?? "") || "The document sender";
    const copy = signingCopy(sender, input.variant, input.approver === true);
    const deadline = input.expiresAt ? utc(input.expiresAt) : undefined;
    const message = input.creatorMessage?.trim();
    const providedSubject = input.envelopeSubject.trim();
    const request = input.approver ? "approval" : "signature";
    return renderEmail(config, {
        subject: input.variant === "reminder" ? `Reminder from ${sender} to complete your ${request}`
            : input.variant === "sequential" ? `It's your turn to ${input.approver ? "approve" : "sign"}`
            : `${sender} has requested your ${request}`,
        heading: copy.heading,
        preview: input.variant === "reminder"
            ? "A private invitation is awaiting your response."
            : "Open your private invitation to review the document.",
        blocks: [
            intro(input.recipientName, copy.intro),
            documentInfo(input.envelopeTitle, [
                { label: "From", value: sender },
                ...(providedSubject ? [{ label: "Subject", value: providedSubject }] : []),
                ...(deadline ? [{ label: "Link expires", value: deadline }] : []),
            ]),
            ...(message ? [senderMessage(message)] : []),
            primaryAction(copy.label, documentEmailUrl(config, input.signingLink, "sign")),
            securityNotice("This is your personal signing link. It grants access to the issued document, so please don't forward it.",
                undefined, input.variant === "reminder"),
        ],
    });
};

export const renderCompletionEmail = (
    config: EmailTemplateConfig,
    input: {
        recipientName: string; envelopeTitle: string; revisionNumber: number;
        completedAt: string; linkExpiresAt: string; completedDocumentLink: string; hasApprovers?: boolean;
    },
): RenderedEmail => {
    const completed = utc(input.completedAt);
    const expires = utc(input.linkExpiresAt);
    return renderEmail(config, {
        subject: `Completed: ${input.envelopeTitle}`,
        heading: "Signed. Sealed. Completed.",
        preview: "Your completed agreement is ready to download.",
        blocks: [
            successIndicator(),
            intro(input.recipientName, input.hasApprovers
                ? "All required participants have completed their steps. Your completed agreement is ready to download."
                : "All required participants have signed your document. Your completed agreement is ready to download."),
            documentInfo(input.envelopeTitle, [
                { label: "Status", value: "Completed" },
                { label: "Revision", value: String(input.revisionNumber) },
                ...(completed ? [{ label: "Completed at", value: completed }] : []),
            ]),
            primaryAction("Download signed document", documentEmailUrl(config, input.completedDocumentLink, "completed")),
            securityNotice(`This private link is assigned to you and grants access to the completed revision.${expires
                ? ` It expires at ${expires}.` : ""} Please don't forward it.`),
        ],
    });
};

export const renderRecipientActionEmail = (
    config: EmailTemplateConfig,
    input: {
        name: string; signerName: string; documentTitle: string; action: "signed" | "approved";
        creatorNotice: boolean; completedAt: string;
    },
): RenderedEmail => {
    const recorded = utc(input.completedAt);
    const heading = input.creatorNotice
        ? (input.action === "approved" ? "A recipient approved your document." : "A recipient signed your document.")
        : (input.action === "approved" ? "Your approval was recorded." : "Your signature was recorded.");
    return renderEmail(config, {
        subject: input.creatorNotice ? `Recipient activity · ${input.documentTitle}`
            : `${input.action === "approved" ? "Your approval receipt" : "Your signing receipt"} · ${input.documentTitle}`,
        heading,
        preview: "A recipient step has been recorded.",
        blocks: [
            intro(input.name, input.creatorNotice
                ? `${displayName(input.signerName) || "A recipient"} ${input.action} your document.`
                : `We recorded that you ${input.action} the document below.`),
            documentInfo(input.documentTitle, recorded ? [{ label: "Recorded at", value: recorded }] : []),
            paragraph("The completed PDF is shared separately once all required actions and document processing are complete.", true),
        ],
    });
};
