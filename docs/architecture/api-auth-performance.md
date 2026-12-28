# API and authentication performance

## Deployed API baseline

Read-only serial probes ran against the API Gateway `production` stage in us-east-1. Latencies are milliseconds. Each public path used eight requests. The protected database health check used six authorized requests. All returned the expected status. The authenticated read paths were exercised at their unauthenticated boundary, and the empty login body stopped before Cognito and the database.

| Request | HTTP | Mean | p50 | p95 | p99 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Health | 200 | 872 | 254 | 3,136 | 3,136 |
| Database health | 200 | 638 | 256 | 1,692 | 1,692 |
| GraphQL health | 200 | 380 | 250 | 1,157 | 1,157 |
| Empty login | 400 | 248 | 246 | 264 | 264 |
| Current user | 401 | 237 | 238 | 245 | 245 |
| Contacts | 401 | 263 | 243 | 394 | 394 |
| Envelopes | 401 | 245 | 242 | 269 | 269 |
| Templates | 401 | 248 | 240 | 299 | 299 |
| Admin access | 401 | 257 | 253 | 282 | 282 |

CloudWatch returned 120 Lambda REPORT records. The three cold initializations had p50/p95/p99 of 1,707/1,764/1,764 ms. The 117 warm executions had p50/p95/p99 of 2.67/28.9/81 ms. Client latency includes the network and API Gateway. The tail percentiles of these small HTTP samples equal the maximum. No live capacity test was performed.

## Database and authentication

- A fresh TLS connection through the local RDS tunnel took 1,452 ms. Twelve paired samples using an existing connection measured one serial `SELECT 1` round trip at 227/266/266 ms and two round trips at 454/923/923 ms (p50/p95/p99). This measured the cost of round trips through that tunnel.
- A read-only `EXPLAIN ANALYZE` of the session lookup with a synthetic ID completed in 0.042 ms on the small session table. The query already uses the session ID as its lookup key. The measurements did not justify a new performance index.
- The rate limiter now updates the IP bucket and, if the IP is under its limit, the account bucket in one PostgreSQL statement. It retains independent HMAC namespaces, limits and retry metadata. The local isolated PostgreSQL fixture verified the IP short circuit and the account cap under concurrent requests.
- Updates preserve the newest bucket when a queued request carries an older statement timestamp. An older request counts toward the bucket already in force, so it cannot reset either counter. OAuth initiation and callback throttles use stable IP keys. Caller-supplied OAuth state values do not create additional rate-limit records. These checks were exercised with an isolated PostgreSQL fixture.
- The isolated fixture ran 80 successful limiter calls per implementation against the same PostgreSQL engine in alternating order. The old limiter issued 160 statements and the new limiter issued 80. These are limiter timings without network transit or Cognito.

| Limiter | Mean ms | p50 ms | p95 ms | p99 ms | Serial calls/s |
| --- | ---: | ---: | ---: | ---: | ---: |
| Previous | 8.62 | 4.92 | 22.36 | 86.30 | 116.0 |
| Updated | 5.07 | 3.21 | 14.50 | 32.98 | 197.2 |

Signup, confirmation, code resend, login, MFA, refresh, recovery, reset and password change go through Cognito. Password verification is performed by Cognito. The app also verifies Cognito JWTs, provisions verified identities as needed, and checks session revocation and account status on protected requests. Refresh retains the transaction lock around token rotation to serialize refresh and logout. Signup confirmation adds a verified profile lookup and provisioning. Email delivery and PDF processing run in workers outside document request transactions.

To measure the complete auth lifecycle in an isolated environment, set `PERFORMANCE_LOG_SAMPLE_RATE` and correlate the existing request IDs with sampled `request.performance` records. The new `cognito`, `rateLimit` and `identity` durations supplement JWT, session, Prisma and GraphQL timing. Phases can be nested. Logs contain timing and request metadata. End-to-end successful auth and authenticated workspace before/after latency still require isolated test accounts and a deployed candidate.

## Local HTTP regression

Ten serial samples per path measured the real Express handlers on loopback. Values are p50/p95/p99 in milliseconds. Each of the 80 post-change responses had the expected status. The local mix also handled 32 concurrent probes, all with expected statuses, at 415.5 requests per second over that batch. These public and rejected-auth requests do not exercise the SQL change.

| Request | Before | After |
| --- | --- | --- |
| Health | 16 / 58 / 58 | 11 / 76 / 76 |
| GraphQL health | 9 / 23 / 23 | 16 / 69 / 69 |
| Empty login | 12 / 20 / 20 | 11 / 17 / 17 |
| Current user | 14 / 17 / 17 | 14 / 18 / 18 |
| Contacts | 11 / 18 / 18 | 15 / 24 / 24 |
| Envelopes | 12 / 18 / 18 | 11 / 18 / 18 |
| Templates | 17 / 18 / 18 | 13 / 25 / 25 |
| Admin access | 11 / 18 / 18 | 15 / 20 / 20 |
