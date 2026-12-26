import assert from "node:assert/strict";
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { DevApiStack } from "../lib/dev-api-stack.js";
import { productionApiRoutes } from "../lib/production-api-routes.js";

const directory = mkdtempSync(join(tmpdir(), "zep-docx-cdk-fixture-"));
const fixtureZip = join(directory, "synthesis-fixture.zip");
const fixtureWorkerZip = join(directory, "synthesis-worker-fixture.zip");
const storageOrigins = ["https://zepdoc.amplify.app", "http://localhost:4200", "http://localhost:3000"];
// A valid empty ZIP exercises asset staging without including release code.
writeFileSync(fixtureZip, Buffer.from("504b0506000000000000000000000000000000000000", "hex"));
writeFileSync(fixtureWorkerZip, Buffer.from("504b050600000000000000000000000000000000010077", "hex"));
after(() => {
    unlinkSync(fixtureZip);
    unlinkSync(fixtureWorkerZip);
    rmdirSync(directory);
});

const app = new App({ analyticsReporting: false });
const stack = new DevApiStack(app, "ZepDocxDevApiStack", {
    env: { region: "us-east-1" },
    lambdaZip: fixtureZip,
    storageOrigins,
});
const template = Template.fromStack(stack);

test("retains owned resources and stages the Node.js 24 API and worker in the private RDS subnets", () => {
    template.resourceCountIs("AWS::Lambda::Function", 2);
    const resources = template.toJSON().Resources;
    assert.equal(resources.ApiFunctionCE271BD4.Type, "AWS::Lambda::Function");
    assert.equal(resources.ApiExecutionRole6C67842D.Type, "AWS::IAM::Role");
    for (const id of ["LambdaLogs02F6D053", "GatewayLogs64F6314F"]) {
        assert.equal(resources[id].DeletionPolicy, "Retain");
        assert.equal(resources[id].Properties.RetentionInDays, 14);
    }
    template.hasResourceProperties("AWS::Lambda::Function", {
        FunctionName: "zep-docx-dev-api",
        Runtime: "nodejs24.x",
        Architectures: ["x86_64"],
        Handler: "dist/lambda.handler",
        Timeout: 29,
        Code: { S3Bucket: Match.anyValue(), S3Key: Match.stringLikeRegexp("[.]zip$") },
        VpcConfig: {
            SecurityGroupIds: ["sg-09bd8cb3e5ebb9fa6"],
            SubnetIds: ["subnet-010363a4bd47bbbbe", "subnet-0f54f7f647d54bfc1"],
            Ipv6AllowedForDualStack: false,
        },
        Environment: {
            Variables: {
                DB_POOL_MAX: "1",
                TRUST_PROXY_HOPS: "0",
                DOCUMENT_EMAIL_READY: "false",
                DATABASE_URL: "{{resolve:secretsmanager:zep-docx/dev/api:SecretString:RDS_DATABASE_URL::}}",
                SQS_JOB_QUEUE_URL: Match.anyValue(),
                EMAIL_PROVIDER: "none",
                STORAGE_ENABLED: "true",
                PDF_MAX_SOURCE_BYTES: "104857600",
                PDF_MAX_SOURCE_PAGES: "1000",
            },
        },
    });
});

test("stages a distinct production worker and keeps API issuance gated until delivery is verified", () => {
    const release = Template.fromStack(new DevApiStack(new App(), "ZepDocxDevApiStack", {
        env: { region: "us-east-1", account: "718468742783" },
        lambdaZip: fixtureZip,
        productionWorkerZip: fixtureWorkerZip,
        storageOrigins,
    }));
    const resources = release.toJSON().Resources;
    const api = resources.ApiFunctionCE271BD4.Properties;
    const worker = resources.JobsWorker33E1A0D3.Properties;
    assert.notEqual(api.Code.S3Key, worker.Code.S3Key);
    assert.equal(api.Environment.Variables.DOCUMENT_EMAIL_READY, "false");
    assert.equal(worker.Environment.Variables.CLIENT_URL, storageOrigins[0]);
    assert.equal(worker.Environment.Variables.SIGNING_FRONTEND_URL, storageOrigins[0]);
    const workerPolicy = resources.JobsExecutionRoleAF8EFA43.Properties.Policies[0].PolicyDocument.Statement;
    const send = workerPolicy.find((statement: { Action: unknown }) => statement.Action === "ses:SendEmail");
    assert.equal(send.Condition.StringEquals["ses:FromAddress"], "zepdoc@codeteck.co");
    assert.equal(send.Condition.Null["ses:Recipients"], "false");
    assert.equal(send.Condition["ForAllValues:StringEquals"], undefined);
});

