# Zep Docx development Lambda smoke test

`ZepDocxDevApiStack` deploys a Node.js 24 x86_64 Lambda in `us-east-1` with 1024 MiB memory, a 29-second timeout, `DB_POOL_MAX=1`, no reserved concurrency, and an HTTP API throttled to 2 requests/second with burst 2. Only `GET /health`, `GET /health/db`, and `POST /graphql` reach Lambda. The Lambda-specific Express app does not initialize the job runtime. GraphQL accepts only `{ health { success } }`; it rejects mutations, batching, and all other operations. Other paths return 404. The database check requires a bearer token and returns only connectivity status from `SELECT 1`.

The existing Vercel and standalone Express app are unchanged. This smoke-test app disables email and storage, does not expose write-capable application routes, and performs no migrations or startup writes. It temporarily connects to the existing Neon database only after the database owner authorizes the pooled URL and credentials. Do not use production credentials without that authorization. Keep the database role read-only if the owner authorizes that option. Prisma migration baseline work is deferred to RDS integration.

## Synthesize and test

From `aws/`, use the verified ZIP path for synthesis. Do not publish CDK assets until deployment is approved.

```bash
npm ci
npm test
npm run synth -- --no-lookups -c "lambdaZip=../dist/zep-docx-lambda.zip"
```

Run the backend focused test with `npm test -- src/lambda-app.test.ts` from the backend root. The Linux release ZIP must be built on `main` using **Build development Lambda ZIP**. Deployment verifies the build run, commit, artifact name, and reviewed SHA-256 before CDK synthesis and deployment.

## Development secret and preflight

Use the existing Secrets Manager secret `zep-docx/dev/api` in account `718468742783`, region `us-east-1`, with JSON fields:

- `DATABASE_URL`: authorized pooled Neon URL, with `connection_limit=1` (do not run Prisma migrations).
- `JWT_SECRET`: fresh 128-character hexadecimal key.
- `INVITATION_ENCRYPTION_KEY`: fresh 64-character hexadecimal key.
- `DB_HEALTH_TOKEN`: fresh random bearer token for the read-only connectivity probe.

Generate the three application/probe keys with a cryptographic random generator and enter the secret through an authenticated local AWS session; never put values in chat, shell history, build logs, or Git. Do not reuse production JWT or invitation keys. No QStash fields are required. If database owner authorization or secure URL access is unavailable, stop before setting readiness and request that input.

After the secret is authorized and populated, build the backend and synthesize the reviewed Linux ZIP. Run from the backend root with the approved AWS profile:

```bash
node aws/scripts/check-dev-github.mjs
node aws/scripts/check-dev-environment.mjs aws/cdk.out/ZepDocxDevApiStack.template.json zep-docx-dev
```

The preflight verifies account, required secret fields and formats, application environment validation, restricted Lambda settings, and the 4 KiB environment limit. Keep the GitHub environment variable `DEV_PHASE6_READY=false` until it passes.

## Deployment and verification

After the code changes are merged to `main`, manually build one Linux ZIP and record its run ID, commit SHA, artifact ID, seven-day retention, and checksum. Run preflight against that release's synthesized template. Review the CDK diff and approve the deployment explicitly before setting `DEV_PHASE6_READY=true`. Manually dispatch **Deploy development API** on `main` with the matching build run ID and SHA-256, then approve the `development` environment. The workflow deploys `ZepDocxDevApiStack`, checks REST/GraphQL health, verifies that application routes and mutations are blocked, and uses the secret probe token to verify `SELECT 1`. It never runs migrations.

The workflow prints the API Gateway HTTPS URL in the deployment outputs. A Postman collection can use:

- `GET {{apiUrl}}/health`
- `POST {{apiUrl}}/graphql` with `Content-Type: application/json` and body `{"query":"{ health { success } }"}`
- `GET {{apiUrl}}/health/db` with `Authorization: Bearer {{dbHealthToken}}`

Do not store the probe token in a shared collection. Also verify the existing Vercel health endpoint remains healthy. Review Lambda and API Gateway CloudWatch logs and Lambda duration/memory metrics after smoke tests. Reset `DEV_PHASE6_READY=false` after deployment verification. No Lambda or API Gateway resources should be created before the deployment approval.

## Remaining manual actions

1. Obtain database owner authorization for temporary access to the existing pooled Neon database and for the exact secret entry method. Do not use production credentials without it.
2. Populate or update `zep-docx/dev/api` securely with the four fields above; generate fresh keys locally.
3. Run the focused tests, CDK assertions/synthesis, and preflight after the changes are on `main`; confirm `DEV_PHASE6_READY` stays false.
4. Review the synthesized diff and release provenance, then provide one explicit approval for deployment. Only then activate readiness and dispatch the approved deployment workflow.
5. After the smoke test, reset readiness and proceed to the dedicated RDS integration/migration-baseline phase.

Independent approval by a reviewer other than the deployer remains a future production requirement. Production also needs its own protected environment and exact OIDC trust.
