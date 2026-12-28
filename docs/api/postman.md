# Backend fixture testing

Use the Local pair for fixture work and the Production pair for live inspection. Start in **API / Health and access checks**. The production collection opens account session operations only when `allowSessionChanges=true`. Production document, signing, and email mutations remain reference requests. Use a Postman runner that supports `pm.execution.skipRequest()`.

## Email configuration

| Setting | Local fixture value |
| --- | --- |
| `NODE_ENV` | `test` for a disposable loopback database. The usual `development` mode points to the shared RDS instance. |
| `DATABASE_URL` | A migrated disposable loopback database whose name ends in `_test`, with a port distinct from the RDS tunnel. |
| `PORT` | `7000` to match the supplied environment, or change `apiBase` to your local port. |
| `CLIENT_URL` | The account frontend, for example `http://localhost:4200`, `http://127.0.0.1:4200`, or an HTTPS frontend. |
| `SIGNING_FRONTEND_URL` | Optional document frontend. When blank, the backend uses `CLIENT_URL`. Set the same value on the fixture API and worker. |
| `CORS_ALLOWED_ORIGINS` | Includes the exact origin used by Postman's `frontendOrigin`. The default is the origin of `CLIENT_URL`. |
| `EMAIL_PROVIDER` | `console` for document email files, or `none` to suppress delivery. |
| `INVITATION_ENCRYPTION_KEY` | The same disposable 64-character hexadecimal key on the fixture API and worker. |
| `SQS_JOB_QUEUE_URL` | Leave empty for the local email processor. |
| `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`, `COGNITO_CLIENT_SECRET`, `COGNITO_RATE_LIMIT_KEY` | Use an isolated user pool, app client, and fixture credentials for auth tests. |

Cognito sends signup confirmations, confirmation resends, and password-reset codes. The backend sends those Cognito API requests without supplying a frontend URL. Use an approved fixture mailbox in an isolated Cognito pool because the application's console email provider does not intercept Cognito delivery.

Envelope invitations, sequential invitations, approval invitations, reminders, and completion emails use the document frontend. Welcome or account links use `CLIENT_URL`. Recipient-action notifications contain no document link. Run `npm run email:preview` to render synthetic examples. Once a fixture envelope has queued a document message, `npm run email:fixture:process` processes a batch against the disposable database and writes the rendered messages to the ignored `.zep-dot-email-outbox.jsonl`. That file contains private fixture links. Keep it out of exports and commits.

## Collection workflow

1. Start with health, preflight, and credential-rejection checks. Login returns a bearer access token for workspace REST and GraphQL, or an MFA challenge. Auth POSTs require a trusted `Origin` and JSON. Refresh, logout, and MFA use the Postman cookie jar against a trusted local HTTPS API URL because their cookies are Secure and HttpOnly. The signing requests use `X-Signing-Credential` and omit the workspace bearer token.
2. Run authenticated reads with a fixture account. Check that the loopback server is connected to the disposable database before enabling writes. Enable `allowFixtureMutations` only for the operation being tested. Set fixture IDs locally and use a fresh `idempotencyKey` for a new action. Reuse the key and payload for an uncertain retry.
3. For PDF uploads, configure a dedicated fixture bucket and enter its exact regional S3 hostname as `fixtureS3Host`. Set `pdfBytes` to the exact file length. Request the grant, select the same PDF in the binary PUT, confirm the upload, and check the asset reaches `READY` before attaching it. Verification requires a worker connected to the isolated database and storage.
4. Before issuing a fixture invitation, add the required fields in the fixture and reload the envelope to capture its current configuration version. Enable `allowFixtureEmail` only with isolated Cognito or console document delivery as appropriate. The envelope's recipient and signing fixture must be disposable.
5. For signing, supply the fixture invitation token and an assigned signature field ID. Enable `allowFixtureSigning` only on that fixture. Complete consent, adopt and save the fixture signature, validate, then submit. Finalization remains asynchronous and requires isolated storage and a worker. Use finalization status and artifacts to observe the result.

The local URL guard checks the request destination. Confirm the server's database, Cognito, storage, and queue targets separately before enabling fixtures.

Some retained issuance examples also check `allowSend`. Enable it only for the intended isolated fixture. Fill in the versions and IDs required by each example from the fixture responses.

## Imports

| Target | Collection | Environment |
| --- | --- | --- |
| Local | [Collection](../postman/Local/Local.postman_collection.json) | [Environment](../postman/Local/Local.postman_environment.json) |
| Production | [Collection](../postman/Production/Production.postman_collection.json) | [Environment](../postman/Production/Production.postman_environment.json) |
