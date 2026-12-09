import { describe, expect, it } from "vitest";
import { createEmailPreviews } from "./email.previews.js";
import { emailTheme } from "./email.theme.js";

import {
    renderNewLoginEmail,
    renderAuthOtpEmail,
    renderCompletionEmail,
    renderPasswordChangedEmail,
    renderPasswordResetEmail,
    renderSigningInvitationEmail,
    renderVerificationEmail,
    renderWelcomeEmail,
} from "./email.templates.js";

const config = {
    clientUrl: "https://app.example.test",
    signingUrl: "https://sign.example.test",
    supportEmail: "help@example.test",
};

describe("authentication email templates", () => {
    it("renders verification and reset links with encoded opaque tokens", () => {
        const verification = renderVerificationEmail(config, {
            firstName: "Ada",
            token: "abc/def?ghi",
            expiresInMinutes: 60,
        });
        const reset = renderPasswordResetEmail(config, {
            firstName: "Ada",
            token: "reset/token",
            expiresInMinutes: 30,
        });

        expect(verification.html).toContain(
            "https://app.example.test/verify-email?token=abc%2Fdef%3Fghi"
        );
        expect(reset.html).toContain(
            "https://app.example.test/reset-password?token=reset%2Ftoken"
        );
        expect(verification.text).toContain("expires in 60 minutes");
        expect(reset.text).toContain("expires in 30 minutes");
    });

    it("renders a short-lived sign-in code in both HTML and plain text", () => {
        const email = renderAuthOtpEmail(config, {
            firstName: "Ada",
            code: "042681",
            expiresInMinutes: 10,
        });

        expect(email.subject).toContain("verification code");
        expect(email.subject).not.toContain("042681");
        expect(email.html.slice(0, email.html.indexOf("</span>"))).not.toContain("042681");
        expect(email.html).toContain("042681");
        expect(email.text).toContain("042681");
        expect(email.text).toContain("expires in 10 minutes");
    });

    it("escapes user-controlled names and login details in HTML", () => {
        const welcome = renderWelcomeEmail(config, {
            firstName: `<img src=x onerror="alert(1)">`,
        });
        const login = renderNewLoginEmail(config, {
            firstName: "<script>alert(1)</script>",
            loggedInAt: new Date("2026-01-15T12:00:00.000Z"),
            userAgent: `<svg onload="alert(1)">`,
        });
        const changed = renderPasswordChangedEmail(config, {
            firstName: "<b>user</b>",
            changedAt: new Date("2026-01-15T12:00:00.000Z"),
        });

        expect(welcome.html).not.toContain("<img");
        expect(login.html).not.toContain("<script>");
        expect(login.html).not.toContain("<svg");
        expect(changed.html).not.toContain("<b>user</b>");
    });

    it.each(Object.entries(createEmailPreviews()))("renders %s as branded email HTML and plain text", (_name, email) => {
        expect(email.html).toContain("<!doctype html>");
        expect(email.html).toContain(">Zep docx</p>");
        expect(email.html).toContain(`bgcolor="${emailTheme.color.background}"`);
        expect(email.html).toContain(`bgcolor="${emailTheme.color.canvas}"`);
        expect(email.html).toContain(`max-width:${emailTheme.layout.width}px`);
        expect(email.html).toContain('role="presentation"');
        expect(email.html).toContain("prefers-color-scheme: dark");
        expect(email.html).toContain("mailto:support@example.test");
        expect(email.html).not.toMatch(/<script|var\(--|localhost|<img/);
        expect(email.text).toMatch(/^Zep docx\n\n/);
        expect(email.text).toContain("support@example.test");
        expect(email.text).not.toMatch(/<table|<p |&quot;/);
        expect(email.text.length).toBeGreaterThan(40);
    });

    it("preserves the creator's custom subject and message inside the invitation", () => {
        const invitation = renderSigningInvitationEmail(config, {
            recipientName: "Ada",
            envelopeTitle: "Service agreement",
            envelopeSubject: "Please sign the service agreement",
            creatorName: "Grace Hopper",
            creatorMessage: "Please review the payment terms.",
            signingLink: "https://app.example.test/sign/example-token",
            expiresAt: "2026-12-11T12:00:00.000Z",
        });

        expect(invitation.subject).toBe("Grace Hopper has requested your signature");
        expect(invitation.text).toContain("Please sign the service agreement");
        expect(invitation.text).toContain("Please review the payment terms.");
    });

    it("renders a private completion link with an explicit expiry and escapes agreement text", () => {
        const completion = renderCompletionEmail(config, {
            recipientName: "Ada",
            envelopeTitle: `<script>alert("x")</script>\r\nBcc: other@example.test`,
            revisionNumber: 4,
            completedAt: "2026-12-07T12:00:00.000Z",
            linkExpiresAt: "2026-12-14T12:00:00.000Z",
            completedDocumentLink: "https://app.example.test/completed?token=private",
        });

        expect(completion.subject).not.toContain("\r");
        expect(completion.subject).not.toContain("\n");
        expect(completion.html).not.toContain("<script>alert");
        expect(completion.html).toContain("https://app.example.test/completed?token=private");
        expect(completion.text).toContain("14 Dec 2026, 12:00:00 UTC");
        expect(completion.text).toContain("Download signed document");
    });

    it.each([
        ["verify", "Verify your email address | Zep docx", "Verify your email address."],
        ["reset", "Your password reset code | Zep docx", "Let's reset your password."],
        ["change", "Your password change code | Zep docx", "Confirm your password change."],
    ] as const)("renders the %s code and uses the supplied expiry", (purpose, subject, heading) => {
        const email = renderAuthOtpEmail(config, { firstName: "Zoë", code: "093427", expiresInMinutes: 17, purpose });
        expect(email.subject).toBe(subject);
        expect(email.html).toContain("093427");
        expect(email.html.slice(0, email.html.indexOf("</span>"))).not.toContain("093427");
        expect(email.text).toContain(heading);
        expect(email.text).toContain("expires in 17 minutes");
        expect(email.text).toContain("093427");
    });

    it("handles long multilingual signing details and omits missing sender message and deadline", () => {
        const title = "契約書".repeat(68) + " – Société & Associés";
        const email = renderSigningInvitationEmail({ ...config, supportEmail: "invalid@example.test\r\nBcc: injection" }, {
            recipientName: "Éléonore " + "الاسم".repeat(35),
            envelopeTitle: title,
            envelopeSubject: "",
            signingLink: "https://sign.example.test/sign/opaque-token",
        });
        expect(email.html).toContain(title.replace("&", "&amp;"));
        expect(email.html).toContain("overflow-wrap:anywhere");
        expect(email.text).toContain(title);
        expect(email.html).toContain("Review and sign document");
        expect(email.text).not.toMatch(/Link expires|Message from the sender|undefined|Bcc/);
        expect(email.html).not.toContain("mailto:");
    });

    it.each([
        "javascript:alert(1)",
        "https://evil.example.test/sign/opaque-token",
        "https://name:password@sign.example.test/sign/opaque-token",
        "https://sign.example.test/unrelated?token=opaque-token",
    ])("rejects an unsafe signing action URL", (signingLink) => {
        expect(() => renderSigningInvitationEmail(config, {
            recipientName: "Fixture", envelopeTitle: "Agreement", envelopeSubject: "", signingLink,
        })).toThrow("Email action link is invalid");
    });
});