test("deploys explicit production routes to the existing API Lambda and retains the fallback", () => {
    template.resourceCountIs("AWS::ApiGatewayV2::Api", 0);
    template.resourceCountIs("AWS::ApiGateway::RestApi", 1);
    template.hasResourceProperties("AWS::ApiGateway::RestApi", {
        Name: "zep-docx-dev-api",
        EndpointConfiguration: { Types: ["REGIONAL"] },
        BinaryMediaTypes: ["*/*"],
        Tags: Match.arrayWith([{ Key: "ZepDocxStack", Value: "ZepDocxDevApiStack" }]),
    });
    template.resourceCountIs("AWS::ApiGateway::Stage", 1);
    template.hasResourceProperties("AWS::ApiGateway::Stage", { StageName: "production" });
    assert.doesNotMatch(JSON.stringify(template.findResources("AWS::ApiGateway::Stage")), /development|staging/);
    assert.match(JSON.stringify(template.toJSON().Outputs), /production/);
    template.hasResourceProperties("AWS::ApiGateway::Resource", { PathPart: "{proxy+}" });
    const resources = template.findResources("AWS::ApiGateway::Resource");
    const pathFor = (id: string | undefined): string => {
        if (!id) return "";
        const properties = resources[id].Properties;
        return `${pathFor(properties.ParentId.Ref)}/${properties.PathPart}`;
    };
    const methods = template.findResources("AWS::ApiGateway::Method");
    const seen = new Map<string, string[]>();
    const [deployment] = Object.values(template.findResources("AWS::ApiGateway::Deployment"));
    for (const [id, { Properties }] of Object.entries(methods)) {
        const path = pathFor(Properties.ResourceId.Ref) || "/";
        seen.set(path, [...(seen.get(path) ?? []), Properties.HttpMethod]);
        assert.ok(deployment.DependsOn.includes(id), `Deployment is missing ${Properties.HttpMethod} ${path}`);
    }
    const rootAndFallback = { "/": ["ANY"], "/{proxy+}": ["ANY"] };
    const expected = Object.fromEntries(Object.entries(productionApiRoutes).map(([path, verbs]) => {
        const head = verbs.includes("GET") && path !== "/graphql" ? ["HEAD"] : [];
        return [path, [...verbs, ...head, "OPTIONS"].sort()];
    }));
    const actual = Object.fromEntries([...seen].map(([path, verbs]) => [path, verbs.sort()]));
    assert.deepEqual(actual, { ...expected, ...rootAndFallback });
    for (const { Properties: properties } of Object.values(methods)) {
        assert.equal(properties.AuthorizationType, "NONE");
        assert.equal(properties.Integration.Type, "AWS_PROXY");
        assert.equal(properties.Integration.IntegrationHttpMethod, "POST");
        assert.equal(properties.Integration.PayloadFormatVersion, undefined);
        assert.match(JSON.stringify(properties.Integration.Uri), /ApiFunctionCE271BD4/);
    }
    template.resourceCountIs("AWS::Lambda::Permission", 3);
    assert.doesNotMatch(JSON.stringify(template.findResources("AWS::Lambda::Permission")), /test-invoke-stage/);
});

test("keeps dedicated bounded API and worker roles", () => {
    template.resourceCountIs("AWS::IAM::Role", 2);
    template.resourceCountIs("AWS::S3::Bucket", 1);
    template.hasResourceProperties("AWS::EC2::VPCEndpoint", {
        VpcEndpointType: "Gateway",
        RouteTableIds: ["rtb-0f313938eaa65a953", "rtb-0fe5e2769febf9395"],
    });
    template.hasResourceProperties("AWS::IAM::Role", {
        RoleName: "ZepDocxDevApiStack-ApiExecutionRole",
        PermissionsBoundary: Match.anyValue(),
        ManagedPolicyArns: Match.absent(),
        Policies: Match.arrayWith([
            Match.objectLike({
                PolicyName: "ManageVpcInterfaces",
                PolicyDocument: {
                    Statement: Match.arrayWith([Match.objectLike({
                        Effect: "Deny",
                        Condition: { ArnEquals: { "lambda:SourceFunctionArn": Match.anyValue() } },
                    })]),
                },
            }),
            Match.objectLike({ PolicyName: "WriteApiLogs" }),
        ]),
    });
    for (const type of [
        "AWS::ApiGateway::Account", "AWS::EC2::VPC", "AWS::EC2::Subnet", "AWS::EC2::SecurityGroup",
        "AWS::EC2::NatGateway", "AWS::RDS::DBInstance",
        "AWS::SecretsManager::Secret",
    ]) {
        template.resourceCountIs(type, 0);
    }
});

