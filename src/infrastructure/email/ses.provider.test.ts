import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SendEmailCommand } from "@aws-sdk/client-sesv2";

const mocks = vi.hoisted(() => ({
    send: vi.fn(),
    client: vi.fn(),
    oidc: vi.fn(),
}));
vi.mock("@aws-sdk/client-sesv2", async (load) => ({
    ...await load<typeof import("@aws-sdk/client-sesv2")>(),
    SESv2Client: class {
        send = mocks.send;
        constructor(options: unknown) { mocks.client(options); }
    },
}));

import { envSchema } from "../../config/env.js";
import { createConfiguredEmailProvider, createEmailService } from "./email.service.js";
import { SesEmailProvider } from "./ses.provider.js";

const config = {
    CLIENT_URL: "https://app.example.test",
    DATABASE_URL: "postgresql://synthetic:synthetic@localhost:5432/synthetic_test",
            COGNITO_USER_POOL_ID: "us-east-1_TestPool",
            COGNITO_CLIENT_ID: "TestClient",
            COGNITO_CLIENT_SECRET: "fixture-cognito-client-secret",
            COGNITO_RATE_LIMIT_KEY: "fixture-cognito-rate-limit-key-for-tests",
    NODE_ENV: "test",
    EMAIL_PROVIDER: "ses",
    AWS_REGION: "ap-southeast-2",
    EMAIL_FROM: "sender@example.test",
};
const productionConfig = {
    ...config, NODE_ENV: "production", INVITATION_ENCRYPTION_KEY: "a".repeat(64),
    DATABASE_URL: "postgresql://zep_docx_runtime:fixture@zep-doc-prod.cwz6gyku4cwa.us-east-1.rds.amazonaws.com:5432/zep",
};
const options = {
    region: config.AWS_REGION, from: config.EMAIL_FROM, timeoutMs: 10_000,
    fromName: 'Zep "Docs"', replyTo: "reply@example.test", configurationSet: "synthetic-events",
};
const message = {
    to: "recipient@example.test", subject: "Example ✓", html: "<p>Dear Zoë</p>", text: "Dear Zoë",
    idempotencyKey: "internal-synthetic-key",
};

