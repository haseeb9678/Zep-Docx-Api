# Zep docx administration

> Historical record. See the [current documentation](../../README.md) for supported contracts and operational guidance.

## Phase 10.1 · 11 December 2026

The existing Next.js application serves the isolated administration workspace at `/admin`. The overview uses typed demonstration data from `dev-client/src/features/admin/admin-dashboard-mock.ts`. The directory, account details, sessions, linked identities, and Super Admin activity screens use live API responses. Administrator settings and the self-profile at `/admin/profile` stay inside administration.

## Authorization

| Actor | Workspace and standard user records | Privileged user records | Admin read audit |
| --- | --- | --- | --- |
| Unauthenticated, expired or revoked session, unverified email, suspended or deactivated caller | `401 UNAUTHENTICATED` | `401` | `401` |
| `USER` with a valid session | `403 FORBIDDEN` | `403` | `403` |
| `ADMIN` with a valid session | Read standard `USER` accounts, including inactive accounts | Excluded from lists and counts. Direct lookups return `404`. | `403` |
| `SUPER_ADMIN` with a valid session | Read all allowed directory data | Read | Read |

The shared Express/Apollo authentication pipeline validates bearer tokens and reloads the caller’s current account status, email verification state, database role, session ownership, revocation, and both expiration limits. The service enforces permissions and Prisma target scopes. The browser checks `workspaceRole` to route accounts to their permitted workspace and `adminAccess` for admin capabilities. Creator workspace REST and GraphQL operations require `USER`, including envelope and document management, templates, contacts, creator activity, and creator artifact access. The user profile and admin self-profile use separate guarded operations. Sign-in, refresh, logout, account verification and recipient invitation or completion credentials retain their existing authority.

Registration retains the database’s default `USER` role. For an initial privileged account, use an approved operational workflow. Have the intended administrator register and verify their own account, then have another authorized operator verify the account UUID, expected current role, and environment. Apply a reviewed, narrowly scoped database update in a transaction and record the actor, target, reason, and approval in the organization’s audit trail. Verify access with the intended account. This phase includes no default credentials, promotion endpoint, or provisioning command.

## REST

The base is `/api/v1/admin`. Send `Authorization: Bearer <access-token>`. All operations are `GET`. Responses use `Cache-Control: private, no-store` and the application’s standard success and error formats.

| Path | Query parameters | Output |
| --- | --- | --- |
| `/access` | — | `userId`, `role`, `canReadAudit` |
| `/users` | `page`, `pageSize`, `search`, `role`, `status`, `verification`, `createdFrom`, `createdThrough`, `sort` | Paginated user summaries |
| `/users/:userId` | — | User profile, provider summary and active-session count |
| `/users/:userId/sessions` | `page`, `pageSize`, `status`, `search` | Target user sessions using the same filters as the global list |
| `/users/:userId/auth-identities` | `page`, `pageSize` | Linked sign-in providers and their link/update dates |
| `/sessions` | `page`, `pageSize`, `search`, `status` | Session summaries with the associated user |
| `/activity` | `page`, `pageSize`, optional `userId` | Administrative reads with actor ID, optional target ID, action and date. Super Admin only. |

Use UUIDs for user IDs. The defaults are page 1 and 20 rows. Bounds are 1–500 for page and 1–50 for page size. The maximum page is 500 even if the reported total is higher. Search accepts up to 100 trimmed characters and matches case-insensitive terms across first name, last name and email. Dates are UTC calendar dates in `YYYY-MM-DD` format. Both registration bounds are inclusive. Reversed ranges fail validation. Role and account status use the current Prisma enums. Verification is `VERIFIED` or `UNVERIFIED`. Session status is `ACTIVE`, `EXPIRED` or `REVOKED`. User sort is `NEWEST` (default), `OLDEST`, `NAME` or `LAST_LOGIN`. Unknown list inputs fail validation.

```http
GET /api/v1/admin/users?page=1&pageSize=10&search=Avery&verification=VERIFIED&sort=NAME
Authorization: Bearer <access-token>
```

