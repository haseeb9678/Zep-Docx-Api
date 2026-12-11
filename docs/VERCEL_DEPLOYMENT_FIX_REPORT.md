# Vercel Deployment Compatibility Report

## Summary

The backend now exports a Vercel-detectable Express application from `src/app.ts`. Apollo GraphQL initialization is lazy and cached once per warm instance; the standalone HTTP server remains a separate entry point. Helmet imports use explicit exports so Vercel's framework TypeScript analysis does not treat the middleware as a non-callable module namespace.

## Root cause: Helmet TS2349

`helmet@8.3.0` publishes conditional ESM/CJS entry points and declarations. The original default import compiled with local `tsc`, but the TypeScript pass in the Vercel Express build treated the import as `typeof import("helmet")`, which is a module namespace rather than a callable middleware value. The error was therefore an interop/type-resolution mismatch at the Express entry module, not a missing dependency or a Prisma error.

The earlier namespace workaround still called `helmet.default()`, so it left the failing callable expression in place. The global setup now composes Helmet's named middleware exports directly (CSP, COOP, CORP, Origin-Agent-Cluster, referrer policy, HSTS, and the X-* headers). This preserves Helmet's default behavior without calling its ambiguous default factory. Home and development health routes also use the named `contentSecurityPolicy` export. Helmet remains enabled; CSP policy has not been weakened.

The exact Vercel-specific checker was not run locally because this workspace has no Vercel CLI installation or linked `.vercel` project. A clean Node 24 TypeScript build passes with the corrected imports.

## Deployment architecture

Vercel's current [Express deployment guide](https://vercel.com/docs/frameworks/backend/express) detects an Express app exported from `src/app.ts` and serves it as one function. This repository now follows that path:

- `src/app.ts` is the exported Express app and includes REST, OAuth and GraphQL routes.
- Apollo starts on first GraphQL request and its server/middleware promises are cached per runtime instance.
- `src/server.ts` still owns the standalone listener and graceful shutdown for local/AWS use.
- Apollo's HTTP drain plugin is used only by the standalone server.
- Prisma's pool/client remain module-scoped and are not disconnected after each function request.
- Vercel requests do not start a persistent listener or register process signal handlers.
- No extra `api/` wrapper or `vercel.json` is needed for Vercel's native Express detection.

The GraphQL initialization middleware is covered by a test that starts the exported app and calls `/`, `/health`, and `/graphql`.

## Runtime and ESM configuration

- Node: `package.json` engine is `24.x`; `.nvmrc` is `24`.
- TypeScript: pinned to 5.9.3.
- Package type: ESM.
- TypeScript module and resolution: `NodeNext`.
- `verbatimModuleSyntax` is enabled; type-only imports remain explicit.
- Relative source imports retain `.js` extensions for emitted Node ESM.
- Build output logs Node and npm versions to make future Vercel runtime mismatches visible.
- Production's default `DB_POOL_MAX` is 1; override only after checking the Neon connection budget.

Vercel currently supports Node 26.x, 24.x and 22.x. Its [Node.js version documentation](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions) states that a valid `engines.node` value in `package.json` selects the deployment major. Set the dashboard to 24.x too, so project settings, build and function runtime agree.

## npm warnings and dependency scripts

The repository `.npmrc` contains only `include=dev`; it has no `cache-dir` setting. `npm config get cache-dir` returns `undefined` locally. The `Unknown env config "cache-dir"` warning did not reproduce locally and is not caused by repository `.npmrc`; it likely comes from Vercel's build environment or a Vercel-level environment setting. No unsupported config was added to silence it.

Reviewed and approved only pinned install scripts for:

- `argon2@0.45.2`: selects/loads the platform-native binding.
- `esbuild@0.28.2`: validates/selects the platform binary.
- `prisma@7.10.1` and `@prisma/engines@7.10.1`: Prisma platform validation and engine setup.
- `@apollo/protobufjs@1.2.8`: its script creates a package-local CLI dependency directory and checks dependency version notation.

Approvals are recorded in `package.json` via npm 11's `allowScripts`. A clean `npm ci --include=dev` completed without pending-script warnings. The installed Argon2 package contains Linux x64 glibc and musl prebuilds; execution was verified on Windows Node 24, not on Vercel's Linux host.

