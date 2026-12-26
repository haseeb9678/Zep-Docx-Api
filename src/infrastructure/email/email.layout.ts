import { hasHeaderControls, isEmailMailbox } from "./email.address.js";
import { emailTheme } from "./email.theme.js";
import type { EmailTemplateConfig, RenderedEmail } from "./email.types.js";
import { allowsFrontendProtocol } from "../../config/frontend-url.js";

export const emailBrand = "Zep docx";
const { color, fontFamily, type, space, layout, dark } = emailTheme;

export const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
})[character]!);

const wrapping = "overflow-wrap:anywhere;word-break:break-word";
const row = (html: string, top: number = space.block): string =>
    `<tr><td align="left" style="padding-top:${top}px;${wrapping}">${html}</td></tr>`;

export interface EmailBlock { html: string; text: string }
type Detail = { label: string; value: string };

export class InvalidEmailLinkError extends Error {
    constructor() { super("Email action link is invalid for this workflow"); }
}

function webUrl(value: string): URL {
    const url = !hasHeaderControls(value) && URL.parse(value);
    if (!url || !allowsFrontendProtocol(url, process.env.NODE_ENV) || url.username || url.password || url.hostname.includes("*")) {
        throw new InvalidEmailLinkError();
    }
    return url;
}

export const accountEmailUrl = (config: EmailTemplateConfig, path: "/" | "/verify-email" | "/reset-password", token?: string): string => {
    const url = new URL(path, webUrl(config.clientUrl));
    if (token !== undefined) url.searchParams.set("token", token);
    return url.href;
};

export const documentEmailUrl = (config: EmailTemplateConfig, value: string, purpose: "sign" | "completed"): string => {
    const url = webUrl(value);
    const signingOrigin = webUrl(config.signingUrl ?? config.clientUrl).origin;
    const validPath = purpose === "sign" ? /^\/sign\/[^/]+$/.test(url.pathname) : url.pathname === "/completed";
    if (url.origin !== signingOrigin || !validPath) throw new InvalidEmailLinkError();
    return url.href;
};

export function paragraph(value: string, secondary = false): EmailBlock {
    return {
        html: row(`<p class="email-copy" style="margin:0;color:${color.body};font-size:${secondary ? type.secondary : type.body}px;line-height:1.6;font-weight:400">${escapeHtml(value).replace(/\r\n|\r|\n/g, "<br>")}</p>`),
        text: value,
    };
}

export function verificationCode(code: string, expiry: string): EmailBlock {
    return {
        html: row(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="table-layout:fixed"><tr><td class="email-surface" align="left" bgcolor="${color.surface}" style="background-color:${color.surface};border-radius:8px;padding:16px">
<p class="email-heading email-code" style="margin:0;color:${color.heading};font-size:${type.code}px;font-weight:700;line-height:1.2;letter-spacing:.13em;${wrapping}">${escapeHtml(code)}</p>
</td></tr></table><p class="email-muted" style="margin:12px 0 0;color:${color.muted};font-size:${type.metadata}px;line-height:1.5">${escapeHtml(expiry)}</p>`),
        text: `${code}\n\n${expiry}`,
    };
}

const textLink = (label: string, url: string, fontSize: number = type.action): string =>
    `<a class="email-link" href="${escapeHtml(url)}" style="color:${color.primaryDark};font-size:${fontSize}px;text-decoration:underline;${wrapping}">${escapeHtml(label)}</a>`;

export function primaryAction(label: string, url: string): EmailBlock {
    const href = escapeHtml(url);
    return {
        html: row(`<table role="presentation" align="left" cellspacing="0" cellpadding="0" border="0"><tr>
<td bgcolor="${color.primary}" height="${layout.buttonHeight}" align="center" valign="middle" style="background-color:${color.primary};border-radius:${layout.pillRadius}px;mso-padding-alt:0 ${layout.buttonPaddingX}px">
<a href="${href}" style="display:inline-block;padding:0 ${layout.buttonPaddingX}px;line-height:${layout.buttonHeight}px;font-size:${type.action}px;font-weight:600;color:${color.canvas};text-decoration:none;border-radius:${layout.pillRadius}px;mso-padding-alt:0">${escapeHtml(label)}</a>
</td></tr></table>${rowLink("Open the link instead", url)}`),
        text: `${label}: ${url}`,
    };
}

function rowLink(label: string, url: string): string {
    return `<p style="margin:14px 0 0;line-height:1.5">${textLink(label, url)}</p>`;
}

const detailLines = (details: Detail[]): string => details.map(({ label, value }) => `${label}: ${value}`).join("\n");

function detailMarkup(details: Detail[]): string {
    return details.map(({ label, value }) =>
        `<p class="email-muted" style="margin:6px 0 0;color:${color.muted};font-size:${type.metadata}px;line-height:1.55;${wrapping}">${escapeHtml(label)}: ${escapeHtml(value)}</p>`).join("");
}

export const metadata = (details: Detail[]): EmailBlock => ({
    html: row(detailMarkup(details)),
    text: detailLines(details),
});

export const documentInfo = (title: string, details: Detail[]): EmailBlock => ({
    html: row(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="table-layout:fixed"><tr><td class="email-surface" align="left" bgcolor="${color.surface}" style="background-color:${color.surface};border-radius:8px;padding:16px;${wrapping}">
<h2 class="email-heading" style="margin:0;color:${color.heading};font-size:${type.subheading}px;font-weight:600;line-height:1.3;${wrapping}">${escapeHtml(title)}</h2>
${detailMarkup(details)}
</td></tr></table>`),
    text: [title, detailLines(details)].filter(Boolean).join("\n"),
});