```json
{
  "success": true,
  "message": "Users retrieved",
  "data": {
    "items": [{
      "id": "5bf33847-bc78-4c35-9fe8-77c4f76dbc89",
      "firstName": "Avery",
      "lastName": "Shah",
      "email": "avery@example.test",
      "avatarUrl": null,
      "role": "USER",
      "status": "ACTIVE",
      "providers": ["GOOGLE", "LOCAL"],
      "activeSessionCount": 2,
      "emailVerifiedAt": "2026-12-03T09:00:00.000Z",
      "lastLoginAt": null,
      "createdAt": "2026-12-03T08:00:00.000Z",
      "updatedAt": "2026-12-03T09:00:00.000Z"
    }],
    "total": 1,
    "page": 1,
    "pageSize": 10,
    "hasNextPage": false
  }
}
```

## GraphQL

Send JSON to `POST /graphql` with the same bearer header. The frontend uses these queries via the existing GraphQL Axios client.

| Query | Arguments |
| --- | --- |
| `adminAccess` | None |
| `adminProfile` | None. Reads the authenticated administrator’s own profile. |
| `updateAdminProfile` mutation | `input: UpdateUserProfileInput!`. Updates the authenticated administrator’s name and avatar using the existing validator. |
| `adminUsers` | `input: AdminUsersInput` |
| `adminUser` | `userId: ID!` |
| `adminUserSessions` | `userId: ID!`, `input: AdminSessionsInput` |
| `adminUserAuthIdentities` | `userId: ID!`, `input: AdminPageInput` |
| `adminSessions` | `input: AdminSessionsInput` |
| `adminActivity` | `userId: ID`, `input: AdminPageInput` |

```graphql
query UserSessions($userId: ID!, $input: AdminSessionsInput) {
  adminUserSessions(userId: $userId, input: $input) {
    total page pageSize hasNextPage
    items {
      id status browser operatingSystem maskedIp createdAt expiresAt revokedAt
      user { id firstName lastName email }
    }
  }
}
```

```json
{"userId":"5bf33847-bc78-4c35-9fe8-77c4f76dbc89","input":{"page":1,"status":"ACTIVE"}}
```

```json
{
  "data": {
    "adminUserSessions": {
      "total": 1, "page": 1, "pageSize": 20, "hasNextPage": false,
      "items": [{
        "id": "1eae62b7-236d-468a-8974-f5173360e64c",
        "status": "ACTIVE",
        "browser": "Chrome",
        "operatingSystem": "Windows",
        "maskedIp": "192.0.2.x",
        "createdAt": "2026-12-11T08:00:00.000Z",
        "expiresAt": "2026-12-18T08:00:00.000Z",
        "revokedAt": null,
        "user": {"id":"5bf33847-bc78-4c35-9fe8-77c4f76dbc89","firstName":"Avery","lastName":"Shah","email":"avery@example.test"}
      }]
    }
  }
}
```

See [the shared schema and API resolvers](../../../src/modules/admin/admin.graphql.ts).

| Error | Meaning |
| --- | --- |
| `400 BAD_USER_INPUT` | Invalid UUID, filter, date range or pagination. REST example `{"success":false,"message":"Validation failed","error":{"code":"BAD_USER_INPUT"}}`, with validation details when available. |
| `401 UNAUTHENTICATED` | Caller could not authenticate. The client can attempt its existing shared refresh flow once where appropriate. |
| `403 FORBIDDEN` | Effective caller role lacks operation permission. |
| `404 NOT_FOUND` | Target is missing or outside the caller’s directory scope. |
| `429 TOO_MANY_REQUESTS` | Existing API rate limiter applies. |

GraphQL resolver errors use `errors[].extensions.code` and `statusCode`. Apollo also enforces the server’s existing depth, alias, field and token limits. An invalid GraphQL field produces a validation error before any admin read.

## Session and identity data

