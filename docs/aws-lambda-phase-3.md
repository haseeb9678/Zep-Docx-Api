# AWS Lambda packaging and compatibility

## Build

Run the command below from the backend directory on x86_64 Amazon Linux 2023 with Node.js 24, npm, zip, and unzip.

```bash
bash scripts/package-lambda.sh
```

The output is `dist/zep-docx-lambda.zip`. An optional first argument sets a different output path. The script builds from the lockfile in a temporary directory, validates and generates Prisma with `prisma7.config.ts` and an inert local database URL, compiles TypeScript, then installs production dependencies without the optional Prisma CLI peer. It tests Argon2 and invokes Lambda health on the target platform before creating the ZIP with the generated client and `assets/fonts`. It checks the ZIP integrity and uncompressed size before publishing the output.

For a container build, use an approved x86_64 Node.js 24 Amazon Linux 2023 build image pinned by digest. Mount the backend source read-only and provide a writable directory for the output. Keep environment files and build credentials out of the package.

## Runtime

Use handler `dist/lambda.handler` with API Gateway HTTP API payload format 2.0. Continue to use `npm run dev` and `npm start` locally. Vercel still uses its existing Express export and build. During Phase 3, keep QStash publishing and reconciliation pointed at the existing worker origin.

Use the existing production validation, browser origin allowlists, cookie attributes, and trusted OAuth redirects. Leave Express CORS in charge of application responses. For a direct HTTP API integration, the adapter supplies Gateway's source IP as the socket address, so start with the existing zero proxy hops outside Vercel and verify it on the deployed topology.

## Configuration for Phase 4

Lambda's configured environment has a 4 KiB aggregate budget. Measure the combined byte length of deployment keys and values in the secret-owning environment and report only the total. The app permits signing consent text up to 20,000 characters. That value alone can exceed the budget. Long origin lists, connection URLs, and provider credentials can also exceed it in combination. No production values were read for this phase.

If the complete configuration fits and planned deployment updates can handle secret rotation, use references to existing Secrets Manager resources and refresh the function configuration when those values rotate. Otherwise, deploy only non-secret settings and secret references as function configuration. Use a narrowly scoped execution role to retrieve the secret bundle once per execution environment, populate the validated settings, and dynamically import the app after bootstrap. Define how warm environments and database pools refresh following rotation. Keep this bootstrap Lambda-specific so the standalone and Vercel entry points retain their existing behavior. Use the SES execution role credential chain on Lambda when SES is enabled.

## Production checks and rollback

- Stage the verified Linux ZIP in CDK and configure an HTTP API v2 integration, CloudWatch retention, and OIDC deployment permissions. Smoke-test browser cookies and OAuth with the real hostname and confirm the existing database, object store, QStash publisher, and email provider are reachable. Add private networking only if required by the database endpoint.
- Measure download grants, maximum-size synchronous upload confirmation, and ordinary GraphQL operations against HTTP API's 30-second integration deadline. Keep long PDF, email, and reconciliation callbacks on their existing host. Keep the current signing leases and durable acknowledgments.
- Size reserved concurrency and the existing per-environment connection pool against the database connection budget. Define how existing per-instance request and auth rate limits will be enforced under horizontal scale.
- In local Lambda fixtures the adapter can cause Pino to label completed synthetic responses as `request aborted`. Use Gateway status and latency for transport alerts and verify the log classification in staging.
- Phase 3 changes only backend dependencies, the Lambda entry point, its tests, and packaging documentation and tooling. Roll back by reverting those changes together. After any future cutover, route HTTP traffic back to the prior Vercel endpoint and retain the same database and QStash reconciliation state.
