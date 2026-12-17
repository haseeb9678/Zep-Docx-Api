import {
    ArnFormat,
    CfnOutput,
    Duration,
    RemovalPolicy,
    SecretValue,
    Size,
    Stack,
    type StackProps,
} from "aws-cdk-lib";

import {
    CfnIntegration,
    CfnRoute,
    CfnStage,
    HttpApi,
} from "aws-cdk-lib/aws-apigatewayv2";

import {
    Effect,
    ManagedPolicy,
    PolicyDocument,
    PolicyStatement,
    Role,
    ServicePrincipal,
} from "aws-cdk-lib/aws-iam";

import {
    Architecture,
    Code,
    Function,
    Runtime,
} from "aws-cdk-lib/aws-lambda";

import {
    LogGroup,
    RetentionDays,
} from "aws-cdk-lib/aws-logs";

import type { Construct } from "constructs";

interface DevApiStackProps extends StackProps {
    readonly lambdaZip: string;
    readonly frontendOrigin: string;
    readonly workerOrigin: string;
    readonly reservedConcurrency: number;
}

const functionName = "zep-docx-dev-api";

const developmentSecret = "zep-docx/dev/api";

const secretFields = [
    "DATABASE_URL",
    "JWT_SECRET",
    "INVITATION_ENCRYPTION_KEY",
    "QSTASH_TOKEN",
    "QSTASH_CURRENT_SIGNING_KEY",
    "QSTASH_NEXT_SIGNING_KEY",
] as const;

