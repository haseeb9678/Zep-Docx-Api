# Security, rate limiting, and logging

- Express uses Helmet headers, disables `X-Powered-By`, and applies exact-origin CORS with credentials. Production frontend email URLs require HTTPS. Development loopback origins can use HTTP.
- The request path uses a 1 MB JSON limit, with smaller parsers for account requests and Lambda GraphQL. Apollo applies operation size and complexity controls. Use [environment definitions](../../src/config/env.ts) for configurable limits.
- API rate limiting and Cognito auth throttling serve different purposes. Account throttling uses persistent state. The deployed API Gateway stage also has a rate limit of two requests per second and a burst limit of two.
- Pino records structured request metadata and correlation IDs. Use request IDs to inspect failures. Keep bearer tokens, cookies, reset codes, invitation links, presigned URLs, and document contents out of reports and logs.
- The API enforces owner, role, session, revision, and asset checks. Storage is private. Signed grants are scoped to a purpose and expiry. Worker jobs use leases and preserve records of uncertain delivery outcomes.

[Authentication](../api/authentication.md) · [REST errors](../api/rest.md) · [AWS operations](../infrastructure/aws.md)
