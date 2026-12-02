# Email delivery

The authentication email service renders HTML and plain-text messages independently
from the delivery provider. It supports five messages: email verification,
welcome, password reset, password changed, and new sign-in.

## Local development

Keep `EMAIL_DELIVERY_MODE=console` in the local environment. The development
outbox writes full messages to `server/.zep-dot-email-outbox.jsonl`; links in
verification and reset messages contain the opaque one-time token. The file is
gitignored and must not be copied into logs, issues, or shared collections.
The outbox provider is enabled only when `NODE_ENV=development`; it is never
used by production.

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
   - `CLIENT_URL` as the HTTPS URL of the frontend
3. Optionally add `EMAIL_REPLY_TO`, `EMAIL_BRAND_NAME`, and
   `EMAIL_SUPPORT_EMAIL`.
4. Apply the variables to the deployment environments you use, then redeploy.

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
