# Finalization and audit certificates

After required participants finish, the API commits signing state and queues PDF generation. The worker renders from the issued revision, publishes the signed PDF and audit certificate, and records the artifact integrity and availability state. Source documents and historical evidence remain immutable. A preparation or signing preview is a separate artifact from the finalized agreement.

Use the revision's `/finalization` and `/artifacts` endpoints to observe state. Successful submission does not imply that an artifact is ready. The signed-document and audit-certificate routes issue authorized download grants once the requested artifact is available. The backend checks purpose, revision, asset availability, and caller scope.

Retry a failed generation through the guarded finalization retry operation with an idempotency key. Inspect persisted job state and artifact status before retrying. Completion notification delivery is a subsequent worker operation and requires a valid public signing frontend and provider policy.

[REST routes](../api/rest.md) · [Worker operations](../infrastructure/email.md)
