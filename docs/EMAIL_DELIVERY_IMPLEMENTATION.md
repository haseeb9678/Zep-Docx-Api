# Email delivery

The authentication email service renders HTML and plain-text messages independently
from the delivery provider. It supports email verification, welcome, password
reset, password changed, and new sign-in messages. The outbox worker separately
delivers signing invitations and completed-envelope notifications.

Signing invitations are queued only when an envelope is sent; creating a draft
does not email recipients because its recipient list and signing fields may not
be ready. Invitation delivery uses the separate outbox worker.

## Completed-envelope notifications

The finalization transaction queues one `ENVELOPE_FINALIZED` outbox event. The
outbox worker sends a completion email to the envelope creator and to each
recipient who completed signing or was included as a CC. Each message contains
a recipient-scoped link that expires seven days after completion. Recipients
can download the signed PDF; only the creator's link permits downloading the
audit certificate. Storage URLs are generated on demand and expire within five
minutes.

Completion messages use the same configured provider and delivery modes as
invitations. Provider acceptance and terminal delivery failures appear in the
owner-authorized envelope activity feed. Retries reuse per-recipient provider
idempotency keys; provider acceptance still does not guarantee inbox delivery.

## Local development

Keep `EMAIL_DELIVERY_MODE=console` in the local environment. The development
outbox writes full messages to `server/.zep-dot-email-outbox.jsonl`; links in
verification and reset messages contain the opaque one-time token. The file is
gitignored and must not be copied into logs, issues, or shared collections.
The outbox provider is enabled only when `NODE_ENV=development`; it is never
used by production.

Run the signing-invitation worker in a second terminal:

```powershell
cd server
npm run worker:outbox:watch
```

The API and worker read `.env` when they start. Restart both after changing
`EMAIL_DELIVERY_MODE`, Resend credentials, `EMAIL_FROM`, or
`INVITATION_ENCRYPTION_KEY`; they must use the same invitation key.

Vercel does not keep a worker process running alongside the serverless API, so
`vercel.json` schedules the authenticated `/api/internal/outbox` endpoint once
per minute. Set a strong `CRON_SECRET` in Vercel's Preview and Production
environments; Vercel sends it as a bearer token when invoking the cron route.
The deployment fails configuration validation if this secret is missing.

Signing invitations also require a stable `INVITATION_ENCRYPTION_KEY` in both
the API and worker environments. For local development, generate a key only
after confirming `DATABASE_URL` points to an isolated development database:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Put the generated 64-character value in `server/.env`. Do not replace a key
used by existing queued invitations; those payloads can only be decrypted with
the original key. Do not use a newly generated local key with production data.

In console mode this writes invitation messages to
`server/.zep-dot-email-outbox.jsonl`; it does not send email to an inbox. To
send real messages locally, configure Resend using the server environment
variables below. A send response means the event was queued; the envelope page
reports when the configured provider accepts it.
Resend's `resend.dev` testing sender can only deliver to the email address
associated with your Resend account. For invitations to other recipients,
verify a domain in Resend and set `EMAIL_FROM` to an address on that domain.

`EMAIL_DELIVERY_MODE=none` disables provider delivery. Operations that require
email (registration, verification resend, and password reset request) return a
service-unavailable error rather than claiming that an email was sent.

## Resend and Vercel

1. Verify the sending domain in Resend and create an API key restricted to
   sending email where possible.
2. In Vercel, open the project **Settings → Environment Variables** and add:
   - `EMAIL_DELIVERY_MODE=resend`
   - `RESEND_API_KEY` (enter it directly in Vercel; do not put it in source
     control or chat)
   - `EMAIL_FROM` using an address on the verified domain, for example
     `Zep Docx <noreply@example.com>`
   - `INVITATION_ENCRYPTION_KEY` as a stable 32-byte key encoded as 64 hex
     characters; the API and outbox worker must use the same value
   - `CLIENT_URL` as the HTTPS URL of the frontend
3. Optionally add `EMAIL_REPLY_TO`, `EMAIL_BRAND_NAME`, and
   `EMAIL_SUPPORT_EMAIL`.
4. Apply the variables to the deployment environments you use, then redeploy.
5. For non-Vercel deployments, run `npm run worker:outbox` on a scheduled
   worker, or `npm run worker:outbox:watch` in a persistent worker process.
   The API does not start this worker automatically.

The application validates that production uses HTTPS for `CLIENT_URL`, rejects
the development outbox in production, and requires both `RESEND_API_KEY` and
`EMAIL_FROM` when Resend is selected. `EMAIL_TIMEOUT_MS` defaults to 10 seconds
and can be set from 1,000 to 30,000 milliseconds.

Resend API acceptance is not proof of delivery. The additive
`AuthPayload.emailDeliveryStatus` field reports `ACCEPTED`, `FAILED`, or
`NOT_SENT`; it never includes provider error details or tokens. Delivery status
for security notifications is logged only as a safe provider category on
failure. The forgot-password mutation retains its generic response regardless
of whether an account exists.

## Frontend flow

The verification and password-reset links point to `/verify-email` and
`/reset-password` under `CLIENT_URL`. The frontend should render a confirmation
screen and only call `verifyEmail(token)` after the user confirms; do not
consume verification tokens during an automatic page load or link preview.
The reset page submits its token and new password to `resetPassword`.

The backend sends a welcome email only after the first successful email
verification (or after a newly-created OAuth account is already verified).
New-sign-in alerts are sent only when an active session with the same IP address
and user-agent has not been seen. The backend does not infer a geographic
location.

## Safe previews and checks

Generate HTML previews from the same renderers used at runtime:

```powershell
cd server
npm run email:preview
```

The generated files are in `server/docs/email-previews/` and use fictional
sample data and non-working tokens. They do not call Resend.

Run focused email tests and the normal backend checks with:

```powershell
npx vitest run src/infrastructure/email
npm run typecheck
npm run build
```
