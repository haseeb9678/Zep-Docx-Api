# Phase 7 — Secrets Manager and IAM review

**Status:** Phase 7 complete on 2026-12-17. The approved IAM refinement is live in AWS account `718468742783` and region `us-east-1`. Verification used the existing deployment and `main` commit `a573f2e9242ebef9629e0c1fd0f684a1d27d4499`. `DEV_PHASE6_READY=false`.

## Repository and CI synchronization

- PR #7 is merged. Its post-merge Server CI run `50068455320` passed.
- Local `main` was fast-forwarded from `origin/main` to the merge commit; no local work was discarded.
- The development GitHub readiness variable is `false`.

## IAM roles, trust, and boundaries

| Role | Trust / permissions | Finding |
|---|---|---|
| `ZepDocx-GitHubDevDeploy` | Exact GitHub OIDC provider, audience `sts.amazonaws.com`, immutable subject `repo:haseeb9678@194100218/Zep-Docx-Api@1477998675:environment:development`; one inline policy permits `sts:AssumeRole` only on the CDK deploy and file-publishing roles. | No direct Secrets Manager or Lambda configuration access. IAM simulation returned `implicitDeny` for `secretsmanager:GetSecretValue` on `zep-docx/dev/api` and `lambda:GetFunctionConfiguration` on the development function. |
| `cdk-hnb659fds-deploy-role-718468742783-us-east-1` | Account-root trust constrained by the account's identity policies. The inline policy scopes stack operations to `ZepDocxDevApiStack`, with named bootstrap and CDK change-set reads. | `AWSCloudFormationReadOnlyAccess` is detached. The role can pass the named execution role to CloudFormation. |
| `cdk-hnb659fds-file-publishing-role-718468742783-us-east-1` | Account-root trust; file publishing is limited to the account's CDK asset bucket and its objects, with KMS actions for the bootstrap asset path. | Bootstrap asset publisher, separate from application runtime. |
| `cdk-hnb659fds-cfn-exec-role-718468742783-us-east-1` | Trusted by `cloudformation.amazonaws.com`. `ZepDocx-CDKExecutionPolicy` v5 is active. | Secret read is scoped to the development secret. API Gateway management is scoped to the current API, with the existing regional stage-tag exception. |
| `ZepDocxDevApiStack-ApiExecutionRole` | Trusted by Lambda; inline policy allows only log stream creation and log writes. Permissions boundary `ZepDocx-DevLambdaBoundary` v1 allows those same log actions only for the function log group. | No direct Secrets Manager, S3, SQS, EventBridge, or RDS control-plane permissions. |

### Original least-privilege finding

In v4, `ManageRegionalHttpApi` granted `apigateway:GET`, `POST`, `PUT`, `PATCH`, and `DELETE` on `arn:aws:apigateway:us-east-1::/apis/*` and the API Gateway tags path. IAM simulation allowed API deletion against both the deployed API and an unrelated API ARN.

The OIDC role uses the CDK deployment role to ask CloudFormation to operate with its service role. The original combination let deployment operations affect unrelated APIs in the account. The approved refinement below narrows both roles.

The original deploy role also had cross-account S3 and KMS artifact statements. The current workflow uses the account's own bootstrap bucket, and the refinement removed both statements from the deploy role. The separate file-publishing role retains its existing bucket scope.

The regional CloudFormation stage provider required `apigateway:TagResource` to deploy Phase 6. Version v5 retains the v4 `AllowStageTagOnCreate` statement on `/apis/*/stages` in `us-east-1`. Principal simulation allows this literal action on both the development stage collection and an unrelated stage collection. Access Analyzer reports `INVALID_ACTION` for the same action. The ordinary `POST` stage operation is denied on the unrelated API.

`ManageGatewayLogDelivery` and `ReadRegionalLogIndexPolicies` use `Resource: "*"` with a `us-east-1` region condition. Review the regional log-delivery write scope when changing the API logging design.

## Secrets Manager and CloudFormation resolution

- Secret: `zep-docx/dev/api`; default AWS-managed Secrets Manager KMS key; no explicit secret resource policy; automatic rotation is not enabled. Current and previous version stages are present. No values were retrieved or written to this report.
- The CloudFormation execution role's `ReadDevelopmentSecrets` statement grants `GetSecretValue` and `DescribeSecret` only on this secret ARN. IAM simulation allows that read for CloudFormation and denies it for the GitHub OIDC and Lambda runtime roles.
- CDK uses versionless Secrets Manager dynamic references for `DATABASE_URL`, `JWT_SECRET`, `INVITATION_ENCRYPTION_KEY`, and `DB_HEALTH_TOKEN` in the Lambda environment. CloudFormation resolves `AWSCURRENT` when it creates or updates the resource. The template/reference does not automatically refresh the Lambda when only the secret value changes; a resource update is needed. AWS documents that resolved values can appear in the consuming service, so the resolved credentials exist in Lambda configuration even though they are not stored in the template. Lambda encrypts environment variables at rest with an AWS-managed key by default; keep `lambda:GetFunctionConfiguration` narrowly restricted.
- The GitHub workflow's public smoke check no longer reads Secrets Manager. The authenticated read-only `SELECT 1` check remains a separate manual verification. No GitHub direct secret permission is needed.

