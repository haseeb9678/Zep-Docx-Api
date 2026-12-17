# Zep Docx development API infrastructure

This CDK project lives in the backend Git repository. `ZepDocxDevApiStack` targets `us-east-1`. The stack defines an x86_64 Node.js 24 Lambda, an HTTP API with a `$default` stage and payload format 2.0, and two 14-day CloudWatch log groups. Both the Lambda and its HTTP integration have a 29-second timeout. The Lambda uses 1024 MiB of memory, 512 MiB of ephemeral storage, and a dedicated role. The initial reserved concurrency is two. Set it with `reservedConcurrency` after checking database headroom for the API, workers, and any overlapping deployments. The app uses one pool connection per execution environment.

API Gateway forwards the homepage, GraphQL, health, OAuth, and versioned public REST routes. Paths outside this list receive a Gateway 404. The stage has no catch-all route, so the internal QStash callbacks and legacy cron endpoint never reach this Lambda through the gateway. Express handles credentialed CORS, request validation, and authentication for the forwarded routes. Gateway access logs record the Gateway request ID, route key, status, and latency. They omit raw paths, query strings, headers, and bodies.

## Build and synthesize

1. From the backend Git root, run `bash scripts/package-lambda.sh` on the pinned x86_64 Amazon Linux 2023 SAM image in `.github/workflows/deploy-development.yml`. The script validates and generates Prisma, compiles the handler, tests native Argon2 and REST health, verifies fonts and ZIP integrity, and enforces the 250 MiB uncompressed limit. The default output is `dist/zep-docx-lambda.zip`.
2. In `aws/`, run `npm ci`, `npm run typecheck`, and `npm test`. The CDK assertions use an empty ZIP fixture.
3. Synthesize with the verified ZIP and isolated development HTTPS origins. `lambdaZip` is optional when using the packaging script's default output.

```bash
npm run synth -- --no-lookups \
  -c frontendOrigin=https://frontend.dev.example.test \
  -c workerOrigin=https://worker.dev.example.test \
  -c reservedConcurrency=2
```

The cloud assembly uses CDK file asset staging. Publish application assets only during an approved Phase 6 deployment. Use the fixture exclusively for local synthesis.

## Development configuration

Use an existing Secrets Manager secret named `zep-docx/dev/api` in the target account and region. Its JSON keys are `DATABASE_URL`, `JWT_SECRET`, `INVITATION_ENCRYPTION_KEY`, `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY`, and `QSTASH_NEXT_SIGNING_KEY`. Use only the isolated development database and QStash configuration. The JWT secret must be 128 hexadecimal characters and the invitation encryption key must be 64 hexadecimal characters. Keep those keys consistent across the dev API and worker when their workflows require it.

CloudFormation resolves versionless references when it updates the function configuration. The synthesized template and GitHub build receive only references. Lambda receives the resolved settings at startup, so the existing import-time validation remains in charge and no runtime secret reader is required. Limit access to Lambda configuration and environment inspection. A secret-only rotation does not refresh Lambda automatically. Couple rotation to a function configuration update and verify warm execution environments and database connections afterward.

Before deployment, run the preflight below using a profile authorized to read the development secret. It resolves the synthesized environment in memory, runs the backend environment validator, and reports only the UTF-8 byte count and validation result. The limit is 4 KiB. Use the default Secrets Manager key (`aws/secretsmanager`), or obtain approval for a key-scoped `kms:Decrypt` grant if a customer-managed key is required.

`frontendOrigin` supplies the Express CORS default. Use same-site HTTPS hostnames for browser session testing with the existing SameSite default. `workerOrigin` must be an isolated worker deployment pointing to the same development database and dev QStash settings. Keep the dev reconciliation schedule at that worker host and submit only isolated test jobs. This foundation disables direct email, object storage, and optional OAuth provider configuration on the API. Those integrations need separate development settings before their live flows can be exercised. Use a reachable development PostgreSQL endpoint for this non-VPC stack.

## GitHub environment setup

In repository `haseeb9678/Zep-Docx-Api`, configure **Settings → Environments → development** with `haseeb9678` as the sole **Required reviewer**. Leave **Prevent self-review** unchecked and **Allow administrators to bypass configured protection rules** unchecked. Under **Selected branches and tags**, allow only the **Branch** rule `main`. The owner manually dispatches the workflow and then approves the pending `development` job through **Review deployments**. [GitHub environment protection](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)

Set these environment variables under `development`.

| Variable | Value |
| --- | --- |
| `DEV_AWS_ROLE_ARN` | `arn:aws:iam::718468742783:role/ZepDocx-GitHubDevDeploy` |
| `DEV_FRONTEND_ORIGIN` | Exact isolated development frontend HTTPS origin |
| `DEV_WORKER_ORIGIN` | Exact isolated worker HTTPS origin |
| `DEV_PHASE6_READY` | `false` until the preflight passes for the release |

From the backend root, verify the saved GitHub settings before activating or restoring the role's exact repository and environment trust. Its only permissions are the two scoped assumptions in `aws/iam/github-dev-assume-bootstrap.json`. The workflow runs the same GitHub protection check before AWS authentication.

