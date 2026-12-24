import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import {
    CognitoIdentityProviderClient, DescribeUserPoolCommand, UpdateUserPoolCommand,
    type UpdateUserPoolCommandInput, type UserPoolType,
} from "@aws-sdk/client-cognito-identity-provider";
import {
    SESv2Client, CreateEmailTemplateCommand, GetEmailTemplateCommand, TestRenderEmailTemplateCommand, UpdateEmailTemplateCommand,
} from "@aws-sdk/client-sesv2";
import { createEmailPreviews } from "../src/infrastructure/email/email.previews.js";
import { businessEmailNames, cognitoCodeTemplate, storedBusinessTemplates } from "../src/infrastructure/email/email.templates.js";

const poolId = "us-east-1_9SBrmq2dy";
const poolArn = "arn:aws:cognito-idp:us-east-1:718468742783:userpool/" + poolId;
const apply = process.argv[2] === "--apply";
if (!apply && process.argv.length > 2) throw new Error("Use --apply to publish the reviewed templates.");

const ses = new SESv2Client({ region: "us-east-1", useDualstackEndpoint: true });
const cognito = new CognitoIdentityProviderClient({ region: "us-east-1" });
const keys = [
    "Policies", "DeletionProtection", "LambdaConfig", "AutoVerifiedAttributes", "SmsVerificationMessage",
    "SmsAuthenticationMessage", "UserAttributeUpdateSettings", "MfaConfiguration", "DeviceConfiguration",
    "EmailConfiguration", "SmsConfiguration", "UserPoolTags", "AdminCreateUserConfig", "UserPoolAddOns",
    "DcrConfiguration", "AccountRecoverySetting", "UserPoolTier", "KeyConfiguration", "IssuerConfiguration",
    "AcrConfiguration",
] as const satisfies readonly (keyof UserPoolType & keyof UpdateUserPoolCommandInput)[];
const unchangedSettings = (pool: UserPoolType) => Object.fromEntries(
    keys.map(key => [key, pool[key]]).filter(([, value]) => value !== undefined),
);

async function sync(): Promise<void> {
    const current = (await cognito.send(new DescribeUserPoolCommand({ UserPoolId: poolId }))).UserPool;
    assert(current?.Arn === poolArn && current.Id === poolId && current.EmailConfiguration?.EmailSendingAccount === "DEVELOPER");
    assert.equal(current.VerificationMessageTemplate?.DefaultEmailOption, "CONFIRM_WITH_CODE");
    assert.equal(cognitoCodeTemplate.html.match(/\{####\}/g)?.length, 1);
    const next = {
        ...current.VerificationMessageTemplate,
        EmailSubject: cognitoCodeTemplate.subject,
        EmailMessage: cognitoCodeTemplate.html,
    };

    const previews = createEmailPreviews();
    const samples = {
        invitation: previews["signing-invitation"],
        reminder: previews["signing-reminder"],
        completed: previews["completed-document"],
        action: previews["signature-receipt"],
    };
    for (const key of Object.keys(businessEmailNames) as (keyof typeof businessEmailNames)[]) {
        const templateName = businessEmailNames[key];
        const { subject, html, text } = storedBusinessTemplates[key];
        const desired = { Subject: subject, Html: html, Text: text };
        const existing = await ses.send(new GetEmailTemplateCommand({ TemplateName: templateName }))
            .then(result => result.TemplateContent)
            .catch((error: Error) => {
                if (error.name === "NotFoundException") return undefined;
                throw error;
            });
        const action = !existing ? "create" : isDeepStrictEqual(existing, desired) ? "unchanged" : "update";
        if (apply && action !== "unchanged") {
            const input = { TemplateName: templateName, TemplateContent: desired };
            await ses.send(action === "create" ? new CreateEmailTemplateCommand(input) : new UpdateEmailTemplateCommand(input));
        }
        if (apply || action === "unchanged") {
            const sample = samples[key].storedTemplate;
            assert(sample?.name === templateName);
            const rendered = await ses.send(new TestRenderEmailTemplateCommand({
                TemplateName: templateName,
                TemplateData: JSON.stringify(sample.data),
            }));
            assert(rendered.RenderedTemplate?.includes("text/plain") && rendered.RenderedTemplate.includes("text/html"));
        }
        console.log(templateName, action, apply ? "and rendered in SES" : "");
    }

    if (isDeepStrictEqual(current.VerificationMessageTemplate, next)) {
        console.log("Cognito code template unchanged");
    } else if (apply) {
        await cognito.send(new UpdateUserPoolCommand({
            ...unchangedSettings(current), UserPoolId: poolId, PoolName: current.Name, VerificationMessageTemplate: next,
        }));
        const actual = (await cognito.send(new DescribeUserPoolCommand({ UserPoolId: poolId }))).UserPool;
        assert(actual);
        assert.deepEqual(unchangedSettings(actual), unchangedSettings(current));
        assert.deepEqual(actual.VerificationMessageTemplate, next);
        console.log("Cognito code template updated and existing pool settings verified");
    } else {
        console.log("Cognito code template would be updated");
    }
}
try {
    await sync();
} catch (error) {
    // AWS error bodies and rendered MIME can contain message data.
    console.error("Email template synchronization failed", error instanceof Error ? error.name : "UnknownError");
    process.exitCode = 1;
} finally {
    ses.destroy();
    cognito.destroy();
}