test("Cognito uses the approved public and loopback origins", () => {
    const cognitoApp = new App({ analyticsReporting: false });
    const cognitoStack = new DevApiStack(cognitoApp, "ZepDocxDevApiStack", {
        env: { region: "us-east-1", account: "718468742783" },
        lambdaZip: fixtureZip,
        storageOrigins,
    });
    const candidate = Template.fromStack(cognitoStack);
    candidate.resourceCountIs("AWS::Lambda::Function", 2);
    for (const type of ["AWS::ApiGateway::RestApi", "AWS::ApiGateway::Stage"]) {
        candidate.resourceCountIs(type, 1);
    }
    candidate.hasResourceProperties("AWS::Lambda::Function", {
        FunctionName: "zep-docx-dev-api",
        Environment: { Variables: {
            COGNITO_USER_POOL_ID: "us-east-1_9SBrmq2dy",
            COGNITO_CLIENT_ID: "v97jst6sflmh0o8910ropv4fj",
            COGNITO_CLIENT_SECRET: "{{resolve:secretsmanager:zep-docx/dev/api:SecretString:COGNITO_CLIENT_SECRET::}}",
            COGNITO_RATE_LIMIT_KEY: "{{resolve:secretsmanager:zep-docx/dev/api:SecretString:COGNITO_RATE_LIMIT_KEY::}}",
            CLIENT_URL: "https://zepdoc.amplify.app",
            CORS_ALLOWED_ORIGINS: storageOrigins.join(","),
        } },
    });
    candidate.resourceCountIs("AWS::IAM::Role", 2);
    candidate.resourceCountIs("AWS::IAM::Policy", 1);
    candidate.hasResourceProperties("AWS::IAM::Policy", {
        PolicyName: "ReadConfirmedCognitoUser",
        Roles: [{ Ref: "ApiExecutionRole6C67842D" }],
        PolicyDocument: { Statement: Match.arrayWith([{
            Action: "cognito-idp:AdminGetUser",
            Effect: "Allow",
            Resource: { "Fn::Join": ["", [
                "arn:", { Ref: "AWS::Partition" },
                ":cognito-idp:us-east-1:718468742783:userpool/us-east-1_9SBrmq2dy",
            ]] },
        }, Match.objectLike({
            Action: Match.arrayWith(["s3:GetObject", "s3:PutObject"]),
            Effect: "Allow",
        })]) },
    });
});

test("keeps both worker subnets and limits both HTTPS endpoints to one approved subnet", () => {
    template.resourceCountIs("AWS::SQS::Queue", 2);
    template.resourceCountIs("AWS::Events::Rule", 1);
    for (const ServiceName of ["com.amazonaws.us-east-1.sqs", "com.amazonaws.us-east-1.email"]) {
        template.hasResourceProperties("AWS::EC2::VPCEndpoint", {
            ServiceName, VpcEndpointType: "Interface", PrivateDnsEnabled: true,
            SubnetIds: ["subnet-0f54f7f647d54bfc1"], SecurityGroupIds: ["sg-0a029d4cf90140654"],
        });
    }
    template.hasResourceProperties("AWS::Lambda::Function", {
        FunctionName: "zep-docx-dev-worker", Handler: "dist/job-worker.handler",
        Code: {
            S3Bucket: "cdk-hnb659fds-assets-718468742783-us-east-1",
            S3Key: "1374f4e3e68ea638814051786fe20f966e2082c62feb99ab05e0bf8b9ee0ea7a.zip",
        },
        VpcConfig: { SubnetIds: ["subnet-010363a4bd47bbbbe", "subnet-0f54f7f647d54bfc1"] },
        Environment: { Variables: {
            CLIENT_URL: "https://localhost", EMAIL_PROVIDER: "ses", COGNITO_CLIENT_SECRET: Match.absent(),
            PDF_MAX_SOURCE_BYTES: "104857600", PDF_MAX_SOURCE_PAGES: "1000",
            PDF_MAX_OUTPUT_BYTES: "134217728", PDF_MAX_AUDIT_CERTIFICATE_PAGES: "100",
            PDF_WORKER_CONCURRENT: "2", PDF_CLAIM_LEASE_SECONDS: "600",
            JOB_EXECUTION_BUDGET_SECONDS: "240",
        } },
    });
    template.hasResourceProperties("AWS::SQS::Queue", {
        QueueName: "zep-docx-prod-jobs", SqsManagedSseEnabled: true,
        VisibilityTimeout: 1620, RedrivePolicy: { maxReceiveCount: 5 },
    });
    template.hasResourceProperties("AWS::Lambda::EventSourceMapping", {
        BatchSize: 1, FunctionResponseTypes: ["ReportBatchItemFailures"], ScalingConfig: { MaximumConcurrency: 2 },
    });
});