```bash
node aws/scripts/check-dev-github.mjs && \
aws iam update-assume-role-policy --profile zep-docx-dev --region us-east-1 \
  --role-name ZepDocx-GitHubDevDeploy \
  --policy-document file://aws/iam/github-dev-trust.json
```

## Phase 5 authentication test

GitHub includes the immutable owner and repository IDs in this repository's OIDC subject. For an STS denial, compare the CloudTrail event's federated principal with the exact audience and subject in `aws/iam/github-dev-trust.json`.

Once the workflow is on `main`, open **Actions → Verify development AWS OIDC → Run workflow**, select `main`, and approve the pending `development` job as `haseeb9678`. Keep `DEV_PHASE6_READY=false`. The test needs only `DEV_AWS_ROLE_ARN` from the environment. Its 15-minute session is limited to STS caller identity, and the workflow checks the account and exact assumed-role session ARN.

## Phase 6 preflight and release

1. Run `node aws/scripts/check-dev-github.mjs` from the backend Git root and confirm a passing Server CI run for the release commit on `main`. Prepare a reachable TLS-enabled development PostgreSQL database and a development-only application database user. Confirm the database already has the matching schema using the approved Phase 6 database process. Check that the separate worker uses the same development database and QStash settings. Keep reconciliation and callbacks on that worker and verify that it accepts signed development QStash deliveries.
2. Verify `CDKToolkit` and `/cdk-bootstrap/hnb659fds/version` in account `718468742783`, `us-east-1`. Run `aws lambda get-account-settings --profile zep-docx-dev --region us-east-1 --query AccountLimit.UnreservedConcurrentExecutions`. Obtain at least 102 unreserved slots for the reservation of two. The Phase 5 check returned 10. If `AWSServiceRoleForAPIGateway` is absent, have an AWS administrator create it once with `aws iam create-service-linked-role --aws-service-name ops.apigateway.amazonaws.com --profile zep-docx-dev --region us-east-1`. [Lambda reserved concurrency](https://docs.aws.amazon.com/lambda/latest/dg/configuration-concurrency.html) · [API Gateway service-linked role](https://docs.aws.amazon.com/apigateway/latest/developerguide/using-service-linked-roles.html)
3. On `main`, manually run **Build development Lambda ZIP** with `DEV_PHASE6_READY=false`. Record the run ID and ZIP SHA-256 from the build summary. Download and extract its GitHub artifact, verify the ZIP digest, and synthesize with that ZIP and the actual development origins. The PR build checks packaging. Deployment accepts only a successful manual main build for the same commit. Create `zep-docx/dev/api` with the settings above and run the environment preflight on the synthesized template from a workstation with the backend built.

   ```bash
   node aws/scripts/check-dev-environment.mjs \
     aws/cdk.out/ZepDocxDevApiStack.template.json zep-docx-dev
   ```

4. After preflight and explicit deployment approval, set `DEV_PHASE6_READY=true`. Dispatch **Deploy development API** on `main` with the reviewed `build_run_id`, `zip_sha256` and `phase6_ready=true`. Approve the `development` job as `haseeb9678`. The job checks build provenance and the reviewed digest before authenticating to AWS, diffing, deploying and checking health. If the artifact expires or main changes, build again and review the new artifact.
5. After deployment, verify browser sessions and CORS from the development frontend, rejection of internal callback paths through the gateway, and one development job through the separate worker. Retain the approved assembly and ZIP or archive their release inputs for rollback.

## Future production approval

Production requires a separate protected environment and OIDC role, an independent required reviewer, **Prevent self-review** enabled, and administrator bypass disabled. The production reviewer must be different from the person who dispatches the deployment.

## Estimated cost and rollback

At 100,000 requests per month, 300 ms average billed Lambda duration at 1 GiB, and 0.25 GB of logs ingested, the first-tier on-demand estimate before free allowances is about **$0.75/month** for API Gateway, Lambda, and log ingestion. Add about **$0.40/month** for a separately billed development secret plus small charges for log retention, secret reads on deployment, and bootstrap asset storage. Three retained 64 MiB ZIPs are roughly 0.19 GiB of asset storage. These assumptions exclude data transfer and the existing database, worker, storage, and provider charges. [API Gateway pricing](https://aws.amazon.com/api-gateway/pricing/) · [Lambda pricing](https://aws.amazon.com/lambda/pricing/) · [CloudWatch pricing](https://aws.amazon.com/cloudwatch/pricing/) · [Secrets Manager pricing](https://aws.amazon.com/secrets-manager/pricing/) · [S3 pricing](https://aws.amazon.com/s3/pricing/)

After a failed update, confirm CloudFormation rollback status. After a successful update with a regression, restore the previous verified assembly and its staged ZIP under the same release approval. From `aws/`, use an authorized operator profile and the previous assembly directory.

```bash
npx --no-install cdk diff ZepDocxDevApiStack --app "$PREVIOUS_ASSEMBLY" \
  --method=change-set --profile zep-docx-dev
npx --no-install cdk deploy ZepDocxDevApiStack --app "$PREVIOUS_ASSEMBLY" \
  --profile zep-docx-dev --outputs-file rollback-outputs.json
bash scripts/check-dev-api.sh rollback-outputs.json
```

Direct traffic back to the prior endpoint if needed. Coordinate secret and database compatibility separately. Stack deletion retains the two named log groups with 14-day event retention.
