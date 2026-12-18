import assert from "node:assert/strict";
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { DevApiStack } from "../lib/dev-api-stack.js";

const directory = mkdtempSync(join(tmpdir(), "zep-docx-cdk-fixture-"));
const fixtureZip = join(directory, "synthesis-fixture.zip");
// A valid empty ZIP exercises asset staging without including release code.
writeFileSync(fixtureZip, Buffer.from("504b0506000000000000000000000000000000000000", "hex"));
after(() => {
    unlinkSync(fixtureZip);
    rmdirSync(directory);
});

const app = new App({ analyticsReporting: false });
const stack = new DevApiStack(app, "ZepDocxDevApiStack", {
    env: { region: "us-east-1" },
    lambdaZip: fixtureZip,
});
const template = Template.fromStack(stack);

test("stages the Phase 3 ZIP for the Node.js 24 x86_64 Lambda", () => {
    assert.equal(stack.region, "us-east-1");
    template.resourceCountIs("AWS::Lambda::Function", 1);
    template.hasResourceProperties("AWS::Lambda::Function", {
        FunctionName: "zep-docx-dev-api",
        Runtime: "nodejs24.x",
        Architectures: ["x86_64"],
        Handler: "dist/lambda.handler",
        MemorySize: 1024,
        Timeout: 29,
        EphemeralStorage: { Size: 512 },
        ReservedConcurrentExecutions: Match.absent(),
        Code: { S3Bucket: Match.anyValue(), S3Key: Match.stringLikeRegexp("\\.zip$") },
        VpcConfig: Match.absent(),
        LoggingConfig: { LogGroup: Match.anyValue() },
    });
    template.resourceCountIs("AWS::Lambda::Alias", 0);
    template.resourceCountIs("AWS::Lambda::Version", 0);
});

test("integrates only public paths with HTTP API v2 on the default stage", () => {
    template.resourceCountIs("AWS::ApiGatewayV2::Api", 1);
    template.hasResourceProperties("AWS::ApiGatewayV2::Api", {
        ProtocolType: "HTTP",
        CorsConfiguration: Match.absent(),
    });
    template.resourceCountIs("AWS::ApiGatewayV2::Stage", 1);
    const gatewayLogGroup = template.getResourceId("AWS::Logs::LogGroup", {
        Properties: { LogGroupName: "/aws/apigateway/zep-docx-dev-api" },
    });
    template.hasResourceProperties("AWS::ApiGatewayV2::Stage", {
        StageName: "$default",
        AutoDeploy: true,
        DefaultRouteSettings: { ThrottlingRateLimit: 2, ThrottlingBurstLimit: 2 },
        AccessLogSettings: {
            DestinationArn: { "Fn::Join": ["", [
                "arn:", { Ref: "AWS::Partition" }, ":logs:us-east-1:", { Ref: "AWS::AccountId" },
                ":log-group:", { Ref: gatewayLogGroup },
            ]] },
            Format: JSON.stringify({
                requestId: "$context.requestId",
                routeKey: "$context.routeKey",
                status: "$context.status",
                responseLatency: "$context.responseLatency",
            }),
        },
    });
    template.resourceCountIs("AWS::ApiGatewayV2::Integration", 1);
    template.hasResourceProperties("AWS::ApiGatewayV2::Integration", {
        IntegrationType: "AWS_PROXY",
        IntegrationMethod: "POST",
        PayloadFormatVersion: "2.0",
        TimeoutInMillis: 29000,
    });

    const routes = Object.values(template.findResources("AWS::ApiGatewayV2::Route"));
    assert.deepEqual(routes.map(route => route.Properties.RouteKey).sort(), [
        "GET /health", "GET /health/db", "POST /graphql",
    ]);
    template.resourceCountIs("AWS::Lambda::Permission", routes.length);
    const apiId = template.getResourceId("AWS::ApiGatewayV2::Api");
    for (const path of ["/graphql", "/health", "/health/db"]) {
        template.hasResourceProperties("AWS::Lambda::Permission", {
            Principal: "apigateway.amazonaws.com",
            Action: "lambda:InvokeFunction",
            SourceArn: { "Fn::Join": ["", [
                "arn:", { Ref: "AWS::Partition" }, ":execute-api:us-east-1:", { Ref: "AWS::AccountId" },
                ":", { Ref: apiId }, `/$default/*${path}`,
            ]] },
        });
    }
});