The clean install reported four high-severity dependency advisories. `npm audit --omit=dev` identified a GraphQL Tools prototype-pollution advisory and an Effect ReDoS advisory reached through Prisma config. No force upgrade was applied: npm's suggested forced remediation would downgrade Prisma to 6.12.0, which is an incompatible major change. Review and update those dependency trees deliberately before treating this as fully production-ready.

## Email and serverless behavior

The development JSONL outbox is now strictly development-only. Registration, verification resend and forgot-password check delivery availability before creating new user/token records. Because no production email provider exists yet, these flows return an explicit `SERVICE_UNAVAILABLE` in production rather than writing to an ephemeral Vercel filesystem or pretending that an email was sent.

The global in-memory API limiter applies to requests in each warm process, and the authentication-specific in-memory limiter is now enforced before password-login database work: 5 attempts per normalized account and 20 per IP in the default 15-minute window. These in-memory counters are process/instance-local and cannot enforce a globally consistent quota across Vercel instances. Configure `TRUST_PROXY_HOPS=1` on Vercel (the application defaults to one hop when `VERCEL=1`) so Express uses the forwarded client IP. Do not treat the current limits as distributed abuse protection; replace the in-memory stores with a shared store before relying on quotas across scaled instances.

Prisma is not explicitly connected at function initialization; it opens connections on first database operation and reuses the module-level pool while the instance is warm. The production default pool size is one. Use Neon's pooled URL for runtime and configure `DB_POOL_MAX` to fit the project's total Vercel concurrency and database connection budget.

## Database state

`npx prisma migrate status` was run read-only against the configured database. It reported four migrations and **the database schema is up to date**, including `20261201130000_add_auth_security_history`. No migration was run or changed as part of this deployment task.

## Files changed

| File | Change |
|---|---|
| `src/app.ts` | Explicit Helmet invocation; GraphQL and centralized error/not-found middleware mounted in exported Express app |
| `src/modules/home/home.routes.ts` | Use Helmet's named CSP export |
| `src/modules/health/health.routes.ts` | Use Helmet's named CSP export |
| `src/graphql/apollo.ts` | Make HTTP drain plugin conditional on standalone HTTP server |
| `src/graphql/express.ts` | Add cached Apollo startup and Express GraphQL handler |
| `src/server.ts` | Preserve standalone startup while reusing the shared GraphQL initializer |
| `src/graphql/express.test.ts` | Smoke coverage for exported app and GraphQL route |
| `src/modules/auth/email.service.ts` | Fail explicitly when production delivery is unavailable; outbox only in development |
| `src/modules/auth/auth.service.ts` | Check email availability before registration/recovery side effects |
| `src/config/env.ts` | Default production PostgreSQL pool size to one |
| `package.json` | Build runtime-version logging, source-only tests, pinned script approvals |
| `tsconfig.json` | Enable `verbatimModuleSyntax` |
| `.nvmrc` | Select Node 24 for local version managers |
| `.env.example` | Document serverless connection-pool setting |
| `docs/AUTH_API_TESTING.md` | Document explicit production email unavailability |
| `.github/workflows/server-ci.yml` | Add Node 24 CI for clean install, Prisma, typecheck, tests and build |

`package-lock.json` required no dependency changes and remained compatible with clean `npm ci`.

## Verification results

Verified in a clean isolated copy using Node `v24.19.0` and npm `11.17.0`:

- `npm ci --include=dev`: passed (394 packages); no install-script approval warnings.
- `npx prisma validate`: passed.
- `npx prisma generate`: passed.
- `npm run typecheck`: passed.
- `npm test`: passed, 3 files / 6 tests, both before and after the build.
- `npm run build`: passed.
- Runtime smoke test: `/` 200, `/health` 200, GraphQL health query 200, Helmet CSP header present.
- Linux Argon2 x64 artifacts: present in package; not executed on Linux.
- `npx prisma migrate status`: database up to date.
- `npm audit --omit=dev`: reports four high advisories; see above.
- Vercel `vercel build`: not run; Vercel CLI and linked project configuration are unavailable in this workspace. No deployment was triggered.

## Recommended Vercel settings

Set the Vercel project's **Root Directory** to `server`.

