import { ArnFormat, Duration, RemovalPolicy, Size, Stack } from "aws-cdk-lib";
import { CfnVPCEndpoint } from "aws-cdk-lib/aws-ec2";
import { Rule, RuleTargetInput, Schedule } from "aws-cdk-lib/aws-events";
import { LambdaFunction } from "aws-cdk-lib/aws-events-targets";
import { AnyPrincipal, Effect, PolicyDocument, PolicyStatement, Role, ServicePrincipal, type IManagedPolicy } from "aws-cdk-lib/aws-iam";
import { Architecture, CfnEventSourceMapping, CfnFunction, Code, Function, Runtime } from "aws-cdk-lib/aws-lambda";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import { Bucket } from "aws-cdk-lib/aws-s3";
import { Queue, QueueEncryption } from "aws-cdk-lib/aws-sqs";
import database from "../rds/development.json";
import vpcIam from "../rds/vpc-iam.json";

export const workerName = "zep-docx-dev-worker";
const timeout = Duration.seconds(270);
const sender = "zepdoc@codeteck.co";
// Existing worker artifact from the deployed stack. API releases stage their own ZIP.
const workerAssetKey = "1374f4e3e68ea638814051786fe20f966e2082c62feb99ab05e0bf8b9ee0ea7a.zip";

