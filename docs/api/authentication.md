# Authentication and authorization

Account endpoints are under `/api/auth`. Signup, confirmation, resend, login, password recovery, password change, and session management use Cognito. The backend provisions the application user by Cognito identity and enforces active application sessions and roles.

- Account writes under `/api/auth` require a trusted `Origin` and JSON. Login accepts `email` and `password`. Signup also requires `firstName` and `lastName`. Confirmation accepts `email` and the Cognito `code`. Reset accepts `email`, `code`, and the new `password`.
- Signup with an existing email returns HTTP 409 (`CONFLICT`) with an `email` entry in `error.details`: `An account already exists with this email. Log in or reset your password.` The signup form stays open and displays the email error; it does not move to verification. Invalid signup fields return HTTP 400 with their own field details.
- Successful login returns `accessToken` and the public user profile. A TOTP challenge returns HTTP 202. MFA and refresh rely on Secure, HttpOnly cookies. Keep the cookie jar enabled for those flows on HTTPS.
- Send `Authorization: Bearer <accessToken>` to protected workspace REST and GraphQL operations. The backend resolves workspace ownership or administrator privileges for each operation. An account token does not establish signing-recipient scope.
- Recipient REST uses `X-Signing-Credential` after invitation exchange. GraphQL signing operations declare their own credential arguments. Completion links grant separate, scoped access to available artifacts.

For a local unauthenticated check, `GET /api/auth/me` returns HTTP 401 with code `UNAUTHENTICATED`. See the [REST routes](rest.md) and [Postman setup](postman.md).

## Sign in with Google or Facebook

- `GET /api/auth/social/providers` returns the enabled provider names for the requesting origin. An empty array means the frontend uses email/password only.
- `POST /api/auth/social/start` takes `{"provider":"Google"}` or `{"provider":"Facebook"}`. The response contains `authorizationUrl`, which the browser opens while keeping the HttpOnly transaction cookie. Linking from Settings sends `link: true` and the current Bearer token. Sign in again if the last authentication was more than five minutes ago.
- Cognito redirects to the Angular `/auth/callback` route. The browser clears the callback query from its address bar and sends `state` and `code` to `POST /api/auth/social/finish` with credentials. The response uses the existing session format plus `linked`. An unsuccessful provider response can send only `state` to clear the transaction.
- The API checks exact origin, five-minute state, PKCE, issuer, client, token type, nonce, provider identity, email verification, and the matching Cognito access-token profile before issuing a session. Expired or unverifiable callbacks return 401 and require a fresh attempt.
- A verified email matching an existing account returns 409 until the user signs in with their existing method and links from Settings. Linking requires a live session and the same verified email and leaves the canonical user ID intact. The same Cognito subject can belong to only one application user. New users are ordinary workspace users.
- App logout revokes the application session and the Cognito refresh token. The authorization request asks for fresh authentication. Clearing the hosted browser session is a separate Cognito logout step.

See [Cognito federation setup](../architecture/cognito-federation.md) for provider prerequisites, database review, and the release checklist.
