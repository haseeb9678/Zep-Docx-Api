import { describe, expect, it, vi } from "vitest";
import { createEmailPreviews } from "./email.previews.js";
import { emailTheme } from "./email.theme.js";

import {
    renderCompletionEmail,
    renderSigningInvitationEmail,
    renderWelcomeEmail,
} from "./email.templates.js";

const config = {
    clientUrl: "https://app.example.test",
    signingUrl: "https://sign.example.test",
    supportEmail: "help@example.test",
};

describe("email templates", () => {
    it("escapes user-controlled names in the welcome email", () => {
        const welcome = renderWelcomeEmail(config, {
            firstName: `<img src=x onerror="alert(1)">`,
        });
        expect(welcome.html).not.toContain("<img");
    });

    it.each(Object.entries(createEmailPreviews()))("renders %s as branded email HTML and plain text", (name, email) => {
        expect(email.html).toContain("<!doctype html>");
        expect(email.html).toContain(">Zep docx</p>");
        expect(email.html).toContain(`bgcolor="${emailTheme.color.background}"`);
        expect(email.html).toContain(`bgcolor="${emailTheme.color.canvas}"`);
        expect(email.html).toContain(`max-width:${emailTheme.layout.width}px`);
        expect(email.html).toContain('role="presentation"');
        expect(email.html).toContain("prefers-color-scheme: dark");
        if (name !== "cognito-code") expect(email.html).toContain("mailto:support@example.test");
        expect(email.html).not.toMatch(/<script|var\(--|localhost|<img/);
        expect(email.text).toMatch(/^Zep docx\n\n/);
        if (name !== "cognito-code") expect(email.text).toContain("support@example.test");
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

    it("renders local invitations and completion links only with explicit authorization in production", () => {
        vi.stubEnv("NODE_ENV", "production");
        try {
            const clientUrl = "http://localhost:4200";
            const invitation = {
                recipientName: "Fixture", envelopeTitle: "Agreement", envelopeSubject: "",
                signingLink: `${clientUrl}/sign/opaque-token`,
            };
            const completion = {
                recipientName: "Fixture", envelopeTitle: "Agreement", revisionNumber: 1,
                completedAt: "2026-12-07T12:00:00.000Z", linkExpiresAt: "2026-12-14T12:00:00.000Z",
                completedDocumentLink: `${clientUrl}/completed?token=private`,
            };
            expect(() => renderSigningInvitationEmail({ clientUrl }, invitation)).toThrow("Email action link is invalid");
            expect(() => renderCompletionEmail({ clientUrl }, completion)).toThrow("Email action link is invalid");
            const local = { clientUrl, allowLocalSigningLinks: true };
            expect(renderSigningInvitationEmail(local, invitation).html).toContain(invitation.signingLink);
            expect(renderCompletionEmail(local, completion).html).toContain(completion.completedDocumentLink);
            expect(() => renderSigningInvitationEmail({ ...local, clientUrl: "http://localhost:4201" }, {
                ...invitation, signingLink: "http://localhost:4201/sign/opaque-token",
            })).toThrow("Email action link is invalid");
        } finally {
            vi.unstubAllEnvs();
        }
    });
});
