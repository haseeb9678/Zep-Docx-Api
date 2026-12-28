# Recipient signing and revisions

Issuance snapshots the source document, recipients, and field geometry. An invitation token is opaque and stored as a hash for verification. The transactional outbox holds encrypted invitation data. Exchange the token for a short-lived signing credential, then use the credential for recipient-scoped reads and writes. Persist only test tokens in local test sessions and keep them out of exports.

The recipient reads assigned context and fields, records electronic consent, adopts a signature if needed, saves fields, validates, and submits or approves. The backend checks intent, state, revision, role, credential purpose, and field ownership. Decline is a separate action. Draft values are distinct from submitted evidence. Creator preview access to saved drafts depends on recipient opt-in for the revision and ends when consent is withdrawn before submission.

Reissue creates a new revision with an explicit confirmation and current revision/version checks. Resend creates a new eligible invitation for the existing issued revision. Void closes the active revision subject to server state. Older revisions and actor-attributed evidence remain available for their authorized historical purposes.

Production invitation issuance is currently gated pending a separate worker release. [Email readiness](../infrastructure/email.md) · [REST routes](../api/rest.md)
