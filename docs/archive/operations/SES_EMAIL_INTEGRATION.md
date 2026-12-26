# Amazon SES transactional email

> Historical record. See the [current documentation](../../README.md) for supported contracts and operational guidance.

Use the [AWS runbook](../../../aws/README.md#transactional-email) for template synchronization and runtime configuration.

Cognito sends signup, email verification, and password-recovery codes using its native security-code template and the existing verified SES sender. The application outbox uses SES stored templates for signing invitations, reminders, completed agreements, and recipient action receipts. The Angular workspace distinguishes provider acceptance from actual delivery.

Preview the [Cognito email](../../email-previews/cognito-code.html), [signing invitation](../../email-previews/signing-invitation.html), [reminder](../../email-previews/signing-reminder.html), and [completed agreement](../../email-previews/completed-document.html). The current release keeps production application sending disabled until the SQS worker and private state-update path are designed together.
