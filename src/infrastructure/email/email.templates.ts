import type {
    EmailTemplateConfig,
    RenderedEmail,
} from "./email.types.js";

const escapeHtml = (value: string): string =>
    value.replace(/[&<>"']/g, (character) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        "\"": "&quot;",
        "'": "&#39;",
    })[character]!);

const actionUrl = (
    clientUrl: string,
    path: string,
    token: string
): string => {
    const url = new URL(path, clientUrl);
    url.searchParams.set("token", token);
    return url.toString();
};

const renderLayout = (
    config: EmailTemplateConfig,
    title: string,
    content: string,
    text: string
): Pick<RenderedEmail, "html" | "text"> => {
    const brandName = escapeHtml(config.brandName);
    const support = config.supportEmail
        ? `<p style="margin:24px 0 0;color:#64748b;font-size:13px;line-height:20px">Need help? Contact <a href="mailto:${escapeHtml(config.supportEmail)}" style="color:#334155">${escapeHtml(config.supportEmail)}</a>.</p>`
        : "";
    const supportText = config.supportEmail
        ? `\n\nNeed help? Contact ${config.supportEmail}.`
        : "";

    return {
        html: `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>
<body style="margin:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f1f5f9;padding:32px 12px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px">
        <tr><td style="padding:28px 32px 12px;border-bottom:1px solid #e2e8f0">
          <p style="margin:0;color:#2563eb;font-size:14px;font-weight:700;letter-spacing:.04em">${brandName}</p>
        </td></tr>
        <tr><td style="padding:28px 32px 32px">
          <h1 style="margin:0 0 16px;font-size:24px;line-height:32px">${escapeHtml(title)}</h1>
          ${content}
          ${support}
        </td></tr>
        <tr><td style="padding:18px 32px;border-top:1px solid #e2e8f0;color:#64748b;font-size:12px;line-height:18px">
          This is an automated security message from ${brandName}. If you did not expect it, you can safely ignore it.
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`,
        text: `${text}${supportText}\n\nThis is an automated security message from ${config.brandName}. If you did not expect it, you can safely ignore it.`,
    };
};

const greeting = (firstName: string): string =>
    firstName.trim() ? `Hi ${firstName.trim()},` : "Hello,";

const actionContent = (
    label: string,
    url: string,
    description: string
): string => `<p style="margin:0 0 18px;color:#334155;font-size:15px;line-height:24px">${escapeHtml(description)}</p>
<table role="presentation" cellspacing="0" cellpadding="0" style="margin:24px 0">
  <tr><td bgcolor="#2563eb" style="border-radius:8px">
    <a href="${escapeHtml(url)}" style="display:inline-block;padding:13px 20px;color:#ffffff;text-decoration:none;font-size:14px;font-weight:700">${escapeHtml(label)}</a>
  </td></tr>
</table>
<p style="margin:0;color:#64748b;font-size:13px;line-height:20px">If the button does not work, copy and paste this link into your browser:<br><a href="${escapeHtml(url)}" style="color:#2563eb;word-break:break-all">${escapeHtml(url)}</a></p>`;

export const renderVerificationEmail = (
    config: EmailTemplateConfig,
    input: { firstName: string; token: string; expiresInMinutes: number }
): RenderedEmail => {
    const url = actionUrl(config.clientUrl, "/verify-email", input.token);
    const text = `${greeting(input.firstName)}\n\nConfirm your email address to finish setting up your account. This link expires in ${input.expiresInMinutes} minutes.\n\nConfirm email: ${url}`;
    const body = `<p style="margin:0 0 18px;color:#334155;font-size:15px;line-height:24px">${escapeHtml(greeting(input.firstName))} Confirm your email address to finish setting up your account.</p>
${actionContent("Confirm email address", url, `This secure link expires in ${input.expiresInMinutes} minutes.`)}`;
    return {
        subject: `Confirm your ${config.brandName} email address`,
        ...renderLayout(config, "Confirm your email", body, text),
    };
};

export const renderAuthOtpEmail = (
    config: EmailTemplateConfig,
    input: { firstName: string; code: string; expiresInMinutes: number; purpose?: "reset" | "verify" | "change" }
): RenderedEmail => {
    const purpose = input.purpose === "reset" ? "password reset" : input.purpose === "change" ? "password change" : "verification";
    const title = `Your ${purpose} code`;
    const instruction = input.purpose === "reset" ? "Use this code to reset your password:"
        : input.purpose === "change" ? "Use this code to confirm your password change:"
        : input.purpose === "verify" ? "Use this code to verify your email:"
        : "Use this code to verify your email and finish signing in:";
    const text = `${greeting(input.firstName)}\n\n${instruction}\n\n${input.code}\n\nThis code expires in ${input.expiresInMinutes} minutes. If you did not request it, you can ignore this email.`;
    const body = `<p style="margin:0 0 18px;color:#334155;font-size:15px;line-height:24px">${escapeHtml(greeting(input.firstName))} ${instruction}</p>
<p style="margin:24px 0;padding:16px;border:1px solid #dbeafe;border-radius:10px;background:#eff6ff;color:#1d4ed8;font-size:30px;font-weight:700;letter-spacing:.3em;text-align:center">${escapeHtml(input.code)}</p>
<p style="margin:0;color:#64748b;font-size:13px;line-height:20px">This code expires in ${input.expiresInMinutes} minutes. If you did not request it, you can ignore this email.</p>`;
    return {
        subject: `Your ${config.brandName} ${purpose} code`,
        ...renderLayout(config, title, body, text),
    };
};

