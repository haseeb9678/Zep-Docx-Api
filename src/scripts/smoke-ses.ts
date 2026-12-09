import "dotenv/config";

import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { isEmailMailbox } from "../infrastructure/email/email.address.js";
import { EmailProviderError } from "../infrastructure/email/email.provider.error.js";
import { classifySesFailure } from "../infrastructure/email/ses.failure.js";

async function main(): Promise<void> {
    const [to, confirmation, ...options] = process.argv.slice(2);
    const stage = options.length === 0 ? "preview" : options[0] === "--stage" ? options[1] : undefined;
    const previewName = options.length === 0 ? "welcome"
        : stage === "preview" && options.length === 4 && options[2] === "--template" ? options[3] : undefined;
    const from = process.env.EMAIL_FROM?.trim();
    const region = process.env.AWS_REGION?.trim();
    if (!to || !from || !isEmailMailbox(to) || !isEmailMailbox(from) || to.toLowerCase() !== from.toLowerCase()
        || !region || !/^[a-z]{2}(?:-[a-z0-9]+)+-\d+$/.test(region)
        || confirmation !== "--confirm-verified"
        || (stage === "preview" ? !previewName : (options.length !== 0 && options.length !== 2)
            || (stage !== "sdk" && stage !== "adapter" && stage !== "service"))) {
        console.error("Usage: npm run email:smoke:ses -- <verified EMAIL_FROM address> --confirm-verified [--stage sdk|adapter|service | --stage preview --template <name>]");
        console.error("With no stage specified, the smoke test sends the styled welcome preview.");
        process.exitCode = 1;
        return;
    }
    const label = `SES diagnostic ${stage} ${new Date().toISOString()} ${randomUUID().slice(0, 8)}`;
    const text = "Synthetic Zep docx SES diagnostic. No account or signing action is required.";
    const started = performance.now();
    let credentialsResolved: boolean | undefined;
    let client: SESv2Client | undefined;
    try {
        if (stage === "sdk") {
            client = new SESv2Client({ region, maxAttempts: 1 });
            credentialsResolved = false;
            await client.config.credentials();
            credentialsResolved = true;
            const result = await client.send(new SendEmailCommand({
                FromEmailAddress: from,
                Destination: { ToAddresses: [to] },
                Content: { Simple: {
                    Subject: { Data: label, Charset: "UTF-8" },
                    Body: { Text: { Data: text, Charset: "UTF-8" }, Html: { Data: `<p>${text}</p>`, Charset: "UTF-8" } },
                } },
            }), { abortSignal: AbortSignal.timeout(15_000) });
            console.info({
                stage, credentialsResolved, status: result.MessageId ? "ACCEPTED" : "UNKNOWN",
                providerId: result.MessageId, awsRequestId: result.$metadata.requestId,
                statusCode: result.$metadata.httpStatusCode, durationMs: Math.round(performance.now() - started),
            });
            if (!result.MessageId) process.exitCode = 1;
            return;
        }

        const { createEmailService, emailProvider } = await import("../infrastructure/email/email.service.js");
        if (emailProvider?.name !== "ses") {
            console.error("Set EMAIL_PROVIDER=ses before running the application smoke test.");
            process.exitCode = 1;
            return;
        }
        if (stage === "adapter") {
            const receipt = await emailProvider.send({ to, subject: label, text, html: `<p>${text}</p>`, idempotencyKey: randomUUID() });
            console.info({ stage, status: "ACCEPTED", providerId: receipt.id, durationMs: Math.round(performance.now() - started) });
            return;
        }
        if (stage === "preview") {
            const { createEmailPreviews } = await import("../infrastructure/email/email.previews.js");
            const previews = createEmailPreviews();
            const preview = Object.entries(previews).find(([name]) => name === previewName)?.[1];
            if (!preview) {
                console.error("Unknown preview. Available templates:", Object.keys(previews).join(", "));
                process.exitCode = 1;
                return;
            }
            const receipt = await emailProvider.send({ to, ...preview, idempotencyKey: randomUUID() });
            console.info({ stage, template: previewName, status: "ACCEPTED", providerId: receipt.id });
            return;
        }
        const service = createEmailService({
            name: emailProvider.name,
            send: (message) => emailProvider.send({ ...message, subject: label }),
        }, { clientUrl: "https://example.test" });
        const result = await service.sendWelcomeEmail(to, "Synthetic fixture");
        console.info({ stage, ...result, durationMs: Math.round(performance.now() - started) });
        if (result.status !== "ACCEPTED") process.exitCode = 1;
    } catch (error) {
        const failure = error instanceof EmailProviderError ? error : classifySesFailure(error, {
            awsRegion: region, credentialMethod: process.env.AWS_PROFILE ? "aws_profile" : "default_chain",
        }, from, to);
        console.error({
            stage, status: "UNCONFIRMED", credentialsResolved, category: failure.category,
            statusCode: failure.statusCode, ...failure.diagnostics, durationMs: Math.round(performance.now() - started),
        });
        process.exitCode = 1;
    } finally {
        client?.destroy();
    }
}

void main();