References: [CloudFormation Secrets Manager dynamic references](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/dynamic-references-secretsmanager.html), [Lambda environment variables](https://docs.aws.amazon.com/lambda/latest/dg/configuration-envvars.html), [Lambda environment variable encryption](https://docs.aws.amazon.com/lambda/latest/dg/configuration-envvars-encryption.html), and [API Gateway v2 IAM actions and resource tags](https://docs.aws.amazon.com/service-authorization/latest/reference/list_apigatewayv2.html).

## Rotation and exposure recommendations

The current development configuration is temporary and has no automatic rotation. For any secret change, update Secrets Manager through an authorized channel and then explicitly update the Lambda configuration/stack before expecting the running function to use the new `AWSCURRENT` value. Never print secret values in workflow logs.

For production, create separate environment credentials and a separate production deployment role after the production architecture is approved. Prefer runtime retrieval of database credentials from Secrets Manager with a bounded cache and exact-secret `GetSecretValue` permission; coordinate credential rotation with connection-pool refresh. Keep JWT and completion-link signing keys versioned: the application currently reads one `JWT_SECRET` and one `INVITATION_ENCRYPTION_KEY`, so changing either immediately invalidates previously issued JWTs or outstanding completion links. Add an explicit overlap/key-ID strategy before automatic key rotation. Use automatic Secrets Manager rotation for RDS database credentials only after the rotation workflow and consumer refresh behavior are tested. A customer-managed KMS key is optional for additional ownership/audit controls; the current AWS-managed key is not itself a gap.

## Future IAM permissions — no grants made

- **RDS:** for direct PostgreSQL connections, do not grant `rds:*`; use the RDS security group/network path and the exact database secret. If IAM database authentication is selected, grant only `rds-db:connect` for the exact DB resource ID and database user. Keep RDS provisioning permissions in the deployment role, not the Lambda runtime role.
- **S3:** when document storage is enabled, scope object operations to the specific environment bucket and application prefix; add bucket-list permissions only with a matching prefix condition and KMS access only for the selected key.
- **SQS:** grant only the queue operations the worker uses (`SendMessage`, receive/delete/change visibility, and queue attributes) on named environment queues. Keep queue creation and event-source mapping in deployment permissions.
- **EventBridge:** grant runtime `events:PutEvents` only to a named bus if the application emits events. Scope rule/target management to named development rules in the deployment role. No event permissions are needed while background processing is disabled.

## Applied changes and verification

- The live v5 execution policy and deploy inline policy match the approved files. Live v4 matches the captured rollback baseline, and the original inline policy is preserved in the repository. The saved replacement inline document was verified before detaching `AWSCloudFormationReadOnlyAccess`. Principal simulation confirmed effective scoped reads after detachment.
- IAM principal simulations allowed the scoped development API and stack operations, including rollback authorization, bootstrap reads and asset publishing. They denied the tested unrelated API reads, updates, deletes, route and stage creation, and tag endpoint operations, along with unrelated CloudFormation operations and foreign S3/KMS artifact operations. The preserved stage-tag action is the exception documented above.
- A live CDK diff created a temporary, non-executed change set using the scoped deploy role and the existing verified assembly. It reported zero stack differences. The diff checks change-set compatibility for the current stack. Simulation covers write and rollback authorization.
- AWS REST health, AWS GraphQL health and Vercel REST health all returned HTTP 200 with successful health payloads. The development readiness variable was rechecked and remains `false`. The approved policies remain active.

Replacing the entire HTTP API still needs a maintenance plan because its new API ID is unknown before creation. The [policy documents and rollback procedure](iam/phase7/README.md) explain the remaining stage-tag and replacement constraints.

## Phase 11 — Amazon RDS integration

Read-only inventory found a private PostgreSQL 18.3 instance in `us-east-1` with status `available`, port `5432`, and CA `rds-ca-rsa2048-g1`. Confirm it is the intended development target before configuring Lambda.

1. Plan Lambda subnet placement, security-group access to PostgreSQL, permissions for Lambda-managed network interfaces, and the connection budget. Verify PostgreSQL server identity against the RDS CA. Use a dedicated least-privilege runtime database role and start with `DB_POOL_MAX=1`. [Lambda and RDS connectivity](https://docs.aws.amazon.com/lambda/latest/dg/services-rds.html) · [RDS PostgreSQL TLS](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/ssl-certificate-rotation-postgresql.html)
2. Verify the full Prisma migration chain and custom SQL on disposable PostgreSQL, including the existing migration-order repair. Preserve applied migration history. Decide whether development data needs copying and document restore and rollback before requesting approval for target schema changes.
3. Switch only the development Lambda database connection in a separately approved change. Keep the existing JWT and invitation keys. Confirm the protected `/health/db` `SELECT 1` succeeds against the intended RDS database before opening application routes. Keep the prior connection available for rollback before enabling writes. Once RDS accepts writes, reconcile them before switching databases.
4. Retain custom JWT authentication. Enable signup and login first, then token refresh, logout and session revocation. Verify JWT and cookie behavior at each step. Enable core APIs in small groups and check tenant authorization, persistence and signing evidence before widening traffic.