export const renderWelcomeEmail = (
    config: EmailTemplateConfig,
    input: { firstName: string }
): RenderedEmail => {
    const url = new URL("/", config.clientUrl).toString();
    const text = `${greeting(input.firstName)}\n\nYour email is verified and your account is ready. Sign in at ${url}`;
    const body = `<p style="margin:0 0 18px;color:#334155;font-size:15px;line-height:24px">${escapeHtml(greeting(input.firstName))} Your email is verified and your account is ready to use.</p>
${actionContent("Open your account", url, "Sign in to continue.")}`;
    return {
        subject: `Welcome to ${config.brandName}`,
        ...renderLayout(config, "Welcome aboard", body, text),
    };
};

export const renderPasswordResetEmail = (
    config: EmailTemplateConfig,
    input: { firstName: string; token: string; expiresInMinutes: number }
): RenderedEmail => {
    const url = actionUrl(config.clientUrl, "/reset-password", input.token);
    const text = `${greeting(input.firstName)}\n\nA password reset was requested for your account. This link expires in ${input.expiresInMinutes} minutes. If you did not request it, ignore this email.\n\nReset password: ${url}`;
    const body = `<p style="margin:0 0 18px;color:#334155;font-size:15px;line-height:24px">${escapeHtml(greeting(input.firstName))} A password reset was requested for your account.</p>
${actionContent("Reset password", url, `This secure link expires in ${input.expiresInMinutes} minutes. If you did not request it, ignore this email.`)}`;
    return {
        subject: `Reset your ${config.brandName} password`,
        ...renderLayout(config, "Reset your password", body, text),
    };
};

export const renderPasswordChangedEmail = (
    config: EmailTemplateConfig,
    input: { firstName: string; changedAt: Date }
): RenderedEmail => {
    const when = input.changedAt.toISOString();
    const text = `${greeting(input.firstName)}\n\nYour account password was changed on ${when}. If you did not make this change, reset your password immediately and contact support.`;
    const body = `<p style="margin:0 0 18px;color:#334155;font-size:15px;line-height:24px">${escapeHtml(greeting(input.firstName))} Your account password was changed.</p>
<p style="margin:0;color:#64748b;font-size:13px;line-height:20px">Time (UTC): ${escapeHtml(when)}</p>
<p style="margin:18px 0 0;color:#334155;font-size:15px;line-height:24px">If you did not make this change, reset your password immediately and contact support.</p>`;
    return {
        subject: `Your ${config.brandName} password was changed`,
        ...renderLayout(config, "Password changed", body, text),
    };
};

export const renderNewLoginEmail = (
    config: EmailTemplateConfig,
    input: { firstName: string; loggedInAt: Date; ipAddress?: string; userAgent?: string }
): RenderedEmail => {
    const when = input.loggedInAt.toISOString();
    const details = [
        `Time (UTC): ${when}`,
        ...(input.ipAddress ? [`IP address: ${input.ipAddress}`] : []),
        ...(input.userAgent ? [`Browser/device: ${input.userAgent}`] : []),
    ];
    const detailHtml = details
        .map((detail) => `<li style="margin:0 0 8px">${escapeHtml(detail)}</li>`)
        .join("");
    const text = `${greeting(input.firstName)}\n\nA new sign-in to your account was detected.\n\n${details.join("\n")}\n\nIf this was not you, change your password and review your active sessions.`;
    const body = `<p style="margin:0 0 18px;color:#334155;font-size:15px;line-height:24px">${escapeHtml(greeting(input.firstName))} A new sign-in to your account was detected.</p>
<ul style="padding-left:20px;color:#475569;font-size:13px;line-height:20px">${detailHtml}</ul>
<p style="margin:18px 0 0;color:#334155;font-size:15px;line-height:24px">If this was not you, change your password and review your active sessions.</p>`;
    return {
        subject: `New sign-in to your ${config.brandName} account`,
        ...renderLayout(config, "New sign-in detected", body, text),
    };
};

