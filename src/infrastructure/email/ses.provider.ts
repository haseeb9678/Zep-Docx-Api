import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import type { Content, Message } from "@aws-sdk/client-sesv2";
import { fromEnv } from "@aws-sdk/credential-provider-env";
import { awsCredentialsProvider } from "@vercel/oidc-aws-credentials-provider";

import { hasHeaderControls, isEmailMailbox } from "./email.address.js";
import { EmailProviderError } from "./email.provider.error.js";
import type { EmailMessage, EmailProvider, EmailProviderReceipt } from "./email.types.js";
import { classifySesFailure, sesFailure } from "./ses.failure.js";
import type { SesCredentialMethod } from "./ses.failure.js";

interface SesOptions {
    region: string;
    from: string;
    fromName?: string;
    replyTo?: string;
    timeoutMs: number;
    configurationSet?: string;
    vercelRoleArn?: string;
    productionRuntime?: boolean;
}

const MAX_SES_MESSAGE_BYTES = 40_000_000;
const content = (value: string): Content => ({ Data: value, Charset: "UTF-8" });

function senderHeader(from: string, name?: string): string {
    if (!name) return from;
    if (/^[\x20-\x7e]+$/.test(name)) return `"${name.replace(/["\\]/g, "\\$&")}" <${from}>`;

    // RFC 2047 limits each encoded word to 75 characters. Split at Unicode character boundaries.
    const words: string[] = [];
    let chunk = "";
    const encode = (word: string) => `=?UTF-8?B?${Buffer.from(word).toString("base64")}?=`;
    for (const character of name) {
        if (Buffer.byteLength(chunk + character) > 42) {
            words.push(encode(chunk));
            chunk = "";
        }
        chunk += character;
    }
    words.push(encode(chunk));
    return `${words.join(" ")} <${from}>`;
}

function simpleMessage(message: EmailMessage): Message {
    if (!isEmailMailbox(message.to) || hasHeaderControls(message.subject)) {
        throw new EmailProviderError("ses", "invalid_recipient_or_subject", undefined, "permanent");
    }

    // Leave headroom for MIME headers, boundaries, quoted-printable text and Base64 line wrapping.
    const bodyBytes = Buffer.byteLength(message.html) + Buffer.byteLength(message.text);
    let estimatedBytes = 16_384 + 4 * bodyBytes + 4 * Buffer.byteLength(message.subject);
    const attachments = message.attachments?.map((attachment) => {
        if (!attachment.filename || hasHeaderControls(attachment.filename)
            || /[/\\]/u.test(attachment.filename) || Buffer.byteLength(attachment.filename) > 255
            || hasHeaderControls(attachment.contentType) || !/^[\w.+-]+\/[\w.+-]+$/.test(attachment.contentType)) {
            throw new EmailProviderError("ses", "invalid_attachment", undefined, "permanent");
        }
        const encodedBytes = 4 * Math.ceil(attachment.content.byteLength / 3);
        estimatedBytes += encodedBytes + 2 * Math.ceil(encodedBytes / 76) + 2_048;
        return {
            FileName: attachment.filename,
            ContentType: attachment.contentType,
            RawContent: attachment.content,
            ContentDisposition: "ATTACHMENT" as const,
            ContentTransferEncoding: "BASE64" as const,
        };
    });
    if (estimatedBytes > MAX_SES_MESSAGE_BYTES) {
        throw new EmailProviderError("ses", "message_too_large", undefined, "permanent");
    }
    return {
        Subject: content(message.subject),
        Body: { Html: content(message.html), Text: content(message.text) },
        ...(attachments?.length && { Attachments: attachments }),
    };
}

function configuredCredentialMethod(options: SesOptions, useRuntimeCredentials: boolean): SesCredentialMethod {
    if (options.vercelRoleArn) return "vercel_oidc";
    if (process.env.AWS_PROFILE && !useRuntimeCredentials) return "aws_profile";
    if (hasEnvironmentCredentials()) {
        return process.env.AWS_LAMBDA_FUNCTION_NAME ? "lambda_execution_role" : "environment";
    }
    if (process.env.AWS_WEB_IDENTITY_TOKEN_FILE && process.env.AWS_ROLE_ARN) return "web_identity";
    if (process.env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI || process.env.AWS_CONTAINER_CREDENTIALS_FULL_URI) return "container_role";
    return "default_chain";
}

const hasEnvironmentCredentials = () => Boolean(
    process.env.AWS_ACCESS_KEY_ID?.trim() && process.env.AWS_SECRET_ACCESS_KEY?.trim(),
);

export class SesEmailProvider implements EmailProvider {
    readonly name = "ses";
    private readonly from: string;
    private readonly client: Pick<SESv2Client, "send">;
    private readonly failureContext: { awsRegion: string; credentialMethod: SesCredentialMethod };

    constructor(private readonly options: SesOptions, client?: Pick<SESv2Client, "send">) {
        if (!isEmailMailbox(options.from) || (options.replyTo && !isEmailMailbox(options.replyTo))
            || (options.fromName && (hasHeaderControls(options.fromName) || Buffer.byteLength(options.fromName) > 160))) {
            throw new EmailProviderError(this.name, "invalid_sender_configuration", undefined, "configuration");
        }
        this.from = senderHeader(options.from, options.fromName);
        // The SDK skips environment credentials when AWS_PROFILE is set. On production
        // SES, use the deployed key pair when a local profile also leaked into the runtime.
        const useRuntimeCredentials = Boolean(options.productionRuntime && process.env.AWS_PROFILE && hasEnvironmentCredentials());
        this.failureContext = { awsRegion: options.region, credentialMethod: configuredCredentialMethod(options, useRuntimeCredentials) };
        this.client = client ?? new SESv2Client({
            region: options.region,
            maxAttempts: 1,
            ...(options.vercelRoleArn
                ? { credentials: awsCredentialsProvider({ roleArn: options.vercelRoleArn }) }
                : useRuntimeCredentials ? { credentials: fromEnv() } : {}),
        });
    }

    async send(message: EmailMessage): Promise<EmailProviderReceipt> {
        let result;
        try {
            const command = new SendEmailCommand({
                FromEmailAddress: this.from,
                Destination: { ToAddresses: [message.to] },
                Content: { Simple: simpleMessage(message) },
                ...(this.options.replyTo && { ReplyToAddresses: [this.options.replyTo] }),
                ...(this.options.configurationSet && { ConfigurationSetName: this.options.configurationSet }),
            });
            result = await this.client.send(command, { abortSignal: AbortSignal.timeout(this.options.timeoutMs) });
        } catch (error) {
            if (error instanceof EmailProviderError) {
                throw sesFailure(this.failureContext, error.category, "permanent", "The message failed local SES validation.");
            }
            throw classifySesFailure(error, this.failureContext, this.options.from, message.to);
        }
        if (!result.MessageId) {
            throw sesFailure(this.failureContext, "acceptance_unknown", "ambiguous", "SES did not return a message ID.");
        }
        return { id: result.MessageId };
    }
}
