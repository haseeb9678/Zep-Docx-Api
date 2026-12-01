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

export const emailTemplateRenderers = {
    verification: renderVerificationEmail,
    welcome: renderWelcomeEmail,
    passwordReset: renderPasswordResetEmail,
    passwordChanged: renderPasswordChangedEmail,
    newLogin: renderNewLoginEmail,
};