export class DevApiStack extends Stack {
    constructor(
        scope: Construct,
        id: string,
        props: DevApiStackProps
    ) {
        super(scope, id, props);

        // ==========================================
        // 1. Lambda CloudWatch Log Group
        // ==========================================

        const lambdaLogs = new LogGroup(this, "LambdaLogs", {
            logGroupName: `/aws/lambda/${functionName}`,
            retention: RetentionDays.TWO_WEEKS,
            removalPolicy: RemovalPolicy.RETAIN,
        });

        // ==========================================
        // 2. Lambda Permissions Boundary
        // ==========================================

        const lambdaPermissionsBoundary =
            ManagedPolicy.fromManagedPolicyArn(
                this,
                "DevLambdaBoundary",
                `arn:${this.partition}:iam::${this.account}:policy/ZepDocx-DevLambdaBoundary`
            );

        // ==========================================
        // 3. Lambda Execution Role
        // ==========================================

        const role = new Role(this, "ApiExecutionRole", {
            roleName: `${this.stackName}-ApiExecutionRole`,
            assumedBy: new ServicePrincipal(
                "lambda.amazonaws.com"
            ),

            permissionsBoundary: lambdaPermissionsBoundary,

            inlinePolicies: {
                WriteApiLogs: new PolicyDocument({
                    statements: [
                        new PolicyStatement({
                            effect: Effect.ALLOW,

                            actions: [
                                "logs:CreateLogStream",
                                "logs:PutLogEvents",
                            ],

                            resources: [
                                this.formatArn({
                                    service: "logs",
                                    resource: "log-group",
                                    resourceName:
                                        `${lambdaLogs.logGroupName}:log-stream:*`,
                                    arnFormat:
                                        ArnFormat.COLON_RESOURCE_NAME,
                                }),
                            ],
                        }),
                    ],
                }),
            },
        });

        // ==========================================
        // 4. Lambda Function
        // ==========================================

        const app = new Function(this, "ApiFunction", {
            functionName,

            runtime: Runtime.NODEJS_24_X,

            architecture: Architecture.X86_64,

            handler: "dist/lambda.handler",

            code: Code.fromAsset(props.lambdaZip),

            memorySize: 1024,

            timeout: Duration.seconds(29),

            ephemeralStorageSize: Size.mebibytes(512),

            reservedConcurrentExecutions:
                props.reservedConcurrency,

            role,

            logGroup: lambdaLogs,

            environment: {
                NODE_ENV: "production",

                LOG_LEVEL: "info",

                DB_POOL_MAX: "1",

                TRUST_PROXY_HOPS: "0",

                CLIENT_URL: props.frontendOrigin,

                COOKIE_SECURE: "true",

                EMAIL_PROVIDER: "none",

                STORAGE_ENABLED: "false",

                JOB_PROVIDER: "qstash",

                PUBLIC_BACKEND_URL: props.workerOrigin,

                // Lambda environment values are resolved
                // by CloudFormation at deployment.
                ...Object.fromEntries(
                    secretFields.map(name => [
                        name,
                        SecretValue.secretsManager(
                            developmentSecret,
                            {
                                jsonField: name,
                            }
                        ).unsafeUnwrap(),
                    ])
                ),
            },
        });

        // ==========================================
        // 5. HTTP API Gateway
        // ==========================================

        const api = new HttpApi(this, "HttpApi", {
            apiName: functionName,
            createDefaultStage: false,
        });

        // ==========================================
        // 6. API Gateway Lambda Integration
        // ==========================================

        const integration = new CfnIntegration(
            this,
            "ExpressIntegration",
            {
                apiId: api.apiId,

                integrationType: "AWS_PROXY",

                integrationUri: app.functionArn,

                integrationMethod: "POST",

                payloadFormatVersion: "2.0",

                timeoutInMillis: 29_000,
            }
        );

        // ==========================================
        // 7. Public API Routes
        // ==========================================

        // Only public route families reach Express.
        // The default stage has no catch-all route.

        const routes = [
            ["Home", "/"],
            ["Graphql", "/graphql"],
            ["Health", "/health"],
            ["Auth", "/auth/{proxy+}"],
            ["Rest", "/api/v1/{proxy+}"],
        ].map(([name, path]) => {
            const route = new CfnRoute(
                this,
                `${name}Route`,
                {
                    apiId: api.apiId,

                    routeKey: `ANY ${path}`,

                    target: `integrations/${integration.ref}`,
                }
            );

            app.addPermission(`${name}Invoke`, {
                principal: new ServicePrincipal(
                    "apigateway.amazonaws.com"
                ),

                // Invocation ARNs match concrete request paths.
                // Greedy segments use IAM wildcards.
                sourceArn: api.arnForExecuteApi(
                    "*",
                    path.replace("{proxy+}", "*"),
                    "$default"
                ),
            });

            return route;
        });

        // ==========================================
        // 8. API Gateway CloudWatch Log Group
        // ==========================================

        const gatewayLogs = new LogGroup(
            this,
            "GatewayLogs",
            {
                logGroupName:
                    `/aws/apigateway/${functionName}`,

                retention: RetentionDays.TWO_WEEKS,

                removalPolicy: RemovalPolicy.RETAIN,
            }
        );

        // ==========================================
        // 9. API Gateway Default Stage
        // ==========================================

        const stage = new CfnStage(
            this,
            "DefaultStage",
            {
                apiId: api.apiId,

                stageName: "$default",

                autoDeploy: true,

                accessLogSettings: {
                    destinationArn: this.formatArn({
                        service: "logs",

                        resource: "log-group",

                        resourceName:
                            gatewayLogs.logGroupName,

                        arnFormat:
                            ArnFormat.COLON_RESOURCE_NAME,
                    }),

                    format: JSON.stringify({
                        requestId: "$context.requestId",

                        routeKey: "$context.routeKey",

                        status: "$context.status",

                        responseLatency:
                            "$context.responseLatency",
                    }),
                },
            }
        );

        for (const route of routes) {
            stage.addResourceDependency(route);
        }

        // ==========================================
        // 10. CloudFormation Outputs
        // ==========================================

        new CfnOutput(this, "ApiUrl", {
            value: api.apiEndpoint,
        });
    }
}
