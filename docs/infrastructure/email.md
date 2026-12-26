# Email delivery and workers

Cognito delivers signup, confirmation resend, and password reset codes. These account actions do not build document links. Welcome and account links use `CLIENT_URL`. Invitations, sequential invitations, reminders, and completion links use `SIGNING_FRONTEND_URL`, falling back to `CLIENT_URL`. Recipient-action notices are link-free.

The application queues invitation and notification work with the owning transaction. The worker claims and processes the outbox after commit, checks the revision and recipient, and records delivery outcomes. SQS transports job references. SES acceptance and inbox delivery are separate outcomes. Reconcile ambiguous acceptance before replaying a send.

Production email URLs require HTTPS. In local development, HTTP is restricted to loopback hosts. Use `EMAIL_PROVIDER=console` with a disposable database and the [fixture workflow](../api/postman.md) to render messages without sending them. Keep tokens, rendered test outbox files, and provider credentials private.

## Real sending from the local app

With `EMAIL_PROVIDER=ses`, local Angular can send through SES from `http://localhost:4200`. Leave `SIGNING_FRONTEND_URL` unset to use the local `CLIENT_URL` in invitation links. SES can deliver the message to other recipients, but only a browser on a machine running the app at that loopback address can open the link. To support signing from other devices, set `SIGNING_FRONTEND_URL` to a public HTTPS frontend that serves the signing page and calls this local backend. Supply a verified sender and an AWS profile with SES access in the configured region. Leave `LOCAL_DOCUMENT_EMAIL_RECIPIENTS` unset to use the envelope recipients without an application allowlist.

The standalone development server claims its own invitation and recipient-action email jobs directly from the outbox. The shared AWS worker does not pick up that job scope. File and PDF processing use their existing paths. Published PDF completion notices from the deployed worker still depend on that worker's separate email release.

After restarting the local server, use **Resend invitation** for an eligible recipient whose previous invitation was suppressed. This creates a fresh token under the existing cooldown and rate limits.

The deployed document worker was verified with simulator-only permissions and had a loopback frontend configured. New production invitation issuance remains gated. Before opening delivery, separately review the public HTTPS frontend configuration, SES permissions, verified identity, worker artifact, queue and DLQ metrics, delivery events, and approved end-to-end test results. The [readiness record](../archive/operations/worker-production-email-plan.md) and [SES diagnostics](../archive/operations/SES-Runtime-Diagnostics-Report.md) preserve the reviewed details.

## Email previews

| Workflow | Preview |
| --- | --- |
| Cognito security code | [Security code](../email-previews/cognito-code.html) |
| Welcome | [Welcome](../email-previews/welcome.html) |
| Signature and approval invitations | [Signing](../email-previews/signing-invitation.html), [Approval](../email-previews/approval-invitation.html), [Sequential](../email-previews/sequential-signing.html) |
| Reminder | [Signing reminder](../email-previews/signing-reminder.html) |
| Recipient and sender notifications | [Signature receipt](../email-previews/signature-receipt.html), [Approval receipt](../email-previews/approval-receipt.html), [Recipient signed](../email-previews/recipient-signed.html), [Recipient approved](../email-previews/recipient-approved.html) |
| Completed agreement | [Completion](../email-previews/completed-document.html) |
