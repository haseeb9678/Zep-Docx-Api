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

new DevApiStack(app, "ZepDocxDevApiStack", {
    env: { account, region: "us-east-1" },
    // The stack has no context lookups. CDK diff reads stack state with the deploy role.
    synthesizer: new DefaultStackSynthesizer({
        lookupRoleArn: `arn:aws:iam::${account}:role/cdk-hnb659fds-deploy-role-${account}-us-east-1`,
    }),
    lambdaZip: resolve(zipPath),
    rdsApplicationSecurityGroupId,
});
