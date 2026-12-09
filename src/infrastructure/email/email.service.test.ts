import { beforeEach, describe, expect, it, vi } from "vitest";

import { createEmailService } from "./email.service.js";
import type { EmailProvider, EmailProviderReceipt } from "./email.types.js";

const mockResend = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock("resend", () => ({
    Resend: class {
        emails = { send: mockResend.send };
    },
}));

import { ResendEmailProvider } from "./resend.provider.js";

const config = {
    clientUrl: "https://app.example.test",
    supportEmail: "help@example.test",
};

describe("email service", () => {
    beforeEach(() => {
        mockResend.send.mockReset();
    });

    it("reports provider acceptance and generates a stable idempotency key for token emails", async () => {
        const send = vi.fn<EmailProvider["send"]>()
            .mockResolvedValue({ id: "email_123" } satisfies EmailProviderReceipt);
        const service = createEmailService({ name: "test", send }, config, {
            warn: vi.fn(),
        });

        const first = await service.sendVerificationEmail(
            "ada@example.test",
            "Ada",
            "opaque-token",
            60
        );
        const second = await service.sendVerificationEmail(
            "ada@example.test",
            "Ada",
            "opaque-token",
            60
        );

        expect(first).toEqual({
            status: "ACCEPTED",
            provider: "test",
            providerId: "email_123",
        });
        expect(send.mock.calls[0][0].idempotencyKey)
            .toBe(send.mock.calls[1][0].idempotencyKey);
        expect(send.mock.calls[0][0].html).toContain("opaque-token");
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
            completedDocumentLink: "https://app.example.test/completed?token=opaque",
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
        await expect(service.sendNewLoginEmail("ada@example.test", {
            firstName: "Ada",
            loggedInAt: new Date(),
        })).resolves.toMatchObject({ status: "NOT_SENT", provider: "none" });
    });

    it("passes Resend idempotency and timeout options and surfaces its safe error category", async () => {
        mockResend.send.mockResolvedValue({
            data: { id: "resend_123" },
            error: null,
        });
        const provider = new ResendEmailProvider(
            "re_test_key",
            "Zep Docx <noreply@example.test>",
            undefined,
            1500
        );
        const message = {
            to: "ada@example.test",
            subject: "Welcome",
            html: "<p>Hello</p>",
            text: "Hello",
            idempotencyKey: "stable-key",
        };

        await expect(provider.send(message)).resolves.toEqual({ id: "resend_123" });
        expect(mockResend.send).toHaveBeenCalledWith(
            expect.objectContaining({ to: "ada@example.test" }),
            expect.objectContaining({
                idempotencyKey: "stable-key",
                signal: expect.any(AbortSignal),
            })
        );

        mockResend.send.mockResolvedValue({
            data: null,
            error: { name: "invalid_api_key", statusCode: 401 },
        });
        await expect(provider.send(message)).rejects.toMatchObject({
            name: "EmailProviderError",
            category: "invalid_api_key",
            statusCode: 401,
        });
    });

    it.each([
        [
            "You can only send testing emails to your own email address (owner@example.test).",
            "testing_recipient_not_allowed",
        ],
        [
            "The example.test domain is not verified. Please add and verify your domain.",
            "sender_domain_not_verified",
        ],
    ])("logs a safe category for Resend 403 validation failures", async (providerMessage, category) => {
        mockResend.send.mockResolvedValue({
            data: null,
            error: { name: "validation_error", message: providerMessage, statusCode: 403 },
        });
        const provider = new ResendEmailProvider(
            "re_test_key",
            "Zep Docx <noreply@example.test>"
        );
        const warn = vi.fn();
        const service = createEmailService(provider, config, { warn });

        await expect(service.sendWelcomeEmail("ada@example.test", "Ada"))
            .resolves.toMatchObject({ status: "FAILED", provider: "resend" });
        expect(warn).toHaveBeenCalledWith(
            { provider: "resend", category, statusCode: 403 },
            "Email provider rejected or failed to accept a message"
        );
        expect(JSON.stringify(warn.mock.calls)).not.toContain("example.test");
    });
});
