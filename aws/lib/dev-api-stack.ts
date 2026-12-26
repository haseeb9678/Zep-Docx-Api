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

import { CfnRestApi, EndpointType, Integration, IntegrationType, LambdaIntegration, RestApi } from "aws-cdk-lib/aws-apigateway";

import {
    AnyPrincipal,
    CfnPolicy,
    Effect,
    ManagedPolicy,
    PolicyDocument,
    PolicyStatement,
    Role,
    ServicePrincipal,
} from "aws-cdk-lib/aws-iam";

import {
    Architecture,
    CfnFunction,
    Code,
    Function,
    Runtime,
} from "aws-cdk-lib/aws-lambda";

import {
    LogGroup,
    RetentionDays,
} from "aws-cdk-lib/aws-logs";

import { CfnSecurityGroupEgress, CfnVPCEndpoint } from "aws-cdk-lib/aws-ec2";
import { BlockPublicAccess, Bucket, BucketEncryption, HttpMethods, ObjectOwnership } from "aws-cdk-lib/aws-s3";

import { createBackgroundJobs } from "./background-jobs.js";
import { productionApiRoutes } from "./production-api-routes.js";
import type { Construct } from "constructs";
import database from "../rds/development.json";
import vpcIam from "../rds/vpc-iam.json";

interface DevApiStackProps extends StackProps {
    readonly lambdaZip: string;
    readonly productionWorkerZip?: string;
    readonly documentEmailReady?: boolean;
    readonly storageOrigins: readonly string[];
    readonly rdsApplicationSecurityGroupId?: string;
    readonly localDocumentEmailRecipients?: readonly string[];
}

const functionName = "zep-docx-dev-api";
const cognitoUserPoolId = "us-east-1_9SBrmq2dy";

const developmentSecret = "zep-docx/dev/api";

const secretFields = [
    "DATABASE_URL",
    "INVITATION_ENCRYPTION_KEY",
    "DB_HEALTH_TOKEN",
] as const;

