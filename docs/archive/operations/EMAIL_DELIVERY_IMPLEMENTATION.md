# Email delivery

> Historical record. See the [current documentation](../../README.md) for supported contracts and operational guidance.

Cognito sends authentication emails through its existing SES configuration. The application outbox handles business email for signing invitations, reminders, recipient activity and completed envelopes.

Local Express and the deployed API publish durable job IDs to the same SQS queue. The private Lambda worker claims the database row and records the outcome. SES acceptance means the provider accepted the request. The app reports delivery only when delivery evidence exists.

Production document emails are suppressed until the approved HTTPS signing origin is configured and the SES worker can send. The outbox records suppression without retrying or marking messages accepted.

See the [AWS runbook](../../../aws/README.md#background-jobs) and [SES integration guide](SES_EMAIL_INTEGRATION.md) for current configuration.