test("retains two 14-day log groups and grants the runtime only application log writes", () => {
    template.resourceCountIs("AWS::Logs::LogGroup", 2);
    for (const logGroupName of ["/aws/lambda/zep-docx-dev-api", "/aws/apigateway/zep-docx-dev-api"]) {
        template.hasResource("AWS::Logs::LogGroup", {
            Properties: { LogGroupName: logGroupName, RetentionInDays: 14 },
            DeletionPolicy: "Retain",
        });
    }
    template.resourceCountIs("AWS::IAM::Role", 1);
    template.resourceCountIs("AWS::IAM::Policy", 0);
    template.resourceCountIs("AWS::IAM::ManagedPolicy", 0);
    const applicationLogGroup = template.getResourceId("AWS::Logs::LogGroup", {
        Properties: { LogGroupName: "/aws/lambda/zep-docx-dev-api" },
    });
    template.hasResourceProperties("AWS::IAM::Role", {
        RoleName: "ZepDocxDevApiStack-ApiExecutionRole",
        PermissionsBoundary: { "Fn::Join": ["", [
            "arn:", { Ref: "AWS::Partition" }, ":iam::", { Ref: "AWS::AccountId" },
            ":policy/ZepDocx-DevLambdaBoundary",
        ]] },
        ManagedPolicyArns: Match.absent(),
        AssumeRolePolicyDocument: {
            Statement: [{ Action: "sts:AssumeRole", Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" } }],
        },
        Policies: Match.arrayEquals([{
            PolicyName: "WriteApiLogs",
            PolicyDocument: {
                Version: "2012-10-17",
                Statement: [{
                    Effect: "Allow",
                    Action: ["logs:CreateLogStream", "logs:PutLogEvents"],
                    Resource: { "Fn::Join": ["", [
                        "arn:", { Ref: "AWS::Partition" }, ":logs:us-east-1:", { Ref: "AWS::AccountId" },
                        ":log-group:", { Ref: applicationLogGroup }, ":log-stream:*",
                    ]] },
                }],
            },
        }]),
    });
});

test("uses development settings and dynamic references without creating other services", () => {
    template.hasResourceProperties("AWS::Lambda::Function", {
        Environment: {
            Variables: Match.objectEquals({
                NODE_ENV: "production",
                LOG_LEVEL: "info",
                DB_POOL_MAX: "1",
                TRUST_PROXY_HOPS: "0",
                CLIENT_URL: "https://localhost",
                COOKIE_SECURE: "true",
                EMAIL_PROVIDER: "none",
                STORAGE_ENABLED: "false",
                JOB_PROVIDER: "local",
                ...Object.fromEntries([
                    "DATABASE_URL", "JWT_SECRET", "INVITATION_ENCRYPTION_KEY",
                    "DB_HEALTH_TOKEN",
                ].map(field => [field, `{{resolve:secretsmanager:zep-docx/dev/api:SecretString:${field}::}}`])),
            }),
        },
    });
    for (const type of [
        "AWS::EC2::VPC", "AWS::EC2::Subnet", "AWS::EC2::SecurityGroup", "AWS::EC2::NatGateway",
        "AWS::EC2::VPCEndpoint", "AWS::ApiGatewayV2::VpcLink", "AWS::RDS::DBInstance",
        "AWS::SecretsManager::Secret", "AWS::IAM::OIDCProvider", "AWS::S3::Bucket",
        "AWS::SQS::Queue", "AWS::Events::Rule",
    ]) {
        template.resourceCountIs(type, 0);
    }
});

test("attaches the existing Lambda to RDS without changing the public API", () => {
    const rdsApp = new App({ analyticsReporting: false });
    const rdsTemplate = Template.fromStack(new DevApiStack(rdsApp, "ZepDocxDevApiStack", {
        env: { region: "us-east-1" },
        lambdaZip: fixtureZip,
        rdsApplicationSecurityGroupId: "sg-0123456789abcdef0",
    }));
    const oldResources = template.toJSON().Resources;
    const resources = rdsTemplate.toJSON().Resources;
    assert.deepEqual(Object.keys(resources).sort(), Object.keys(oldResources).sort());
    for (const [id, resource] of Object.entries(oldResources)) {
        if ((resource as { Type: string }).Type.startsWith("AWS::ApiGatewayV2::")) {
            assert.deepEqual(resources[id], resource);
        }
    }
    rdsTemplate.hasResourceProperties("AWS::Lambda::Function", {
        FunctionName: "zep-docx-dev-api",
        VpcConfig: {
            SecurityGroupIds: ["sg-0123456789abcdef0"],
            SubnetIds: ["subnet-082e7ead4d5212e29", "subnet-07370269483b4ebfe"],
            Ipv6AllowedForDualStack: false,
        },
        Environment: {
            Variables: {
                DATABASE_URL: "{{resolve:secretsmanager:zep-docx/dev/api:SecretString:RDS_DATABASE_URL::}}",
                JWT_SECRET: "{{resolve:secretsmanager:zep-docx/dev/api:SecretString:JWT_SECRET::}}",
                DB_POOL_MAX: "1",
                RDS_DATABASE_NAME: "zep_docx",
                RDS_DATABASE_USER: "zep_docx_runtime",
            },
        },
    });
    rdsTemplate.hasResourceProperties("AWS::IAM::Role", {
        Policies: Match.arrayWith([Match.objectLike({
            PolicyName: "ManageVpcInterfaces",
            PolicyDocument: {
                Statement: Match.arrayWith([Match.objectLike({
                    Effect: "Deny",
                    Condition: { ArnEquals: { "lambda:SourceFunctionArn": Match.anyValue() } },
                })]),
            },
        })]),
    });
});