export class DevApiStack extends Stack {
    constructor(
        scope: Construct,
        id: string,
        props: DevApiStackProps
    ) {
        super(scope, id, props);
        const rdsApplicationSecurityGroupId = database.applicationSecurityGroupId;
        if (props.rdsApplicationSecurityGroupId !== undefined && props.rdsApplicationSecurityGroupId !== rdsApplicationSecurityGroupId) {
            throw new Error("The Lambda security group must match the reviewed RDS configuration.");
        }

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
                ManageVpcInterfaces: new PolicyDocument({
                    statements: [
                        PolicyStatement.fromJson(vpcIam.boundaryStatement),
                        new PolicyStatement({
                            effect: Effect.DENY,
                            actions: vpcIam.boundaryStatement.Action,
                            resources: ["*"],
                            conditions: {
                                ArnEquals: {
                                    "lambda:SourceFunctionArn": this.formatArn({
                                        service: "lambda",
                                        resource: "function",
                                        resourceName: functionName,
                                        arnFormat: ArnFormat.COLON_RESOURCE_NAME,
                                    }),
                                },
                            },
                        }),
                    ],
                }),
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

        const storageOrigins = props.storageOrigins;
        const clientUrl = storageOrigins[0];
        const bucket = new Bucket(this, "ApplicationAssets", {
            bucketName: "zep-docx-prod-assets",
            blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
            objectOwnership: ObjectOwnership.BUCKET_OWNER_ENFORCED,
            encryption: BucketEncryption.S3_MANAGED,
            enforceSSL: true,
            versioned: true,
            removalPolicy: RemovalPolicy.RETAIN,
            cors: [{
                allowedOrigins: [...storageOrigins],
                allowedMethods: [HttpMethods.GET, HttpMethods.HEAD, HttpMethods.PUT],
                allowedHeaders: ["Content-Type", "If-None-Match", "Range"],
                exposedHeaders: ["Accept-Ranges", "Content-Range", "Content-Length", "Content-Disposition", "ETag"],
                maxAge: 300,
            }],
            lifecycleRules: [
                { prefix: "temporary/", expiration: Duration.days(1), noncurrentVersionExpiration: Duration.days(1) },
                { prefix: "temporary/", expiredObjectDeleteMarker: true },
                { prefix: "profiles/", noncurrentVersionExpiration: Duration.days(30), expiredObjectDeleteMarker: true },
                { abortIncompleteMultipartUploadAfter: Duration.days(1) },
            ],
        });

        const storageStatements = [
            new PolicyStatement({
                actions: ["s3:GetObject", "s3:PutObject", "s3:AbortMultipartUpload"],
                resources: ["temporary/*", "profiles/*", "assets/*"].map(prefix => bucket.arnForObjects(prefix)),
            }),
            new PolicyStatement({
                actions: ["s3:DeleteObject"],
                resources: ["temporary/*", "profiles/*", "assets/users/*", "assets/signing-recipients/*"].map(prefix => bucket.arnForObjects(prefix)),
            }),
            new PolicyStatement({
                actions: ["s3:GetObject"],
                resources: [bucket.arnForObjects("artifacts/*")],
            }),
        ];
        const workerEnvironment = {
            NODE_ENV: "production",
            LOG_LEVEL: "info",
            DB_POOL_MAX: "1",
            CLIENT_URL: props.productionWorkerZip ? clientUrl : "https://localhost",
            ...(props.productionWorkerZip && { SIGNING_FRONTEND_URL: clientUrl }),
            STORAGE_ENABLED: "true",
            STORAGE_MAX_FILE_SIZE_MB: "100",
            PDF_MAX_SOURCE_BYTES: "104857600",
            PDF_MAX_SOURCE_PAGES: "1000",
            PDF_MAX_OUTPUT_BYTES: "134217728",
            PDF_MAX_AUDIT_CERTIFICATE_PAGES: "100",
            PDF_WORKER_CONCURRENT: "2",
            PDF_CLAIM_LEASE_SECONDS: "600",
            JOB_EXECUTION_BUDGET_SECONDS: "240",
            STORAGE_BUCKET: bucket.bucketName,
            DATABASE_URL: SecretValue.secretsManager(developmentSecret, { jsonField: "RDS_DATABASE_URL" }).unsafeUnwrap(),
            INVITATION_ENCRYPTION_KEY: SecretValue.secretsManager(developmentSecret, { jsonField: "INVITATION_ENCRYPTION_KEY" }).unsafeUnwrap(),
        };
        const jobs = createBackgroundJobs(this, role, lambdaPermissionsBoundary, bucket, workerEnvironment,
            props.localDocumentEmailRecipients ?? [], props.productionWorkerZip);
        const storagePolicy = new CfnPolicy(this, "ReadConfirmedCognitoUser", {
            policyName: "ReadConfirmedCognitoUser",
            policyDocument: new PolicyDocument({
                statements: [
                    new PolicyStatement({
                        actions: ["cognito-idp:AdminGetUser"],
                        resources: [this.formatArn({
                            service: "cognito-idp",
                            resource: "userpool",
                            resourceName: cognitoUserPoolId,
                            arnFormat: ArnFormat.SLASH_RESOURCE_NAME,
                        })],
                    }),
                    ...storageStatements,
                    jobs.apiPublish,
                ],
            }).toJSON(),
            roles: [role.roleName],
        });

        bucket.addToResourcePolicy(new PolicyStatement({
            effect: Effect.DENY,
            principals: [new AnyPrincipal()],
            actions: ["s3:PutObject"],
            resources: [bucket.arnForObjects("artifacts/*")],
            conditions: { StringNotEquals: { "s3:if-none-match": "*" }, Bool: { "s3:ObjectCreationOperation": "true" } },
        }));
        bucket.addToResourcePolicy(new PolicyStatement({
            effect: Effect.DENY,
            principals: [new AnyPrincipal()],
            actions: ["s3:DeleteObject", "s3:DeleteObjectVersion"],
            resources: [bucket.arnForObjects("artifacts/*")],
        }));

        const endpoint = new CfnVPCEndpoint(this, "ApplicationS3Gateway", {
            vpcId: database.vpcId,
            vpcEndpointType: "Gateway",
            tags: [{ key: "ZepDocxStack", value: this.stackName }],
            serviceName: `com.amazonaws.${this.region}.s3`,
            routeTableIds: ["rtb-0f313938eaa65a953", "rtb-0fe5e2769febf9395"],
            policyDocument: new PolicyDocument({
                statements: [...storageStatements.map(statement => new PolicyStatement({
                    actions: statement.actions,
                    resources: statement.resources,
                    principals: [new AnyPrincipal()],
                    conditions: { ArnEquals: { "aws:PrincipalArn": role.roleArn } },
                })), ...jobs.workerStorage.map(statement => new PolicyStatement({
                    actions: statement.actions,
                    resources: statement.resources,
                    principals: [new AnyPrincipal()],
                    conditions: { ArnEquals: { "aws:PrincipalArn": jobs.workerRole.roleArn } },
                }))],
            }).toJSON(),
        });
        const storageEgress = new CfnSecurityGroupEgress(this, "LambdaS3TlsEgress", {
            groupId: rdsApplicationSecurityGroupId,
            ipProtocol: "tcp",
            fromPort: 443,
            toPort: 443,
            destinationPrefixListId: "pl-63a5400a",
            description: "HTTPS to the regional S3 gateway endpoint",
        });

        const app = new Function(this, "ApiFunction", {
            functionName,

            runtime: Runtime.NODEJS_24_X,

            architecture: Architecture.X86_64,

            handler: "dist/lambda.handler",

            code: Code.fromAsset(props.lambdaZip),

            memorySize: 1024,

            timeout: Duration.seconds(29),

            ephemeralStorageSize: Size.mebibytes(512),

            role,

            logGroup: lambdaLogs,

            environment: {
                NODE_ENV: "production",

                LOG_LEVEL: "info",

                DB_POOL_MAX: "1",

                TRUST_PROXY_HOPS: "0",

                CLIENT_URL: clientUrl,
                DOCUMENT_EMAIL_READY: String(props.documentEmailReady ?? false),


                EMAIL_PROVIDER: "none",

                STORAGE_ENABLED: "true",
                STORAGE_MAX_FILE_SIZE_MB: "100",
                PDF_MAX_SOURCE_BYTES: "104857600",
                PDF_MAX_SOURCE_PAGES: "1000",
                STORAGE_BUCKET: bucket.bucketName,

                SQS_JOB_QUEUE_URL: jobs.queueUrl,
                COGNITO_USER_POOL_ID: cognitoUserPoolId,
                COGNITO_CLIENT_ID: "v97jst6sflmh0o8910ropv4fj",
                CORS_ALLOWED_ORIGINS: storageOrigins.join(","),
                COGNITO_CLIENT_SECRET: SecretValue.secretsManager(developmentSecret, {
                        jsonField: "COGNITO_CLIENT_SECRET",
                }).unsafeUnwrap(),
                COGNITO_RATE_LIMIT_KEY: SecretValue.secretsManager(developmentSecret, {
                        jsonField: "COGNITO_RATE_LIMIT_KEY",
                }).unsafeUnwrap(),

                // Lambda environment values are resolved
                // by CloudFormation at deployment.
                ...Object.fromEntries(
                    secretFields.map(name => [
                        name,
                        SecretValue.secretsManager(
                            developmentSecret,
                            {
                                jsonField: name === "DATABASE_URL"
                                    ? "RDS_DATABASE_URL" : name,
                            }
                        ).unsafeUnwrap(),
                    ])
                ),
            },
        });

        app.node.addDependency(endpoint, storageEgress, storagePolicy, jobs.sqsEndpoint);
        jobs.worker.node.addDependency(endpoint, storageEgress);
        new CfnOutput(this, "JobsQueueUrl", { value: jobs.queueUrl });

        const functionResource = app.node.defaultChild as CfnFunction;
        functionResource.vpcConfig = {
            securityGroupIds: [rdsApplicationSecurityGroupId],
            subnetIds: database.subnetIds,
            ipv6AllowedForDualStack: false,
        };

        // Preserve the retained gateway log group in the existing stack.
        new LogGroup(this, "GatewayLogs", {
            logGroupName: `/aws/apigateway/${functionName}`,
            retention: RetentionDays.TWO_WEEKS,
            removalPolicy: RemovalPolicy.RETAIN,
        });

        const api = new RestApi(this, "RestApi", {
            restApiName: functionName,
            endpointConfiguration: { types: [EndpointType.REGIONAL] },
            binaryMediaTypes: ["*/*"],
            cloudWatchRole: false,
            deployOptions: {
                stageName: "production",
                throttlingRateLimit: 2,
                throttlingBurstLimit: 2,
            },
        });
        const apiResource = api.node.defaultChild as CfnRestApi;
        apiResource.tags.setTag("ZepDocxStack", this.stackName);
        const integration = new LambdaIntegration(app, { proxy: true, allowTestInvoke: false });
        api.root.addMethod("ANY", integration);
        api.root.addResource("{proxy+}").addMethod("ANY", integration);

        // The existing production-stage proxy permission already covers all these paths.
        // Reuse it so the explicit methods do not add statements to the Lambda resource policy.
        const routeIntegration = new Integration({
            type: IntegrationType.AWS_PROXY,
            integrationHttpMethod: "POST",
            uri: `arn:${this.partition}:apigateway:${this.region}:lambda:path/2015-03-31/functions/${app.functionArn}/invocations`,
        });
        for (const [path, methods] of Object.entries(productionApiRoutes)) {
            const resource = api.root.resourceForPath(path);
            for (const method of methods) resource.addMethod(method, routeIntegration);
            if (methods.includes("GET") && path !== "/graphql") {
                resource.addMethod("HEAD", routeIntegration);
            }
            resource.addMethod("OPTIONS", routeIntegration);
        }

        new CfnOutput(this, "ApiUrl", { value: api.url });
    }
}
