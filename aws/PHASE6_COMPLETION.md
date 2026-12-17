# Phase 6 completion report

**Status:** Development Lambda deployed and live smoke-tested on 2026-12-17. `DEV_PHASE6_READY` is `false`.

## Release and endpoint

- AWS account/region: `718468742783` / `us-east-1`
- CloudFormation stack: `ZepDocxDevApiStack` (`CREATE_COMPLETE`)
- API Gateway URL: <https://5q3prtfti4.execute-api.us-east-1.amazonaws.com>
- Lambda: `zep-docx-dev-api`, Node.js 24, x86_64, 1024 MB, 29-second timeout, no reserved concurrency
- API Gateway: `$default` stage; 2 requests/second, burst 2
- Release: main commit `39c72ac03220b7c3ee582360b4d21e0ded280e1c`; Build run `50050248901`; artifact `17116460906`; SHA-256 `bf6632fb66d26870ef070d0ab2dab729769cec8218c8075e7d3e0e8eddfce5b7`

## Resources

The stack created one HTTP API and `$default` stage, one Lambda integration, three routes (`GET /health`, `GET /health/db`, `POST /graphql`), the Lambda function and execution role, three Lambda invoke permissions, and two CloudWatch log groups. Log retention is 14 days. No additional database, worker, QStash, Vercel, or AWS service was provisioned.

## Live verification

| Check | Result |
|---|---|
| REST `GET /health` | HTTP 200; success, timestamp, and uptime present |
| GraphQL `{ health { success } }` | HTTP 200; success true |
| Protected `GET /health/db` with authorized bearer token | HTTP 200; read-only `SELECT 1` succeeded |
| Database probe without token | HTTP 401 |
| GraphQL mutation | HTTP 403 |
| GraphQL batch | HTTP 403 |
| Unrelated GraphQL query | HTTP 403 |
| Application REST route `/api/v1/envelopes` | HTTP 404 |
| Existing Vercel `/health` via Node HTTPS client | HTTP 200; Vercel configuration unchanged |

The authenticated database check was performed manually with the authorized local `zep-docx-dev` profile. The GitHub deployment role does not have `secretsmanager:GetSecretValue`, and that permission was not added. The earlier deployment workflow run `50064437320` completed CloudFormation successfully but was marked failed because its old smoke-check helper attempted to retrieve `DB_HEALTH_TOKEN` from Secrets Manager. The helper is being corrected to automate public health and route-protection checks only; database connectivity remains a separately authorized manual check.

## Lambda and API observations

- CloudWatch recorded 12 Lambda `REPORT` records and zero Lambda errors in the observed test window.
- One cold start had `Init Duration` 2,445.91 ms.
- Eleven warm reports averaged 205.01 ms handler duration; maximum was 1,513.84 ms.
- Maximum reported memory use was 338 MB of 1,024 MB.
- API Gateway access logs recorded the health and blocked-operation responses.

These are smoke-test observations, not a load test or a service-level latency guarantee.

## Stage-tag IAM discrepancy

CloudFormation's regional `AWS::ApiGatewayV2::Stage` provider schema lists `apigateway:TagResource` for the create handler. CloudTrail and the failed `CreateStage` event confirmed runtime authorization on the stage collection ARN. Access Analyzer reported `INVALID_ACTION` for the literal action, but IAM accepted the approved statement through `CreatePolicyVersion` as `ZepDocx-CDKExecutionPolicy` version `v4`:

```json
{
  "Sid": "AllowStageTagOnCreate",
  "Effect": "Allow",
  "Action": "apigateway:TagResource",
  "Resource": "arn:aws:apigateway:us-east-1::/apis/*/stages",
  "Condition": { "StringEquals": { "aws:RequestedRegion": "us-east-1" } }
}
```

Version `v3` remains available for rollback. The policy is attached only to the existing CloudFormation execution role. No wildcard service action or administrator permission was added.

## Cost and deferred work

The smoke-test traffic is estimated below $0.01, excluding the existing Neon database and stored CDK release asset. At the observed roughly 167 ms CloudWatch duration, a rough on-demand estimate is about $4 per million requests before data transfer, log ingestion, and any applicable free tier. Current rates depend on usage and account eligibility; see [Lambda pricing](https://aws.amazon.com/lambda/pricing/), [API Gateway pricing](https://aws.amazon.com/api-gateway/pricing/), and [CloudWatch pricing](https://aws.amazon.com/cloudwatch/pricing/).

Neon is temporary. Do not run migrations or schema pushes; Prisma baseline and database migration work remain deferred to the dedicated RDS integration phase. Independent reviewer approval, a separate protected environment, and exact OIDC trust are production requirements.