Revocation takes precedence. Otherwise a session is expired when either rolling or absolute expiration is reached, and the response shows the earlier expiration. An active record is not a presence signal or a guarantee that its account remains eligible. No last-activity field exists. Browser and OS are best-effort categories derived from user-agent text. IPv4 and IPv6 use partial network masks. Raw addresses and user agents stay on the server. Provider names come from the schema’s identity enum, including values which may be unused by current public sign-in flows. Identity responses omit provider subjects. APIs and audit records exclude passwords, credential hashes, tokens and OAuth secrets.

## Queries, audit and frontend state

The repository uses explicit Prisma projections, a filtered relation count for active sessions, and a bulk provider-only relation read. List and total use the same filters in a repeatable-read transaction. Sorts have an ID tie-breaker. Existing primary keys, email uniqueness and session/identity user indexes are reused. Substring search, exact counts and deep offsets can still cost more on a large directory. Measure with realistic data before proposing indexes or switching to cursor pagination.

Successful administrative reads record allowlisted events in the existing `AuditEvent` table before data is returned. Signed document and template activity stay outside this view. Audit rows contain an actor ID, optional target ID, event type and timestamp. History starts when the feature is enabled. The activity view also records its own reads. Concurrent inserts can shift numbered pages. Dedicated identity history, login history and retention controls are outside this phase.

The browser uses the existing session bootstrap, refresh flow and CORS requirements. The in-memory TanStack Query namespace includes account scope, verified role, resource, filters and page. The previous page is retained only within the same scope. Account changes clear the previous admin namespace and cancel scoped reads. Permission checks revalidate on navigation, focus and reconnect. Tabs load session, identity and audit data only when selected. The directory uses URL-backed filters, approximately 300 ms search debounce and manual refresh.

The administration header and settings offer Pakistan time (`Asia/Karachi`, the default) and UTC. The browser remembers the display setting and updates table, detail, profile, and overview timestamps without refetching them. The API continues to return ISO timestamps. Registration-date filters use UTC dates and are labeled accordingly.

## Implementation files

| Area | Files |
| --- | --- |
| Backend admin feature | `server/src/modules/admin/` contains authorization, validation, repository, service, safe serializers, REST router, GraphQL schema/resolvers and integration tests. |
| Backend registration | `server/src/app.ts`, `server/src/graphql/schema.ts` and `server/src/graphql/resolvers.ts` |
| Frontend pages and feature | `dev-client/src/app/(admin)/admin/` and `dev-client/src/features/admin/` |
| Shared frontend integration | `dashboard-shell.tsx` (account menu), `command.tsx` (command dialog), `app-providers.tsx`, `auth-bootstrap.tsx`, `auth-store.ts`, `graphql-client.ts`, `auth-forms.tsx`, OAuth callback and `user-hooks.ts` |
| Frontend tests | `dev-client/tests/admin-view.test.mjs` |

## Validation and next phase

Backend coverage includes the production Express and Apollo entrypoints using isolated Prisma fixtures. Frontend unit tests exercise URL filters, pagination cache boundaries and session-account changes. See [backend tests](../../../src/modules/admin/admin.integration.test.ts) and frontend tests (historical path: `../../../dev-client/tests/admin-view.test.mjs`).

The bounded-worker backend suite passed 306 tests across 53 files. The frontend unit suite passed 17 tests. Backend and frontend type checks and production builds passed, as did frontend ESLint. All seven frontend operations validated against the merged GraphQL schema. The backend package has no lint script.

A local headless Edge smoke test against the production frontend build and intercepted fixture API responses passed for signed-out routing, standard-user denial, administration navigation, sidebar preference persistence, sample data, directory rendering, pagination, debounced search, empty and error recovery, lazy detail tabs, global sessions, the activity empty state, mobile navigation, light and dark themes, and logout. Production users and services were outside validation.

After the workspace-isolation and timezone update, the full backend suite passed 309 tests and the frontend unit suite passed 19. TypeScript, frontend ESLint and both production builds passed. A second browser smoke test verified mutual redirects, role-specific API use, administrator profile editing, PKT/UTC switching, and preference persistence after a reload.

Phase 10.2 should define operation-specific permissions and audited workflows for account status changes, role changes and session revocation. Design approval and recovery paths before adding those mutations. Phase 10.1 contains no administrative mutation, schema change or migration.
