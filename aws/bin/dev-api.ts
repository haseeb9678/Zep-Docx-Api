import { resolve, extname } from "node:path";
import { App, DefaultStackSynthesizer } from "aws-cdk-lib";
import { DevApiStack } from "../lib/dev-api-stack.js";

const app = new App({ analyticsReporting: false });
const account = "718468742783";
if (process.env.CDK_DEFAULT_ACCOUNT && process.env.CDK_DEFAULT_ACCOUNT !== account) {
    throw new Error("The development stack must target AWS account 718468742783.");
}

const zipPath: unknown = app.node.tryGetContext("lambdaZip") ?? resolve(__dirname, "../../../dist/zep-docx-lambda.zip");
if (typeof zipPath !== "string" || extname(zipPath).toLowerCase() !== ".zip") {
    throw new Error("Set CDK context lambdaZip to the reviewed development Lambda ZIP.");
}
const rdsApplicationSecurityGroupId: unknown = app.node.tryGetContext("rdsApplicationSecurityGroupId");
if (rdsApplicationSecurityGroupId !== undefined &&
    (typeof rdsApplicationSecurityGroupId !== "string" || !/^sg-[0-9a-f]{17}$/.test(rdsApplicationSecurityGroupId))) {
    throw new Error("Set rdsApplicationSecurityGroupId to the approved application security group ID.");
}

const frontendOrigins: unknown = app.node.tryGetContext("frontendOrigins");
if (frontendOrigins !== undefined && (typeof frontendOrigins !== "string" ||
    frontendOrigins.split(",").some(value => {
        const origin = URL.parse(value.trim());
        return !origin || !["https:", "http:"].includes(origin.protocol) || origin.origin !== value.trim();
    }))) {
    throw new Error("frontendOrigins must be a comma-separated list of explicit HTTP(S) origins.");
}

const localDocumentEmailRecipients: unknown = app.node.tryGetContext("localDocumentEmailRecipients");
if (localDocumentEmailRecipients !== undefined && (typeof localDocumentEmailRecipients !== "string" ||
    localDocumentEmailRecipients.split(",").some(value => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())))) {
    throw new Error("localDocumentEmailRecipients must be a comma-separated list of explicit email addresses.");
}

new DevApiStack(app, "ZepDocxDevApiStack", {
    env: { account, region: "us-east-1" },
    // The stack has no context lookups. CDK diff reads stack state with the deploy role.
    synthesizer: new DefaultStackSynthesizer({
        lookupRoleArn: `arn:aws:iam::${account}:role/cdk-hnb659fds-deploy-role-${account}-us-east-1`,
    }),
    lambdaZip: resolve(zipPath),
    storageOrigins: typeof frontendOrigins === "string" ? frontendOrigins.split(",").map(value => value.trim()) : undefined,
    localDocumentEmailRecipients: typeof localDocumentEmailRecipients === "string"
        ? [...new Set(localDocumentEmailRecipients.split(",").map(value => value.trim().toLowerCase()))]
        : undefined,
    rdsApplicationSecurityGroupId,
});