describe("SES email adapter", () => {
    beforeEach(() => {
        vi.resetAllMocks();
        mocks.send.mockResolvedValue({ MessageId: "ses-message-id" });
    });
    afterEach(() => vi.unstubAllEnvs());

    it("reuses its client and sends UTF-8 text, HTML, display name, reply-to and attachments", async () => {
        const provider = new SesEmailProvider(options);
        const document = {
            filename: "example.pdf", contentType: "application/pdf", content: Buffer.from("%PDF fixture"),
        };
        await expect(provider.send({ ...message, attachments: [document] })).resolves.toEqual({ id: "ses-message-id" });
        await provider.send(message);
        expect(mocks.client).toHaveBeenCalledExactlyOnceWith({ region: options.region, maxAttempts: 1, useDualstackEndpoint: false });
        const [command, sendOptions] = mocks.send.mock.calls[0] as [SendEmailCommand, { abortSignal: AbortSignal }];
        expect(command.input).toEqual({
            FromEmailAddress: '"Zep \\"Docs\\"" <sender@example.test>',
            Destination: { ToAddresses: [message.to] },
            ReplyToAddresses: [options.replyTo],
            ConfigurationSetName: options.configurationSet,
            Content: { Simple: {
                Subject: { Data: message.subject, Charset: "UTF-8" },
                Body: {
                    Html: { Data: message.html, Charset: "UTF-8" },
                    Text: { Data: message.text, Charset: "UTF-8" },
                },
                Attachments: [{
                    FileName: document.filename, ContentType: document.contentType, RawContent: document.content,
                    ContentDisposition: "ATTACHMENT", ContentTransferEncoding: "BASE64",
                }],
            } },
        });
        expect(sendOptions.abortSignal.aborted).toBe(false);
    });

    it("MIME-encodes international display names", async () => {
        await new SesEmailProvider({ ...options, fromName: "Zép" }).send(message);
        expect(mocks.send.mock.calls[0][0].input.FromEmailAddress).toBe("=?UTF-8?B?WsOpcA==?= <sender@example.test>");
    });

    it("submits the current inline email design as HTML alongside its plain-text alternative", async () => {
        const service = createEmailService(new SesEmailProvider(options), {
            clientUrl: config.CLIENT_URL,
        }, { warn: vi.fn() });
        await expect(service.sendWelcomeEmail(message.to, "Fixture"))
            .resolves.toMatchObject({ status: "ACCEPTED" });
        const [command] = mocks.send.mock.calls[0] as [SendEmailCommand];
        const body = command.input.Content?.Simple?.Body;
        expect(body?.Html).toMatchObject({ Charset: "UTF-8" });
        expect(body?.Html?.Data).toContain('bgcolor="#F1F5F9"');
        expect(body?.Html?.Data).toContain('bgcolor="#FFFFFF"');
        expect(body?.Html?.Data).toContain('max-width:576px');
        expect(body?.Html?.Data).toContain('font-size:24px');
        expect(body?.Text?.Data).toContain("Fixture");
        expect(body?.Text?.Data).not.toContain("<table");
    });

    it("rejects unsafe addresses, headers and oversized attachments before sending", async () => {
        expect(() => new SesEmailProvider({ ...options, from: "Sender <sender@example.test>" }))
            .toThrow(expect.objectContaining({ disposition: "configuration" }));
        expect(() => new SesEmailProvider({ ...options, fromName: "Sender\r\nBcc: fixture@example.test" })).toThrow();
        expect(() => new SesEmailProvider({ ...options, replyTo: "sender@example.test\n" })).toThrow();
        const provider = new SesEmailProvider(options);
        for (const invalid of [
            { ...message, to: "recipient@example.test\r\nBcc: fixture@example.test" },
            { ...message, to: "invalid" },
            { ...message, subject: "subject\nBcc: fixture@example.test" },
        ]) {
            await expect(provider.send(invalid)).rejects.toMatchObject({ disposition: "permanent" });
        }
        await expect(provider.send({ ...message, attachments: [{
            filename: "large.pdf", contentType: "application/pdf", content: new Uint8Array(30_000_000),
        }] })).rejects.toMatchObject({ category: "message_too_large" });
        expect(mocks.send).not.toHaveBeenCalled();
    });

    it.each([
        [{ name: "MessageRejected", message: "Email address is not verified: private@example.test" }, "permanent", false],
        [{ name: "AccessDeniedException", $metadata: { httpStatusCode: 403 } }, "configuration", false],
        [{ name: "CredentialsProviderError" }, "configuration", false],
        [{ name: "TooManyRequestsException", $metadata: { httpStatusCode: 429 } }, "throttled", true],
        [{ name: "ThrottlingException", message: "Daily message quota exceeded" }, "quota", true],
        [{ code: "EAI_AGAIN" }, "transient", true],
        [{ code: "ECONNREFUSED" }, "transient", true],
        [{ name: "ServiceUnavailableException", $metadata: { httpStatusCode: 503 } }, "ambiguous", false],
        [{ name: "AbortError" }, "ambiguous", false],
        [{ code: "ECONNRESET" }, "ambiguous", false],
    ])("classifies %j with safe logging", async (failure, disposition, retryable) => {
        mocks.send.mockRejectedValue(failure);
        const warn = vi.fn();
        const service = createEmailService(new SesEmailProvider(options), undefined, { warn });
        const result = await service.sendWelcomeEmail(message.to, "Fixture");
        expect(result).toMatchObject({ status: "FAILED", provider: "ses", disposition });
        expect(result.retryable !== false).toBe(retryable);
        expect(mocks.send).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(warn.mock.calls)).not.toMatch(/private@example.test|synthetic-token|recipient@example.test/);
    });

    it("reports acceptance only with an SES message ID", async () => {
        const service = createEmailService(new SesEmailProvider(options), undefined, { warn: vi.fn() });
        await expect(service.sendWelcomeEmail(message.to, "Fixture"))
            .resolves.toEqual({ status: "ACCEPTED", provider: "ses", providerId: "ses-message-id" });
        mocks.send.mockResolvedValueOnce({});
        await expect(service.sendWelcomeEmail(message.to, "Fixture"))
            .resolves.toMatchObject({ status: "FAILED", disposition: "ambiguous", retryable: false });
    });

    it("logs approved SES diagnostics without forwarding the AWS message or credential values", async () => {
        vi.stubEnv("AWS_PROFILE", "synthetic-profile");
        const awsRequestId = "3e47bcbb-9604-4a6c-b7ca-6673e77a84b0";
        mocks.send.mockRejectedValue({
            name: "AccessDeniedException",
            $metadata: { httpStatusCode: 403, requestId: awsRequestId },
            message: "Authorization: private-header; passwordResetToken=secret-token; <p>sensitive body</p>",
        });
        const warn = vi.fn();
        await createEmailService(new SesEmailProvider(options), undefined, { warn })
            .sendWelcomeEmail(message.to, "Fixture");
        expect(warn).toHaveBeenCalledExactlyOnceWith({
            provider: "ses",
            category: "aws_access_denied",
            awsExceptionName: "AccessDeniedException",
            awsRequestId,
            statusCode: 403,
            awsRegion: "ap-southeast-2",
            credentialMethod: "aws_profile",
            retryable: false,
            errorMessage: "AWS denied the operation. Check the sending identity policy and the runtime role permissions.",
        }, "Email provider rejected or failed to accept a message");
        expect(JSON.stringify(warn.mock.calls)).not.toMatch(/sensitive|private-header|secret-token|synthetic-profile/);
    });

    it.each([
        [{ name: "CredentialsProviderError" }, "credentials", false],
        [{ name: "NotFoundException", $metadata: { httpStatusCode: 404 } }, "invalid_configuration", false],
        [{ name: "MessageRejected", message: `Email address is not verified. The following identities failed the check in region AP-SOUTHEAST-2: ${message.to}` }, "unverified_recipient", false],
        [{ name: "MessageRejected", message: `Email address is not verified: ${options.from}` }, "unverified_sender", false],
        [{ name: "TooManyRequestsException" }, "throttled", true],
        [{ name: "Error", cause: { code: "EAI_AGAIN" } }, "preconnect_failure", true],
        [{ name: "ServiceUnavailableException", $metadata: { httpStatusCode: 503 } }, "acceptance_unknown", false],
    ])("logs classification %j as %s", async (failure, category, retryable) => {
        mocks.send.mockRejectedValue(failure);
        const warn = vi.fn();
        await createEmailService(new SesEmailProvider(options), undefined, { warn }).sendWelcomeEmail(message.to, "Fixture");
        expect(warn.mock.calls[0][0]).toMatchObject({ category, retryable, awsRegion: options.region });
        expect(JSON.stringify(warn.mock.calls)).not.toContain(message.to);
    });

    it("omits unrecognized exception names and invalid request IDs", async () => {
        mocks.send.mockRejectedValue({
            name: "sensitive-value-exception",
            $metadata: { httpStatusCode: 500, requestId: "sensitive-value-request" },
        });
        const warn = vi.fn();
        await createEmailService(new SesEmailProvider(options), undefined, { warn }).sendWelcomeEmail(message.to, "Fixture");
        expect(warn.mock.calls[0][0]).toMatchObject({ awsExceptionName: "UnknownError", statusCode: 500 });
        expect(warn.mock.calls[0][0]).not.toHaveProperty("awsRequestId");
        expect(JSON.stringify(warn.mock.calls)).not.toContain("sensitive-value");
    });

    it("selects SES and keeps console and disabled modes available", () => {
        expect(createConfiguredEmailProvider(envSchema.parse(config))?.name).toBe("ses");
        expect(createConfiguredEmailProvider(envSchema.parse({ ...config, EMAIL_PROVIDER: "console" }))?.name).toBe("development-outbox");
        expect(createConfiguredEmailProvider(envSchema.parse({ ...config, EMAIL_PROVIDER: "none" }))).toBeNull();
    });

    it("requires a bare verified sender and region when SES is selected", () => {
        expect(envSchema.safeParse({ ...config, AWS_REGION: undefined, EMAIL_FROM: undefined }).error?.issues)
            .toEqual(expect.arrayContaining([expect.objectContaining({ path: ["AWS_REGION"] }), expect.objectContaining({ path: ["EMAIL_FROM"] })]));
        expect(envSchema.safeParse({ ...config, EMAIL_FROM: "Sender <sender@example.test>" }).success).toBe(false);
    });

    it("retains default profile resolution for local development", () => {
        vi.stubEnv("AWS_PROFILE", "local-fixture");
        vi.stubEnv("AWS_ACCESS_KEY_ID", "synthetic-id");
        vi.stubEnv("AWS_SECRET_ACCESS_KEY", "synthetic-secret");
        createConfiguredEmailProvider(envSchema.parse(config));
        expect(mocks.client).toHaveBeenCalledExactlyOnceWith({ region: config.AWS_REGION, maxAttempts: 1, useDualstackEndpoint: false });
    });

    it("sends a stored signing template and keeps HTML escaping out of the plain-text data", async () => {
        const service = createEmailService(new SesEmailProvider(options), { clientUrl: "https://app.example.test" });
        const input = {
            recipientName: "Ada", envelopeTitle: "A & B", envelopeSubject: "Please review",
            creatorMessage: "<script>test</script>", signingLink: "https://app.example.test/sign/synthetic",
        };
        await expect(service.sendSigningInvitationEmail(message.to, { ...input, envelopeTitle: "" }, "fixture"))
            .resolves.toMatchObject({ status: "FAILED", failureCategory: "invalid_template_data", retryable: false });
        expect(mocks.send).not.toHaveBeenCalled();
        await expect(service.sendSigningInvitationEmail(message.to, input, "fixture")).resolves.toMatchObject({ status: "ACCEPTED" });
        const content = mocks.send.mock.calls[0][0].input.Content;
        expect(content).not.toHaveProperty("Simple");
        expect(content.Template.TemplateName).toBe("zep-docx-signing-invitation");
        const data = JSON.parse(content.Template.TemplateData);
        expect(data.html.documentName).toBe("A &amp; B");
        expect(data.html.customMessage).toBe("&lt;script&gt;test&lt;/script&gt;");
        expect(data.text.customMessage).toBe("<script>test</script>");
    });

    it.each(["", "  \t "])("normalizes blank optional SES settings", async (blank) => {
        const parsed = envSchema.parse({ ...config, SES_CONFIGURATION_SET: blank });
        expect(parsed.SES_CONFIGURATION_SET).toBeUndefined();
        await createConfiguredEmailProvider(parsed)!.send(message);
        expect(mocks.send.mock.calls[0][0].input).not.toHaveProperty("ConfigurationSetName");
    });
});