| Setting | Value |
|---|---|
| Framework Preset | Express (auto-detected from `src/app.ts`) |
| Node.js Version | 24.x |
| Install Command | `npm ci --include=dev` |
| Build Command | `npm run build` |
| Output Directory | Leave unset/default |
| Function entry point | Auto-detected Express app at `src/app.ts` |
| Deployment branch | `main` |

Avoid adding an `api/index.ts` wrapper or a catch-all rewrite; that would duplicate the Express integration.

Required Vercel environment values:

- `DATABASE_URL`: Neon pooled runtime connection URL.
- `DIRECT_URL`: valid direct Postgres URL required by the Prisma v7 config during generation.
- `CLIENT_URL`: canonical frontend origin.
- `JWT_SECRET`: new 128-character hexadecimal secret; never reuse an exposed value.

Configure as applicable:

- `DB_POOL_MAX=1` (production default).
- `TRUST_PROXY_HOPS=1` (Vercel; set to the actual trusted proxy hop count for other deployments).
- `COOKIE_SECURE=true`.
- `COOKIE_SAMESITE=lax` for same-site frontend/backend; use `none` only when cross-site cookies are required, with HTTPS/Secure enabled.
- `COOKIE_DOMAIN` only when deliberately sharing a cookie across owned subdomains.
- `TRUSTED_FRONTEND_ORIGINS`: comma-separated exact origins.
- `GOOGLE_*` and `GITHUB_*`: only if provider OAuth is enabled, with exact Vercel callback URLs.

The `.env` file is not deployed; set values in Vercel's Preview and Production environment settings. The current app has no production email provider, so email-dependent registration/recovery must remain unavailable until one is implemented and configured.

## Frontend origin configuration

In the **backend** Vercel project, open **Settings → Environment Variables**. Set `CORS_ALLOWED_ORIGINS` separately for Production and Preview, using full, exact browser origins. Scope testing origins to the appropriate preview environment or branch. Apply the settings with a new deployment for that environment. [Vercel environment variables](https://vercel.com/docs/environment-variables)

| Variable | Value for the backend deployment |
| --- | --- |
| `CORS_ALLOWED_ORIGINS` | Exact comma-separated frontend origins. For example, `https://app.example.com,https://angular.example.com` when both are authorized. |
| `CLIENT_URL` | Existing primary HTTPS frontend URL for account links and the default OAuth return. |
| `SIGNING_FRONTEND_URL` | Existing public signing frontend URL if configured separately. |
| `PUBLIC_BACKEND_URL` | Existing backend HTTPS origin for QStash when enabled. |
| `COOKIE_SECURE` | `true`. |
| `COOKIE_SAMESITE` | `lax` for same-site browser access, or `none` for direct cross-site access that requires refresh cookies. |
| `COOKIE_DOMAIN` | Leave unset for the API host's cookie unless the existing deployment deliberately shares it across owned domains. |
| `TRUSTED_FRONTEND_ORIGINS` | Optional exact origins for additional OAuth returns. Preserve any existing approved entries. |
| `GOOGLE_REDIRECT_URI`, `GITHUB_REDIRECT_URI` | Existing exact provider callback URLs on the API, ending in `/auth/google/callback` and `/auth/github/callback` respectively. Update provider registrations if the API hostname changes. |

When an authorized frontend moves to AWS, add its exact HTTPS origin to the relevant backend environment. If the backend later runs on Lambda, set the same variables on the function and roll out its updated version using the existing deployment process. Keep Express responsible for CORS on gateways or proxies serving this app and forward `Origin` and preflight requests to it. [AWS Lambda environment variables](https://docs.aws.amazon.com/lambda/latest/dg/configuration-envvars.html)

## Redeployment steps

1. Rotate the exposed JWT secret in local `.env` and Vercel environment settings; existing access JWTs will be invalidated.
2. Commit and push these source changes to the deployment branch.
3. Set Root Directory `server`, Node.js Version `24.x`, and the build/install settings above.
4. Ensure required environment variables are configured for both Preview and Production.
5. Trigger a Vercel preview deployment. Review its build/runtime logs and smoke-test `/`, `/health`, and `/graphql`.
6. Promote only after resolving the high-severity dependency advisories and configuring production email delivery.

No deploy, commit, push, production migration, or dashboard change was performed by this task.
