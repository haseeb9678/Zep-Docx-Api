# Rate Limiting Overview

> Historical record. See the [current documentation](../../README.md) for supported contracts and operational guidance.

## What is active

- **Global API limit:** 200 requests per client IP per minute by default. It covers GraphQL, OAuth, and other API routes; `/health` is excluded.
- **Password login limit:** 5 attempts per normalized account and 20 attempts per IP per 15 minutes by default. The account identifier is SHA-256 hashed before use.
- **Limit response:** Requests over the limit receive HTTP `429` with code `TOO_MANY_REQUESTS`.

The limits can be adjusted with `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_MS`,
`AUTH_RATE_LIMIT_MAX`, and `AUTH_RATE_LIMIT_WINDOW_MS`. `TRUST_PROXY_HOPS`
controls how Express derives the client IP: it defaults to one hop on Vercel
and zero for direct local development.

## Current limitation and next step

Both limiters use in-memory counters. They work within one running Node.js
process, but counters are not shared across Vercel instances and are lost when
an instance restarts. Treat them as temporary protection, not a global quota.

For multi-instance production use, replace the in-memory stores with a shared
backend (for example, AWS ElastiCache/Redis or DynamoDB) while keeping the
current limits and keying behavior.
