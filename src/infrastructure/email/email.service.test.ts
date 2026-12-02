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
    brandName: "Zep Docx",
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
});