export const renderSigningInvitationEmail = (
    config: EmailTemplateConfig,
    input: {
        recipientName: string;
        envelopeTitle: string;
        envelopeSubject: string;
        creatorName?: string | null;
        creatorMessage?: string | null;
        signingLink: string;
        expiresAt: string;
    }
): RenderedEmail => {
    const recipient = greeting(input.recipientName);
    const creator = input.creatorName
        ? `${escapeHtml(input.creatorName)} has invited you`
        : "You have been invited";
    const subjectLine = input.envelopeSubject.trim() || `Please review and sign: ${input.envelopeTitle}`;
    const message = input.creatorMessage?.trim();
    const body = `<p style="margin:0 0 18px;color:#334155;font-size:15px;line-height:24px">${escapeHtml(recipient)} ${creator} to review and sign <strong>${escapeHtml(input.envelopeTitle)}</strong>.</p>
${subjectLine ? `<p style="margin:0 0 18px;color:#334155;font-size:15px;line-height:24px">${escapeHtml(subjectLine)}</p>` : ""}
${message ? `<blockquote style="margin:18px 0;padding:12px 16px;border-left:3px solid #2563eb;background:#eff6ff;color:#334155">${escapeHtml(message)}</blockquote>` : ""}
${actionContent("Review and sign", input.signingLink, `This secure invitation expires at ${escapeHtml(input.expiresAt)} (UTC).`)}
<p style="margin:18px 0 0;color:#64748b;font-size:13px;line-height:20px">Do not forward this invitation. It is restricted to the intended recipient and issued agreement.</p>`;
    const text = `${recipient}\n\n${input.creatorName ? `${input.creatorName} has invited you` : "You have been invited"} to review and sign "${input.envelopeTitle}".\n\n${subjectLine}\n${message ? `\n${message}\n` : ""}\nReview and sign: ${input.signingLink}\n\nThis invitation expires at ${input.expiresAt} (UTC).`;
    return {
        subject: subjectLine.slice(0, 200),
        ...renderLayout(config, "Review and sign", body, text),
    };
};

export const renderCompletionEmail = (
    config: EmailTemplateConfig,
    input: {
        recipientName: string;
        envelopeTitle: string;
        revisionNumber: number;
        completedAt: string;
        linkExpiresAt: string;
        completedDocumentLink: string;
    }
): RenderedEmail => {
    const recipient = greeting(input.recipientName);
    const body = `<p style="margin:0 0 18px;color:#334155;font-size:15px;line-height:24px">${escapeHtml(recipient)} Everyone required has completed <strong>${escapeHtml(input.envelopeTitle)}</strong> (revision ${input.revisionNumber}).</p>
<p style="margin:0 0 18px;color:#334155;font-size:15px;line-height:24px">The signed document is ready. This private link is assigned to you and expires at ${escapeHtml(input.linkExpiresAt)} (UTC).</p>
${actionContent("View completed document", input.completedDocumentLink, `Signing completed at ${escapeHtml(input.completedAt)} (UTC).`) }
<p style="margin:18px 0 0;color:#64748b;font-size:13px;line-height:20px">Do not forward this link. It grants access to the completed agreement.</p>`;
    const text = `${recipient}\n\nEveryone required has completed "${input.envelopeTitle}" (revision ${input.revisionNumber}).\n\nView the signed document: ${input.completedDocumentLink}\n\nSigning completed at ${input.completedAt} (UTC). This private link expires at ${input.linkExpiresAt} (UTC). Do not forward it.`;
    return {
        subject: `Completed: ${input.envelopeTitle.replace(/[\r\n]+/g, " ").trim()}`.slice(0, 200),
        ...renderLayout(config, "Agreement completed", body, text),
    };
};

export const renderRecipientActionEmail = (
    config: EmailTemplateConfig,
    input: {
        name: string;
        signerName: string;
        documentTitle: string;
        action: "signed" | "approved";
        creatorNotice: boolean;
        completedAt: string;
    },
): RenderedEmail => {
    const title = input.documentTitle.replace(/[\r\n]+/g, " ").trim();
    const summary = input.creatorNotice
        ? `${input.signerName} ${input.action} “${title}”.`
        : `We recorded that you ${input.action} “${title}”.`;
    const details = `Recorded at ${input.completedAt} (UTC). The completed PDF is shared separately once all required actions and document processing are complete.`;
    return {
        subject: `${input.creatorNotice ? "Recipient activity" : "Your signing receipt"} · ${title}`.slice(0, 200),
        ...renderLayout(config, input.creatorNotice ? "Recipient activity" : "Your signing receipt",
            `<p>${escapeHtml(greeting(input.name))} ${escapeHtml(summary)}</p><p>${escapeHtml(details)}</p>`,
            `${greeting(input.name)}\n\n${summary}\n\n${details}`),
    };
};

export const emailTemplateRenderers = {
    verification: renderVerificationEmail,
    welcome: renderWelcomeEmail,
    passwordReset: renderPasswordResetEmail,
    passwordChanged: renderPasswordChangedEmail,
    newLogin: renderNewLoginEmail,
};
