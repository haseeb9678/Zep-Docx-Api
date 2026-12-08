import { describe, expect, it } from "vitest";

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
    brandName: "Zep Docx",
    clientUrl: "https://app.example.test",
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

    it("includes plain-text alternatives for all five email types", () => {
        const emails = [
            renderVerificationEmail(config, {
                firstName: "Ada",
                token: "preview",
                expiresInMinutes: 60,
            }),
            renderWelcomeEmail(config, { firstName: "Ada" }),
            renderPasswordResetEmail(config, {
                firstName: "Ada",
                token: "preview",
                expiresInMinutes: 30,
            }),
            renderPasswordChangedEmail(config, {
                firstName: "Ada",
                changedAt: new Date("2026-01-15T12:00:00.000Z"),
            }),
            renderNewLoginEmail(config, {
                firstName: "Ada",
                loggedInAt: new Date("2026-01-15T12:00:00.000Z"),
            }),
        ];

        for (const email of emails) {
            expect(email.html).toContain("<!doctype html>");
            expect(email.text.length).toBeGreaterThan(40);
        }
    });

    it("uses the creator-provided invitation subject and message in the email", () => {
        const invitation = renderSigningInvitationEmail(config, {
            recipientName: "Ada",
            envelopeTitle: "Service agreement",
            envelopeSubject: "Please sign the service agreement",
            creatorName: "Grace Hopper",
            creatorMessage: "Please review the payment terms.",
            signingLink: "https://app.example.test/sign/example-token",
            expiresAt: "2026-12-11T12:00:00.000Z",
        });

        expect(invitation.subject).toBe("Please sign the service agreement");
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
        expect(completion.text).toContain("2026-12-14T12:00:00.000Z");
    });
});
