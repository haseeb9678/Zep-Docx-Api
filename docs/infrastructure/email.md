# Email delivery and workers

Cognito delivers signup, confirmation resend, and password reset codes. These account actions do not build document links. Welcome and account links use `CLIENT_URL`. Invitations, sequential invitations, reminders, and completion links use `SIGNING_FRONTEND_URL`, falling back to `CLIENT_URL`. Recipient-action notices are link-free.

The application queues invitation and notification work with the owning transaction. The worker claims and processes the outbox after commit, checks the revision and recipient, and records delivery outcomes. SQS transports job references. SES acceptance and inbox delivery are separate outcomes. Reconcile ambiguous acceptance before replaying a send.

Production email URLs require HTTPS. In local development, HTTP is restricted to loopback hosts. Use `EMAIL_PROVIDER=console` with a disposable database and the [fixture workflow](../api/postman.md) to render messages without sending them. Keep tokens, rendered test outbox files, and provider credentials private.

## Real sending from the local app

The Angular app can stay on `http://localhost:4200`. For external recipients, set `EMAIL_PROVIDER=ses` and point `SIGNING_FRONTEND_URL` at a public HTTPS frontend that serves the signing page and calls this local backend. A hosted frontend that calls the AWS API instead will not continue a local signing workflow. Supply a verified sender and a local AWS profile authorized for SES in its configured region. Leave `LOCAL_DOCUMENT_EMAIL_RECIPIENTS` unset to use the recipients on the envelope without an application allowlist.

The standalone development server claims its own invitation and recipient-action email jobs directly from the outbox. The shared AWS worker does not pick up that job scope. File and PDF processing use their existing paths. Published PDF completion notices from the deployed worker still depend on that worker's separate email release.

The local API checks the public link origin before creating a new SES invitation. After configuring the URL and restarting the local server, use **Resend invitation** for an eligible recipient whose previous invitation was suppressed. This creates a fresh token under the existing cooldown and rate limits.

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
