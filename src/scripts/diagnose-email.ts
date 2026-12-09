import { resolve } from "node:path";
import { SESv2Client } from "@aws-sdk/client-sesv2";

import { env } from "../config/env.js";
import { emailRuntimeSummary } from "../config/email-runtime.js";
import { isEmailMailbox } from "../infrastructure/email/email.address.js";
import { classifySesFailure } from "../infrastructure/email/ses.failure.js";

console.info({
    ...emailRuntimeSummary(),
    cwd: process.cwd(),
    nodeVersion: process.version,
    environmentFile: resolve(process.env.DOTENV_CONFIG_PATH ?? ".env"),
    dotenvOverride: process.env.DOTENV_CONFIG_OVERRIDE === "true",
    inheritedSettingsTakePrecedenceByDefault: true,
    legacySelectorConflicts: Boolean(process.env.EMAIL_PROVIDER && process.env.EMAIL_DELIVERY_MODE
        && process.env.EMAIL_PROVIDER !== process.env.EMAIL_DELIVERY_MODE),
    senderConfigured: Boolean(env.EMAIL_FROM),
    senderIsBareMailbox: Boolean(env.EMAIL_FROM && isEmailMailbox(env.EMAIL_FROM)),
    senderDisplayNameConfigured: Boolean(env.EMAIL_FROM_NAME),
    replyToConfigured: Boolean(env.EMAIL_REPLY_TO),
    timeoutMs: env.EMAIL_TIMEOUT_MS,
    apiPort: env.PORT,
});

if (process.argv.includes("--resolve-aws-profile")) {
    if (env.EMAIL_PROVIDER !== "ses" || !env.AWS_REGION || env.SES_VERCEL_ROLE_ARN) {
        console.error("The credential probe requires SES with the AWS SDK default credential chain.");
        process.exitCode = 1;
    } else {
        const client = new SESv2Client({ region: env.AWS_REGION, maxAttempts: 1 });
        try {
            await client.config.credentials();
            console.info({ credentialsResolved: true, emailSent: false });
        } catch (error) {
            const failure = classifySesFailure(error, {
                awsRegion: env.AWS_REGION, credentialMethod: process.env.AWS_PROFILE ? "aws_profile" : "default_chain",
            }, "", "");
            console.error({ credentialsResolved: false, category: failure.category, ...failure.diagnostics });
            process.exitCode = 1;
        } finally {
            client.destroy();
        }
    }
}
