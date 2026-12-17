import { resolve, extname } from "node:path";
import { App, DefaultStackSynthesizer } from "aws-cdk-lib";
import { DevApiStack } from "../lib/dev-api-stack.js";

const app = new App({ analyticsReporting: false });
const account = "718468742783";
if (process.env.CDK_DEFAULT_ACCOUNT && process.env.CDK_DEFAULT_ACCOUNT !== account) {
    throw new Error("The development stack must target AWS account 718468742783.");
}

function httpsOrigin(contextKey: string): string {
    const value: unknown = app.node.tryGetContext(contextKey);
    if (typeof value !== "string" || !/^https:\/\/[^\s\\/?#]+\/?$/.test(value)) {
        throw new Error(`Set CDK context ${contextKey} to a development HTTPS origin.`);
    }
    const url = URL.parse(value);
    if (!url || url.username || url.password || url.hostname.includes("*")) {
        throw new Error(`CDK context ${contextKey} must be a concrete origin without credentials.`);
    }
    return url.origin;
}

const zipPath: unknown = app.node.tryGetContext("lambdaZip") ?? resolve(__dirname, "../../../dist/zep-docx-lambda.zip");
if (typeof zipPath !== "string" || extname(zipPath).toLowerCase() !== ".zip") {
    throw new Error("Set CDK context lambdaZip to the Phase 3 Lambda ZIP.");
}

const concurrency: unknown = app.node.tryGetContext("reservedConcurrency") ?? 2;
const reservedConcurrency = typeof concurrency === "string" && /^\d+$/.test(concurrency) ? Number(concurrency) : concurrency;
if (typeof reservedConcurrency !== "number" || !Number.isSafeInteger(reservedConcurrency) || reservedConcurrency < 1) {
    throw new Error("CDK context reservedConcurrency must be a positive integer.");
}

new DevApiStack(app, "ZepDocxDevApiStack", {
    env: { account, region: "us-east-1" },
    // The stack has no context lookups. CDK diff reads stack state with the deploy role.
    synthesizer: new DefaultStackSynthesizer({
        lookupRoleArn: `arn:aws:iam::${account}:role/cdk-hnb659fds-deploy-role-${account}-us-east-1`,
    }),
    lambdaZip: resolve(zipPath),
    frontendOrigin: httpsOrigin("frontendOrigin"),
    workerOrigin: httpsOrigin("workerOrigin"),
    reservedConcurrency,
});
