# Authentication and authorization

Account endpoints are under `/api/auth`. Signup, confirmation, resend, login, password recovery, password change, and session management use Cognito. The backend provisions the application user by Cognito identity and enforces active application sessions and roles.

- Account writes under `/api/auth` require a trusted `Origin` and JSON. Login accepts `email` and `password`. Signup also requires `firstName`. Confirmation accepts `email` and the Cognito `code`. Reset accepts `email`, `code`, and the new `password`.
- Successful login returns `accessToken` and the public user profile. A TOTP challenge returns HTTP 202. MFA and refresh rely on Secure, HttpOnly cookies. Keep the cookie jar enabled for those flows on HTTPS.
- Send `Authorization: Bearer <accessToken>` to protected workspace REST and GraphQL operations. The backend resolves workspace ownership or administrator privileges for each operation. An account token does not establish signing-recipient scope.
- Recipient REST uses `X-Signing-Credential` after invitation exchange. GraphQL signing operations declare their own credential arguments. Completion links grant separate, scoped access to available artifacts.

For a local unauthenticated check, `GET /api/auth/me` returns HTTP 401 with code `UNAUTHENTICATED`. See the [REST routes](rest.md) and [Postman setup](postman.md).
