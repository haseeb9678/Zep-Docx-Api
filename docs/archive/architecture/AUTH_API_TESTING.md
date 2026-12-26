# Zep Docx Authentication API Testing

> Historical record. See the [current documentation](../../README.md) for supported contracts and operational guidance.

## GraphQL endpoint

- Endpoint: `http://localhost:5000/graphql`
- HTTP method: `POST`
- Header: `Content-Type: application/json`
- Protected operations: `Authorization: Bearer <accessToken>`
- Refresh cookie: managed by the Postman cookie jar

The refresh cookie is HttpOnly and must not be copied into GraphQL variables.

## Mutations

### register

```graphql
mutation Register($input: RegisterInput!) {
  register(input: $input) {
    challengeId
    emailDeliveryStatus
    emailVerified
    session {
      accessToken
      user { id email role status }
    }
  }
}
```

Variables:

```json
{"input":{"email":"ada@example.com","password":"A-very-long-passphrase-2026","firstName":"Ada","lastName":"Lovelace"}}
```

Signup OTP is temporarily disabled by default (`AUTH_SIGNUP_OTP_ENABLED=false`).
With it disabled, registration creates an unverified account and returns
`emailVerified: false`, `challengeId: null`, and `session: null`. Sign in to
request the email verification code before accessing the workspace. Set
`AUTH_SIGNUP_OTP_ENABLED=true` to restore the OTP challenge during signup; the
response then contains a `challengeId` and still has `session: null`. Restart
the server after changing this setting.

`ACCEPTED` means the email provider accepted the request; it does not confirm
inbox delivery. `FAILED` means the account was created but the provider did not
accept the email. `NOT_SENT` means email was disabled or no login notification
was needed.

### signIn

```graphql
mutation SignIn($input: LoginInput!) {
  signIn(input: $input) {
    emailVerified
    session {
      accessToken
      emailDeliveryStatus
      user { id email role status }
    }
  }
}
```

Variables:

```json
{"input":{"email":"ada@example.com","password":"A-very-long-passphrase-2026"}}
```

Verified accounts receive a session immediately. Unverified accounts also
receive a session, but it is restricted to their profile, email verification,
and sign-out actions until verification is complete. Use the profile page's
**Verify now** action to request and submit the verification code.

### refreshToken

```graphql
mutation RefreshToken {
  refreshToken { accessToken user { id email role status } }
}
```

Variables: `{}`. Requires the refresh cookie. Reuse returns `401 UNAUTHENTICATED`.

### verifyEmail

```graphql
mutation VerifyEmail($token: String!) { verifyEmail(token: $token) }
```

In development, open the email in `server/.zep-dot-email-outbox.jsonl` and use
the verification link/token. Never place real reset or verification tokens in
logs or shared collections. In production, configure Resend as described in
[EMAIL_DELIVERY_IMPLEMENTATION.md](../operations/EMAIL_DELIVERY_IMPLEMENTATION.md).

Opening a verification link must not consume its token on `GET`; the frontend
must ask the user to confirm and then call this mutation.

### resendVerificationEmail

```graphql
mutation ResendVerificationEmail { resendVerificationEmail }
```

Protected by Bearer access token.

### forgotPassword

```graphql
mutation ForgotPassword($email: String!) { forgotPassword(email: $email) }
```

Variables: `{"email":"ada@example.com"}`. Always returns a generic request
acknowledgment, regardless of whether an account exists or the provider accepts
the message.

### resetPassword

```graphql
mutation ResetPassword($input: ResetPasswordInput!) {
  resetPassword(input: $input)
}
```

Variables:

```json
{"input":{"token":"<password-reset-token>","newPassword":"A-new-long-passphrase-2026"}}
```

Consumes the token and revokes all sessions.

### logout

```graphql
mutation Logout { logout }
```

Revokes the session identified by the access token and clears the refresh cookie.

### logoutAll

```graphql
mutation LogoutAll { logoutAll }
```

Revokes every active session.

### revokeSession

```graphql
mutation RevokeSession($sessionId: ID!) { revokeSession(sessionId: $sessionId) }
```

Protected; users may revoke only their own sessions.

### changePassword

First request a code using the authenticated account and its current password.

```graphql
mutation RequestPasswordChangeCode($currentPassword: String!) {
  requestPasswordChangeCode(currentPassword: $currentPassword)
}
```

Use the returned challenge ID and the code from the account email to submit the password change.

```graphql
mutation ChangePassword($input: ChangePasswordInput!) {
  changePassword(input: $input)
}
```

Variables:

```json
{"input":{"currentPassword":"A-very-long-passphrase-2026","newPassword":"A-new-long-passphrase-2026","challengeId":"<returned-challenge-id>","code":"<received-code>"}}
```

Consumes the code and revokes all sessions after success.

### unlinkIdentity

```graphql
mutation UnlinkIdentity($provider: String!) { unlinkIdentity(provider: $provider) }
```

Variables: `{"provider":"GOOGLE"}`. The last usable identity cannot be removed.

## Queries

```graphql
query Me { me { id email firstName lastName role status emailVerifiedAt } }
query Sessions { mySessions { id ipAddress userAgent createdAt expiresAt } }
query Identities { myAuthIdentities { id provider createdAt } }
```

## Postman sequence

1. Import the collection and environment.
2. Register. With signup OTP disabled, the account is created unverified.
3. Sign in and save the `accessToken` to `{{accessToken}}`.
4. For an unverified account, call `requestEmailVerificationCode`, then
   `verifyEmailCode` with the returned challenge ID and emailed code.
5. Inspect the `zep_dot_refresh` cookie in the cookie jar.
6. Call `me`, update profile, `mySessions`, and `refreshToken`.
7. Copy an isolated refresh cookie/session, refresh once, then retry the original refresh token to test replay.
8. Test invalid login and protected operations without the Bearer header.
9. Revoke a session, logout, and logout-all.
10. Test forgot password/reset and password change.
11. Configure OAuth credentials and open `/auth/google` or `/auth/github` in a browser.

Session lifetime is bounded by `SESSION_ABSOLUTE_LIFETIME_DAYS`; refresh lifetime is sliding every refresh.

## Rate limiting

The global API limiter defaults to 200 requests per IP per minute. Password
login also has an in-memory limiter: 5 attempts per normalized account and 20
attempts per IP in the default 15-minute window. Exceeding either login limit
returns `429 TOO_MANY_REQUESTS`. Configure `TRUST_PROXY_HOPS` to match the
deployment proxy chain so `req.ip` represents the client.

These counters exist only in the current Node process. On Vercel or any
multi-instance deployment they are per-instance and are not a global abuse
limit; replace the in-memory stores with a shared store before relying on
consistent limits at scale.
