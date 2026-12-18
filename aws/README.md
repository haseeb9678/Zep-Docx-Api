# Zep Docx AWS development runbook

`ZepDocxDevApiStack` runs `zep-docx-dev-api` on Node.js 24 x86_64 in `us-east-1`, with 1024 MiB memory, a 29-second timeout, and `DB_POOL_MAX=1`. HTTP API `5q3prtfti4` exposes only `GET /health`, `GET /health/db`, and `POST /graphql` at 2 requests/second with burst 2. GraphQL accepts only `{ health { success } }`. The protected database probe requires a bearer token. Email, storage and application writes stay disabled. Stage 02 changes the database for this Lambda. Vercel keeps its current connection, and existing custom JWT authentication and application routes are enabled separately in Stage 03.

## Stage 02 preparation

The target is the existing private `zep-docx-production` PostgreSQL instance and `zep_docx` database in account `718468742783`. The reviewed subnets span two Availability Zones. Their route table has an internet gateway route, while Lambda and VPC CloudShell receive private addresses and use the local route for PostgreSQL. [Reviewed RDS configuration](rds/development.json) · [Lambda VPC guidance](https://docs.aws.amazon.com/lambda/latest/dg/configuration-vpc.html)

Keep the GitHub `development` variable `DEV_PHASE6_READY=false` through review and preflight. After consolidated approval:

1. Preserve the live stack template, known-good CDK assembly and ZIP, physical IDs, current IAM versions and application secret version IDs for rollback.
2. Create separate application and migration security groups in the existing VPC. Give each no inbound rules and outbound TCP 5432 only to `sg-00de21411d8d51ceb`. Replace legacy ingress rule `sgr-0dfb976f9804d64a7` on that RDS group with TCP 5432 from the two new groups. Verify these are the only RDS inbound rules and the instance remains private.
3. Add the [reviewed IAM boundary statement](rds/vpc-iam.json) in a new version of `ZepDocx-DevLambdaBoundary`, keeping v1 for rollback. Add the file's `cloudFormationInlinePolicy` as `Stage02InspectDevelopmentLambdaVpc` on `cdk-hnb659fds-cfn-exec-role-718468742783-us-east-1`. The Phase 7 managed policy stays at v5 with its five saved versions. The boundary permits the Lambda ENI lifecycle, and CDK adds the matching inline allow and a deny for requests made by the function code. Simulate ENI service-side allow, function-side and cross-region deny, and CloudFormation network reads. [Lambda VPC permissions](https://docs.aws.amazon.com/lambda/latest/dg/configuration-vpc.html)
4. Set GitHub development variable `DEV_RDS_APP_SECURITY_GROUP_ID` to the approved application group. On the reviewed `main` commit, manually run **Build development Lambda ZIP** and record the run, commit, both artifact IDs, and SHA-256 hashes for the release ZIP and migration archive. Artifacts expire after seven days.

## Private initialization

Create an operator-only VPC CloudShell environment in one reviewed subnet using only the migration security group. Stage the migration archive in the existing CDK bucket under an exact `stage02/<commit>/` key. Temporarily add an S3 gateway endpoint to the existing route table with a policy limited to the operator and that object, and allow TCP 443 from the migration group to regional S3 prefix list `pl-63a5400a`. Use a principal with CloudShell VPC permissions and access to the existing RDS-managed master secret. Download the archive in CloudShell and verify its SHA-256 against the build summary before extraction. [VPC CloudShell](https://docs.aws.amazon.com/cloudshell/latest/userguide/using-cshell-in-vpc.html) · [CloudShell IAM](https://docs.aws.amazon.com/cloudshell/latest/userguide/sec-auth-with-identities.html) · [S3 gateway endpoints](https://docs.aws.amazon.com/vpc/latest/privatelink/vpc-endpoints-s3.html)

Use the managed master login only for inspection and grants. Generate two different 32-byte hexadecimal passwords in an authorized password manager or Secrets Manager. In the extracted archive directory, verify the database is empty before creating roles. Stop for review if the target contains application objects or those roles exist.

```bash
set +x
read -r -p 'RDS bootstrap username: ' RDS_MASTER_USER
read -rs -p 'RDS bootstrap password: ' RDS_MASTER_PASSWORD; printf '\n'
RDS_MASTER_USER="$RDS_MASTER_USER" RDS_MASTER_PASSWORD="$RDS_MASTER_PASSWORD" \
  ./node aws/rds/initialize.mjs inspect
```

After the empty check passes, run the following in the same shell. The migration login owns the application schema objects and ledger. The runtime login gets connectivity only. Grant application object access in Stage 03.

```bash
read -rs -p 'New RDS migration password: ' RDS_MIGRATION_PASSWORD; printf '\n'
read -rs -p 'New RDS runtime password: ' RDS_RUNTIME_PASSWORD; printf '\n'
RDS_MASTER_USER="$RDS_MASTER_USER" RDS_MASTER_PASSWORD="$RDS_MASTER_PASSWORD" \
  RDS_MIGRATION_PASSWORD="$RDS_MIGRATION_PASSWORD" RDS_RUNTIME_PASSWORD="$RDS_RUNTIME_PASSWORD" \
  ./node aws/rds/initialize.mjs roles
unset RDS_MASTER_USER RDS_MASTER_PASSWORD
```

After role creation succeeds:

```bash
RDS_MIGRATION_PASSWORD="$RDS_MIGRATION_PASSWORD" ./node aws/rds/initialize.mjs baseline
RDS_RUNTIME_PASSWORD="$RDS_RUNTIME_PASSWORD" ./node aws/rds/initialize.mjs verify-runtime
unset RDS_MIGRATION_PASSWORD RDS_RUNTIME_PASSWORD
```

The fresh baseline replays the preserved SQL in one transaction, applying `20261204141826_phase_8_mig` after the finalization revision foreign key exists. It includes the historical constraints, indexes, triggers and functions. Prisma records the original migration names and checksums with `migrate resolve`. A matching database receipt allows the ledger step to resume after interruption. The initializer checks migration status and compares the result with the Prisma schema. Future deployments use the restricted migration login and `prisma migrate deploy --config prisma7.config.ts`. To author migrations with this history, generate the diff from a disposable database initialized with the baseline, then review and test the additive SQL on that fixture. Investigate a failed baseline before enabling deployment.

Remove the VPC CloudShell environment, staging object, temporary S3 endpoint and both temporary migration-group paths. Confirm the RDS security group has only the application rule and delete the migration group once its network interface is released. Reauthorize a dedicated migration group for future approved migration sessions.

## Secrets and deployment preflight

In the existing secret `zep-docx/dev/api`, add `RDS_DATABASE_URL` with the `zep_docx_runtime` username, URL-encoded password, verified RDS endpoint on port 5432, and `/zep_docx` path. The URL has no query options. The runtime supplies the bundled regional CA and verifies the server hostname. Preserve the existing `DATABASE_URL` as a rollback value and retain the current `JWT_SECRET`, `INVITATION_ENCRYPTION_KEY`, and `DB_HEALTH_TOKEN`. Store the migration password separately in operator-only `zep-docx/dev/rds-migration`. Enter secrets through authorized sessions and keep values out of shell history, logs, chat and Git. [RDS PostgreSQL TLS](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/PostgreSQL.Concepts.General.SSL.html)

Build the backend and validate Prisma with a local fixture URL. From `aws/`, test CDK and synthesize using the exact approved Linux ZIP and application group.

```bash
npm ci
npm test
npm run synth -- --no-lookups -c "lambdaZip=../dist/zep-docx-lambda.zip" \
  -c "rdsApplicationSecurityGroupId=$app_sg"
```

From the backend root, run the following with the approved AWS profile:

```bash
node aws/scripts/check-dev-github.mjs
node aws/scripts/check-dev-environment.mjs aws/cdk.out/ZepDocxDevApiStack.template.json zep-docx-dev
```

Preflight verifies the private RDS target, security-group rules, selected subnets, runtime URL and CA, restricted application settings, and Lambda's 4 KiB environment limit. Review the live non-executing CDK change-set diff. Expect only the existing Lambda's VPC, environment and release asset changes and its role's inline policy addition. Preserve the API and function identities.

## Deploy, verify and roll back

When preflight and diff review pass, set `DEV_PHASE6_READY=true` for the deployment window. Dispatch **Deploy development API** from `main` with the matching build run and ZIP SHA-256, and approve the GitHub `development` environment gate. The workflow checks REST and GraphQL health and route restrictions. Reset readiness to `false` after the workflow finishes.

Confirm the live template references `RDS_DATABASE_URL` and the approved VPC attachment. The protected probe then verifies the RDS connection because the pool requires the exact endpoint, runtime login and trusted CA. Check API ID `5q3prtfti4`, Lambda name `zep-docx-dev-api`, and the existing Vercel API health and published login page.

```bash
api='https://5q3prtfti4.execute-api.us-east-1.amazonaws.com'
db_token=$(aws secretsmanager get-secret-value --profile zep-docx-dev --region us-east-1 \
  --secret-id zep-docx/dev/api --query SecretString --output text | jq -er '.DB_HEALTH_TOKEN')
printf 'header = "Authorization: Bearer %s"\n' "$db_token" \
  | curl --fail --silent --show-error --config - "$api/health/db" | jq -e '.success == true'
unset db_token
```

On an automatic CloudFormation rollback, wait for `UPDATE_ROLLBACK_COMPLETE` and verify the original endpoints. If CloudFormation succeeds but the protected RDS probe fails, restore the preserved Stage 01 assembly and ZIP under the same stack using the approved operator. Verify the original Neon-backed probe and Vercel health. Keep ENI permissions until Lambda detaches and cleans up its interfaces, then restore the boundary's v1 default and remove the Stage 02 CloudFormation inline policy. Leave the RDS schema and migration evidence available for diagnosis. [Phase 6 baseline](PHASE6_COMPLETION.md) · [Phase 7 IAM review](PHASE7_COMPLETION.md)

## Costs and later connectivity

The extra migration secret is estimated at **$0.40/month**, plus API requests. The temporary S3 archive incurs request and storage charges. Existing Lambda and RDS charges continue, and cross-AZ database traffic can incur transfer charges. Security groups, VPC CloudShell and S3 gateway endpoints have no additional hourly charge. [Secrets Manager pricing](https://aws.amazon.com/secrets-manager/pricing/) · [CloudShell billing](https://docs.aws.amazon.com/cloudshell/latest/userguide/limits.html) · [VPC pricing](https://aws.amazon.com/vpc/pricing/)

Stage 02 uses CloudFormation secret resolution and PostgreSQL-only Lambda egress. Later stages can use a scoped S3 gateway endpoint for S3. Compare private endpoints with a separate egress-capable worker for SQS, SES and runtime Secrets Manager access. External OAuth requires outbound internet or a separate component with internet egress. Review and price the connectivity before enabling it.
