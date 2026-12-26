import { describe, expect, it, vi } from "vitest";

import { createEmailService } from "./email.service.js";
import type { EmailProvider, EmailProviderReceipt } from "./email.types.js";

const config = {
    clientUrl: "https://app.example.test",
    signingUrl: "https://sign.example.test",
    supportEmail: "help@example.test",
};

describe("email service", () => {
    it("uses a link-free SES simulator message", async () => {
        const send = vi.fn<EmailProvider["send"]>().mockResolvedValue({ id: "ses-fixture" });
        const service = createEmailService({ name: "ses", send }, config);
        await expect(service.verifySesDelivery()).resolves.toMatchObject({ status: "ACCEPTED" });
        expect(send).toHaveBeenCalledWith(expect.objectContaining({
            to: "success@simulator.amazonses.com",
            html: "<p>Synthetic delivery check.</p>",
        }));
    });

    it("reports provider acceptance and generates a stable idempotency key for token emails", async () => {
        const send = vi.fn<EmailProvider["send"]>()
            .mockResolvedValue({ id: "email_123" } satisfies EmailProviderReceipt);
        const service = createEmailService({ name: "test", send }, config, {
            warn: vi.fn(),
        });

        const first = await service.sendSigningInvitationEmail("ada@example.test", {
            recipientName: "Ada", envelopeTitle: "Agreement", envelopeSubject: "Please sign",
            signingLink: "https://sign.example.test/sign/opaque-token",
        }, "opaque-token");
        const second = await service.sendSigningInvitationEmail("ada@example.test", {
            recipientName: "Ada", envelopeTitle: "Agreement", envelopeSubject: "Please sign",
            signingLink: "https://sign.example.test/sign/opaque-token",
        }, "opaque-token");

        expect(first).toEqual({
            status: "ACCEPTED",
            provider: "test",
            providerId: "email_123",
        });
        expect(send.mock.calls[0][0].idempotencyKey)
            .toBe(send.mock.calls[1][0].idempotencyKey);
        expect(send.mock.calls[0][0].html).toContain("opaque-token");
        expect(send.mock.calls[0][0].storedTemplate?.name).toBe("zep-docx-signing-invitation");
    });

    it("submits authorized localhost invitations as rendered HTML and text", async () => {
        const send = vi.fn<EmailProvider["send"]>().mockResolvedValue({ id: "ses-fixture" });
        const clientUrl = "http://localhost:4200";
        const service = createEmailService({ name: "ses", send }, { clientUrl, preferRenderedEmail: true });
        const signingLink = `${clientUrl}/sign/fixture-token`;
        await expect(service.sendSigningInvitationEmail("ada@example.test", {
            recipientName: "Ada", envelopeTitle: "Agreement", envelopeSubject: "Please sign", signingLink,
        }, "fixture")).resolves.toMatchObject({ status: "ACCEPTED" });
        const message = send.mock.calls[0][0];
        expect(message.html).toContain(signingLink);
        expect(message.text).toContain(signingLink);
        expect(message.storedTemplate).toBeUndefined();
    });

    it("uses a stable completion-email idempotency key for retryable recipient delivery", async () => {
        const send = vi.fn<EmailProvider["send"]>().mockResolvedValue({});
        const service = createEmailService({ name: "test", send }, config, {
            warn: vi.fn(),
        });
        const input = {
            recipientName: "Ada",
            envelopeTitle: "Service agreement",
            revisionNumber: 2,
            completedAt: "2026-12-07T12:00:00.000Z",
            linkExpiresAt: "2026-12-14T12:00:00.000Z",
            completedDocumentLink: "https://sign.example.test/completed?token=opaque",
        };

        await service.sendCompletionEmail("ada@example.test", input, "revision:recipient");
        await service.sendCompletionEmail("ada@example.test", input, "revision:recipient");

        expect(send.mock.calls[0][0].idempotencyKey)
            .toBe(send.mock.calls[1][0].idempotencyKey);
        expect(send.mock.calls[0][0].text).toContain("opaque");
    });

    it("fails an invalid rendered action without submitting email or logging its URL", async () => {
        const send = vi.fn<EmailProvider["send"]>();
        const warn = vi.fn();
        const service = createEmailService({ name: "ses", send }, config, { warn });
        const result = await service.sendSigningInvitationEmail("ada@example.test", {
            recipientName: "Ada", envelopeTitle: "Agreement", envelopeSubject: "",
            signingLink: "https://untrusted.example.test/sign/private-token",
        }, "fixture-invitation");

        expect(result).toMatchObject({ status: "FAILED", retryable: false, failureCategory: "invalid_email_link" });
        expect(send).not.toHaveBeenCalled();
        expect(JSON.stringify(warn.mock.calls)).not.toContain("private-token");
    });

    it("returns an explicit failure without logging provider error contents", async () => {
        const send = vi.fn<EmailProvider["send"]>()
            .mockRejectedValue(new Error("secret-bearing provider response"));
        const warn = vi.fn();
        const service = createEmailService({ name: "test", send }, config, { warn });

        const result = await service.sendWelcomeEmail("ada@example.test", "Ada");

        expect(result).toEqual({ status: "FAILED", provider: "test" });
        expect(warn).toHaveBeenCalledWith(
            { provider: "test", category: "provider_error" },
            "Email provider rejected or failed to accept a message"
        );
        expect(JSON.stringify(warn.mock.calls)).not.toContain("secret-bearing");
    });

    it("keeps unavailable delivery explicit and rejects operations requiring email", async () => {
        const service = createEmailService(null, config, { warn: vi.fn() });

        expect(() => service.ensureAvailable()).toThrow("Email delivery is not configured");
        await expect(service.sendWelcomeEmail("ada@example.test", "Ada")).resolves.toMatchObject({ status: "NOT_SENT", provider: "none" });
    });
});
