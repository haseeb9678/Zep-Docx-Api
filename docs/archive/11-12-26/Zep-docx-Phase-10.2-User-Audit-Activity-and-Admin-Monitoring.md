# Zep Docx Phase 10.2 — User audit activity and admin monitoring

> Historical record. See the [current documentation](../../README.md) for supported contracts and operational guidance.

The admin portal provides a global audit timeline and an Audit activity tab on each user’s details page. The tab loads counts for the selected date range. Both views offer event filters, cursor pagination, and a details dialog. The admin portal’s Pakistan time and UTC preference applies to timestamps. Date presets and custom date boundaries use the time zone shown on the date filter.

## Existing infrastructure and coverage

Phase 10.2 uses the existing PostgreSQL `AuditEvent` model. It stores account and contact events in the transaction that persists the corresponding state change. Failed sign-in requests use a separate, awaited write. The owner’s envelope activity and audit certificate continue to use their existing sources and policies.

| Area | Action | Coverage |
| --- | --- | --- |
| Registration and authentication | ADD | Registration, successful local and OAuth sign-in, rejected credentials or OTP, OAuth callback failure, logout |
| Account security | ADD | Password-reset request, completed reset, completed password change, email verification, and detected refresh replay that revokes an active session |
| Identities | ADD | Identity created during registration and explicit unlink. An existing-account OAuth linking action is outside the current authentication flow |
| Sessions | ADD | Session creation, single revocation, and bulk revocation, including password changes |
| Envelopes and revisions | REUSE | Create, update, delete, send, reissue, void, and expire. The send and reissue rows represent the same transaction as their revision creation |
| Documents | REUSE | Add, update, replace, remove, confirmed uploads, and authorized downloads |
| Signing | REUSE | Recipient changes, invitation exchange or resend, authorized document access, consent, and signed, approved, or declined actions |
| Templates | REUSE | Create, update, delete, duplicate, save an envelope as a template, and use a template |
| Contacts | ADD | Create, update, and delete with the owner and contact ID |
| PDF processing | EXTEND | Existing signed-document publication and retry events, plus terminal failures from active worker attempts |
| Email processing | REUSE | Existing invitation, recipient-update, and completion provider acceptance or failure records. Acceptance represents a provider response |
| Administrator activity | EXTEND | Existing directory/detail/session/identity/legacy activity reads, plus new audit history and summary reads |
| Routine traffic | SKIP | Routine refreshes, autosaves, heartbeats, raw provider responses, and overlapping technical events |

Historical records appear where an authoritative audit event already exists. Account, identity, session, and contact audit coverage begins when the new writers are deployed. Current session tables and last-login fields continue to serve the existing account views. The timeline records successful sign-in and creation of its session as two distinct facts. Background PDF jobs that already failed and expired-attempt cleanup are represented in job state, with no extra timeline events for those cases.

## Authorization and attribution

| Role | Unified audit history | Legacy admin activity |
| --- | --- | --- |
| USER | Denied on both transports | Denied |
| ADMIN | Regular-user records and permitted signing or background activity on regular-user resources | Denied |
| SUPER_ADMIN | Regular users, privileged accounts, admin actions, and unattributed system events | Allowed as before |

The backend validates the caller’s current role and the selected account’s visibility. New user-attributed records also capture the actor’s role at write time. Selecting a privileged account as ADMIN returns the same response as selecting an unavailable account. The actor field identifies the recorded account, signing recipient, or system process. For envelope and template records the target field identifies the resource owner. For admin reads it identifies the selected account when applicable. An external signing recipient remains a recipient actor, even when the associated envelope belongs to a user.

API DTOs expose event IDs, timestamps, allowlisted labels, outcomes, known entity references, and recognized provider or device labels where available. Credentials, tokens, signatures, document payloads, raw user agents, raw IP data, and arbitrary audit metadata are outside these DTOs. A bounded server-generated request ID can correlate the auth write with application logs. Failure auditing has independent per-process budgets for known-account and unattributed attempts, so counts reflect recorded events. Logging of a rejected sign-in preserves the original rejection if audit storage fails.

## GraphQL

The following queries supplement the existing schema. `adminActivity`, `adminAccess.canReadAudit`, and owner `envelopeActivity` retain their existing contracts.

```graphql
query UserAudit($userId: ID!, $filters: AdminAuditFilters, $window: AdminAuditWindow) {
  adminUserActivity(userId: $userId, input: $filters) {
    items {
      id eventType title category outcome createdAt
      actorType actorUserId actorRecipientId targetUserId
      entityType entityId envelopeId envelopeRevisionId templateId provider platform
    }
    pageInfo { endCursor hasNextPage }
  }
  adminUserActivitySummary(userId: $userId, input: $window) {
    total successfulLogins failedLogins security identities sessions envelopes
  }
}
```

`adminAuditLogs(userId: ID, input: AdminAuditFilters)` returns the same page as `adminUserActivity` and accepts an optional account filter. Pagination uses `first` and the returned `after` cursor. Filters accept `category`, `eventType`, `outcome`, `relationship`, `from`, and `to`. The relationship values are `ACTOR` and `TARGET` and require a user ID. The summary accepts only date bounds and reports historical counts for those dates.

## REST

All routes are authenticated admin reads with a private, no-store cache policy. Fields and authorization match the GraphQL operations.

| Method and path | Query parameters |
| --- | --- |
| `GET /api/v1/admin/users/:userId/activity` | `first`, `after`, `category`, `eventType`, `outcome`, `relationship`, `from`, `to` |
| `GET /api/v1/admin/users/:userId/activity/summary` | `from`, `to` |
| `GET /api/v1/admin/audit-logs` | The activity parameters plus optional `userId` |

```http
GET /api/v1/admin/audit-logs?category=AUTHENTICATION&outcome=FAILURE&first=25&from=2026-12-01T00:00:00Z&to=2026-12-12T00:00:00Z
```

```json
{
  "success": true,
  "message": "Audit history retrieved",
  "data": { "items": [], "pageInfo": { "endCursor": null, "hasNextPage": false } }
}
```

## Data and operational policy

The API orders newest first by UTC timestamp and unique audit ID. Its cursor binds to the administrator, role, account filter, and query filters. A page returns at most 50 rows and queries one extra row to determine whether another page exists. The default API window is 30 days and the maximum is 90 days. `from` is inclusive and `to` is exclusive. The user summary uses one grouped query. The users directory performs no per-row audit queries. The frontend requests audit data only on the audit views, uses session-scoped TanStack Query caching, and provides manual refresh.

The additive migration `20261211150000_admin_audit_history_indexes` adds indexes for global time ordering, account actor history, and entity target history. It preserves the existing envelope, template, and recipient indexes. The writer and reader use the existing columns and can run before the indexes are applied. Approval is required to apply the migration. Verify migration application and query plans on isolated PostgreSQL with representative data before deployment.

Retention remains a separate decision for operational diagnostics, security history, and legal signing evidence. Operational diagnostics can use a bounded retention window. Security retention should follow incident-response needs and access policy. Signing evidence follows the applicable document retention and legal-hold requirements. This phase adds no purge, archive, scheduler, queue, or external service.
