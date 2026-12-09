# Email delivery

The shared transactional delivery provider can be set to Amazon SES. See the [SES integration and operations guide](SES_EMAIL_INTEGRATION.md).

The backend renders both HTML and plain text. The shared Zep docx design uses an
image-free wordmark, a fluid 640-pixel white canvas, system fonts, and inline
styles built from TypeScript design tokens. The lightweight renderer keeps
production rendering and synthetic previews on the same code path.

The supported designs cover verification links and codes, sign-in codes,
reset links and codes, password-change codes and confirmations, welcome and
new-sign-in notices, signing and approval invitations, sequential notices,
manual signing reminders, signing and approval receipts, creator activity
notices, and completed agreements. A manual resend uses reminder wording.
Reissued agreements use the existing invitation for their new revision.
Decline, void, and expiration remain document events without email templates.

## Completed-envelope notifications

The finalization transaction queues one `ENVELOPE_FINALIZED` outbox event. The
outbox worker sends a completion email to the envelope creator and to each
recipient who completed signing or was included as a CC. Each message contains
a recipient-scoped link that expires seven days after completion. Recipients
can download the signed PDF; only the creator's link permits downloading the
audit certificate. The email opens the existing completed-document screen, where
authorized creators can download the certificate when it is ready. Storage URLs
are generated on demand and expire within five minutes.

Completion messages use the same configured provider and delivery modes as
invitations. Provider acceptance and terminal delivery failures appear in the
owner-authorized envelope activity feed. Retries preserve per-recipient
checkpoints. Resend supports provider idempotency keys, while SES uses the outbox
send guard described in the SES guide. Provider acceptance alone confirms
submission.

## Local development

Set `EMAIL_PROVIDER=console` in the local environment. The development
outbox writes full messages to `server/.zep-dot-email-outbox.jsonl`; links in
verification and reset messages contain the opaque one-time token. The file is
gitignored and must not be copied into logs, issues, or shared collections.
The console provider is available in development and test environments.

Run the outbox worker in a second terminal if the workflow worker is not already
running:

```powershell
cd server
npm run worker:outbox:watch
```

The outbox watch command reloads email templates when source files change.
Use one local email worker when checking inbox styling. A process started
with the previous outbox watch command can keep sending the older layout until
it exits. Previously accepted messages retain the markup they were sent with.

The API and worker read `.env` when they start. Restart both after changing
`EMAIL_PROVIDER`, provider credentials, `EMAIL_FROM`, or
`INVITATION_ENCRYPTION_KEY`; they must use the same invitation key.

Vercel uses signed QStash callbacks for queued work and a QStash reconciliation
schedule. See [Phase 8.16 deployment](phase-8.16-qstash.md) for configuration.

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
send real messages locally, use the SES guide above or configure Resend using the
server environment variables below. A send response means the event was queued. The envelope page
reports when the configured provider accepts it.
Resend's `resend.dev` testing sender can only deliver to the email address
associated with your Resend account. For invitations to other recipients,
verify a domain in Resend and set `EMAIL_FROM` to an address on that domain.

`EMAIL_PROVIDER=none` disables provider delivery. Operations that require
email (registration, verification resend, and password reset request) return a
service-unavailable error rather than claiming that an email was sent.

## Resend rollback on Vercel

1. Verify the sending domain in Resend and create an API key restricted to
   sending email where possible.
2. In Vercel, open the project **Settings → Environment Variables** and add:
   - `EMAIL_PROVIDER=resend`
   - `RESEND_API_KEY` (enter it directly in Vercel; do not put it in source
     control or chat)
   - `EMAIL_FROM` using an address on the verified domain, for example
     `Zep Docx <noreply@example.com>`
   - `INVITATION_ENCRYPTION_KEY` as a stable 32-byte key encoded as 64 hex
     characters; the API and outbox worker must use the same value
   - `CLIENT_URL` as the HTTPS URL of the frontend
3. Optionally add `EMAIL_REPLY_TO` and `EMAIL_SUPPORT_EMAIL`.
4. Apply the variables to the deployment environments you use, then redeploy.
5. For non-Vercel deployments, run `npm run worker:outbox` on a scheduled
   worker, or `npm run worker:outbox:watch` in a persistent worker process.
   The API does not start this worker automatically.

The application validates that production uses HTTPS for `CLIENT_URL`, rejects
the development outbox in production, and requires both `RESEND_API_KEY` and
`EMAIL_FROM` when Resend is selected. `EMAIL_TIMEOUT_MS` defaults to 10 seconds
and can be set from 1,000 to 30,000 milliseconds.

Resend API acceptance is not proof of delivery. The additive
`AuthPayload.emailDeliveryStatus` field reports `QUEUED`, `ACCEPTED`, `FAILED`, or
`NOT_SENT`. Status responses omit provider error details and tokens. Delivery status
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

The command writes 18 standalone files to `server/docs/email-previews/` using
fictional sample data and non-working tokens. Open the generated HTML directly
in a browser to inspect desktop and narrow layouts. Preview generation uses
only the renderer and does not connect to the database or to a mail provider.

For an inbox check, explicitly run the SES preview smoke test from PowerShell.
Set up the local SES profile and replace the example with the verified
`EMAIL_FROM` address. The smoke command sends the selected synthetic fixture
to that same mailbox. Use an HTML preview filename without `.html` as the
template name. The default smoke test sends the styled welcome preview. Select
`--stage sdk` or `--stage adapter` for the small transport diagnostic message.

```powershell
$env:AWS_PROFILE = "zep-personal"
$env:EMAIL_PROVIDER = "ses"
npm.cmd run email:smoke:ses -- verified-sender@example.com --confirm-verified --stage preview --template signing-invitation
```

The HTML uses presentation tables, a fixed-width Outlook fallback, a table
button, and a second text link. Mobile spacing and dark colors are progressive
enhancements. Some clients can adjust colors, square off buttons, or ignore
media queries. Inbox rendering across Gmail, Outlook, Apple Mail and mobile
clients requires a manual check. An SES message ID confirms acceptance.
[Microsoft's Outlook rendering notes](https://learn.microsoft.com/en-us/dynamics365/customer-insights/journeys/email-troubleshoot-rendering)

Run focused email tests and the normal backend checks with:

```powershell
npx vitest run src/infrastructure/email
npm run typecheck
npm run build
```

### Redesign files and verification

| Area | Files |
| --- | --- |
| Theme and renderer | `src/infrastructure/email/email.theme.ts`, `email.layout.ts`, `email.templates.ts` |
| Delivery integration | `src/infrastructure/email/email.service.ts`, `email.types.ts`, `src/config/env.ts`, `.env.example` |
| Invitation wording | `src/modules/revisions/revision.service.ts`, `src/modules/signing/signing.service.ts`, `src/workers/outbox.worker.ts` |
| Synthetic previews and manual smoke test | `src/infrastructure/email/email.previews.ts`, `scripts/generate-email-previews.ts`, `src/scripts/smoke-ses.ts`, `docs/email-previews/*.html` |
| Tests | `email.templates.test.ts`, `email.service.test.ts`, `signing.service.test.ts`, `outbox.worker.test.ts` |

All 228 backend tests passed across 48 files. TypeScript, the production build,
and the whitespace check passed. The server has no lint script. The preview
command generated 18 HTML files, and the smoke command rejected a run without
explicit confirmation. This redesign added no dependencies. Desktop and mobile
screenshots and live inbox rendering remain unverified.