export function createBackgroundJobs(stack: Stack, apiRole: Role, boundary: IManagedPolicy, bucket: Bucket,
    environment: Record<string, string>, localDocumentEmailRecipients: readonly string[] = [],
    productionWorkerZip?: string) {
    const dlq = new Queue(stack, "JobsDeadLetterQueue", {
        queueName: "zep-docx-prod-jobs-dlq",
        encryption: QueueEncryption.SQS_MANAGED,
        retentionPeriod: Duration.days(14),
    });
    const queue = new Queue(stack, "JobsQueue", {
        queueName: "zep-docx-prod-jobs",
        encryption: QueueEncryption.SQS_MANAGED,
        visibilityTimeout: Duration.seconds(6 * timeout.toSeconds()),
        retentionPeriod: Duration.days(4),
        deadLetterQueue: { queue: dlq, maxReceiveCount: 5 },
    });
    const workerArn = stack.formatArn({
        service: "lambda", resource: "function", resourceName: workerName, arnFormat: ArnFormat.COLON_RESOURCE_NAME,
    });
    const logs = new LogGroup(stack, "WorkerLogs", {
        logGroupName: `/aws/lambda/${workerName}`,
        retention: RetentionDays.TWO_WEEKS,
        removalPolicy: RemovalPolicy.RETAIN_ON_UPDATE_OR_DELETE,
    });
    const publish = new PolicyStatement({ actions: ["sqs:SendMessage"], resources: [queue.queueArn] });
    const workerStorage = [
        new PolicyStatement({
            actions: ["s3:GetObject", "s3:GetObjectVersion"],
            resources: ["temporary/*", "profiles/*", "assets/*", "artifacts/envelopes/*"].map(key => bucket.arnForObjects(key)),
        }),
        new PolicyStatement({
            actions: ["s3:PutObject"], resources: ["assets/users/*", "profiles/*", "artifacts/envelopes/*"].map(key => bucket.arnForObjects(key)),
        }),
        new PolicyStatement({
            actions: ["s3:DeleteObject"], resources: ["assets/users/*", "profiles/*"].map(key => bucket.arnForObjects(key)),
        }),
    ];
    const sendEmail = new PolicyStatement({
        actions: ["ses:SendEmail"],
        resources: [
            stack.formatArn({ service: "ses", resource: "identity", resourceName: sender }),
            stack.formatArn({ service: "ses", resource: "configuration-set", resourceName: "my-first-configuration-set" }),
            ...["signing-invitation", "signing-reminder", "envelope-completed", "recipient-action"].map(name =>
                stack.formatArn({ service: "ses", resource: "template", resourceName: `zep-docx-${name}` })),
        ],
        conditions: {
            StringEquals: { "ses:FromAddress": sender },
            ...(!productionWorkerZip && {
                "ForAllValues:StringEquals": { "ses:Recipients": ["success@simulator.amazonses.com", ...localDocumentEmailRecipients] },
            }),
            Null: { "ses:Recipients": "false" },
        },
    });
    const workerRole = new Role(stack, "JobsExecutionRole", {
        roleName: `${stack.stackName}-JobsExecutionRole`,
        assumedBy: new ServicePrincipal("lambda.amazonaws.com"),
        permissionsBoundary: boundary,
        inlinePolicies: {
            ProcessJobs: new PolicyDocument({ statements: [
                PolicyStatement.fromJson(vpcIam.boundaryStatement),
                new PolicyStatement({
                    effect: Effect.DENY,
                    actions: vpcIam.boundaryStatement.Action,
                    resources: ["*"],
                    conditions: { ArnEquals: { "lambda:SourceFunctionArn": workerArn } },
                }),
                new PolicyStatement({ actions: ["logs:CreateLogStream", "logs:PutLogEvents"], resources: [logs.logGroupArn] }),
                publish.copy(),
                new PolicyStatement({
                    actions: ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes"],
                    resources: [queue.queueArn],
                }),
                ...workerStorage,
                sendEmail,
            ] }),
        },
    });
    const link = (id: string, service: string, policy: PolicyStatement, principals: string[]) =>
        new CfnVPCEndpoint(stack, id, {
            vpcId: database.vpcId,
            vpcEndpointType: "Interface",
            serviceName: `com.amazonaws.${stack.region}.${service}`,
            subnetIds: ["subnet-0f54f7f647d54bfc1"],
            securityGroupIds: ["sg-0a029d4cf90140654"],
            privateDnsEnabled: true,
            tags: [{ key: "ZepDocxStack", value: stack.stackName }],
            policyDocument: new PolicyDocument({ statements: [new PolicyStatement({
                principals: [new AnyPrincipal()],
                actions: policy.actions,
                resources: policy.resources,
                conditions: { ...policy.conditions, ArnEquals: { "aws:PrincipalArn": principals } },
            })] }).toJSON(),
        });
    const sqsEndpoint = link("JobsSqsEndpoint", "sqs", publish, [apiRole.roleArn, workerRole.roleArn]);
    const sesEndpoint = link("JobsSesEndpoint", "email", sendEmail, [workerRole.roleArn]);
    const worker = new Function(stack, "JobsWorker", {
        functionName: workerName,
        runtime: Runtime.NODEJS_24_X,
        architecture: Architecture.X86_64,
        handler: "dist/job-worker.handler",
        code: productionWorkerZip
            ? Code.fromAsset(productionWorkerZip)
            : Code.fromBucket(Bucket.fromBucketName(stack, "DeployedWorkerAssets",
                "cdk-hnb659fds-assets-718468742783-us-east-1"), workerAssetKey),
        memorySize: 1536,
        timeout,
        ephemeralStorageSize: Size.mebibytes(512),
        environment: {
            ...environment,
            SQS_JOB_QUEUE_URL: queue.queueUrl,
            EMAIL_PROVIDER: "ses",
            EMAIL_FROM: sender,
            EMAIL_FROM_NAME: "Zep docx",
            SES_CONFIGURATION_SET: "my-first-configuration-set",
            LOCAL_DOCUMENT_EMAIL_RECIPIENTS: localDocumentEmailRecipients.join(","),
        },
        role: workerRole,
        logGroup: logs,
    });
    const workerResource = worker.node.defaultChild as CfnFunction;
    // Carry forward the deployed artifact's CloudFormation provenance.
    if (!productionWorkerZip) {
        workerResource.addMetadata("aws:asset:path", `asset.${workerAssetKey}`);
        workerResource.addMetadata("aws:asset:is-bundled", false);
        workerResource.addMetadata("aws:asset:property", "Code");
    }
    workerResource.vpcConfig = {
        securityGroupIds: [database.applicationSecurityGroupId],
        subnetIds: database.subnetIds,
        ipv6AllowedForDualStack: false,
    };
    worker.node.addDependency(sqsEndpoint, sesEndpoint);
    new CfnEventSourceMapping(stack, "JobsEventSource", {
        eventSourceArn: queue.queueArn,
        functionName: worker.functionArn,
        batchSize: 1,
        scalingConfig: { maximumConcurrency: 2 },
        functionResponseTypes: ["ReportBatchItemFailures"],
    });
    new Rule(stack, "JobsReconcileSchedule", {
        ruleName: "zep-docx-prod-jobs-reconcile",
        schedule: Schedule.rate(Duration.minutes(1)),
        targets: [new LambdaFunction(worker, {
            event: RuleTargetInput.fromObject({ action: "reconcile" }),
            maxEventAge: Duration.minutes(2),
            retryAttempts: 0,
        })],
    });

    return { queueUrl: queue.queueUrl, sqsEndpoint, worker, workerRole, workerStorage, apiPublish: publish };
}