export const senderMessage = (message: string): EmailBlock => ({
    html: row(`<p class="email-muted" style="margin:0 0 5px;color:${color.muted};font-size:${type.metadata}px;line-height:1.5">Message from the sender</p>
<blockquote class="email-copy" style="margin:0;color:${color.body};font-size:${type.secondary}px;line-height:1.6;${wrapping}">${escapeHtml(message).replace(/\r\n|\r|\n/g, "<br>")}</blockquote>`),
    text: `Message from the sender\n${message}`,
});

export const successIndicator = (): EmailBlock => ({
    html: row(`<table role="presentation" align="center" cellspacing="0" cellpadding="0" border="0"><tr><td aria-hidden="true" class="email-success" bgcolor="${color.successBackground}" align="center" valign="middle" width="44" height="44" style="background-color:${color.successBackground};color:${color.success};border-radius:50%;font-size:20px;font-weight:700;line-height:1">✓</td></tr></table>`),
    text: "",
});

export function securityNotice(value: string, title?: string, warning = false): EmailBlock {
    const className = warning ? "email-warning" : "email-muted";
    const foreground = warning ? color.warning : color.muted;
    const heading = title ? `<strong style="display:block;margin-bottom:4px">${escapeHtml(title)}</strong>` : "";
    return {
        html: row(`<p class="${className}" style="margin:0;color:${foreground};font-size:${type.metadata}px;line-height:1.55">${heading}${escapeHtml(value)}</p>`),
        text: title ? `${title}\n${value}` : value,
    };
}

export function renderEmail(config: EmailTemplateConfig, spec: {
    subject: string;
    heading: string;
    preview: string;
    blocks: EmailBlock[];
    footer?: EmailBlock;
}): RenderedEmail {
    const support = config.supportEmail && isEmailMailbox(config.supportEmail) ? config.supportEmail : undefined;
    const footer = support ? `Need help? ${textLink("Contact support", `mailto:${support}`, type.footer)}` : emailBrand;
    return {
        subject: Array.from(spec.subject.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").trim()).slice(0, 200).join(""),
        html: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<style>
@media screen and (max-width: 600px) {
  .email-padding { padding: ${space.mobileY}px ${space.mobileX}px !important; }
  .email-title { font-size: ${layout.mobileHeading}px !important; }
  .email-code { font-size: 36px !important; }
}
@media (prefers-color-scheme: dark) {
  .email-bg { background-color: ${dark.background} !important; }
  .email-canvas { background-color: ${dark.canvas} !important; }
  .email-heading { color: ${dark.heading} !important; }
  .email-copy { color: ${dark.body} !important; }
  .email-muted { color: ${dark.muted} !important; }
  .email-link { color: ${dark.link} !important; }
  .email-surface { background-color: ${dark.surface} !important; }
  .email-divider { border-color: ${dark.border} !important; }
  .email-success { color: ${dark.success} !important; background-color: ${dark.successBackground} !important; }
  .email-warning { color: ${dark.warning} !important; }
}
</style>
</head>
<body class="email-bg" style="margin:0;padding:0;background-color:${color.background};font-family:${fontFamily};color:${color.body}">
<span aria-hidden="true" style="display:none!important;mso-hide:all;max-height:0;max-width:0;opacity:0;overflow:hidden;font-size:1px;line-height:1px">${escapeHtml(spec.preview)}${"&nbsp;&zwnj;".repeat(32)}</span>
<table role="presentation" class="email-bg" bgcolor="${color.background}" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background-color:${color.background}">
<tr><td align="center" style="padding:${space.outerVertical}px ${space.outer}px">
<!--[if mso]><table role="presentation" width="${layout.width}" cellspacing="0" cellpadding="0" border="0" align="center"><tr><td><![endif]-->
<table role="presentation" class="email-canvas" bgcolor="${color.canvas}" align="center" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:${layout.width}px;table-layout:fixed;background-color:${color.canvas};border:1px solid ${color.border};border-radius:8px">
<tr><td align="left" class="email-padding" style="padding:${space.desktopY}px ${space.desktopX}px;font-family:${fontFamily};${wrapping}">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="table-layout:fixed">
<tr><td align="left"><p class="email-heading" style="margin:0;color:${color.heading};font-weight:700;font-size:${type.brand}px;letter-spacing:-.035em;line-height:1.2">${emailBrand}</p></td></tr>
${row(`<h1 class="email-heading email-title" style="margin:0;color:${color.heading};font-size:${type.heading}px;font-weight:700;line-height:1.2;letter-spacing:-.035em;${wrapping}">${escapeHtml(spec.heading)}</h1>`, 24)}
${spec.blocks.map((block) => block.html).join("\n")}
<tr><td align="left" style="padding-top:24px"><p class="email-muted email-divider" style="margin:0;padding-top:16px;border-top:1px solid ${color.border};color:${color.muted};font-size:${type.footer}px;line-height:1.5">${spec.footer?.html ?? footer}</p></td></tr>
</table>
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>\n`,
        text: [emailBrand, spec.heading, ...spec.blocks.map((block) => block.text),
            ...(spec.footer ? [spec.footer.text] : support ? [`Need help? Contact ${support}.`] : [])].filter(Boolean).join("\n\n"),
    };
}
