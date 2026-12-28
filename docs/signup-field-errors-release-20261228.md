# Signup field validation release — 2026-12-28

## Scope

The configured Cognito pool requires `email`, `given_name` and `family_name`. The signup route and Angular form previously allowed lastName to be omitted. Signup now returns field-specific validation details before calling Cognito; recognized provider errors also map to safe field messages.

Backend source commit: `1065436` on `feature/cognito-social-auth`. Angular source commit: `9757de1` on `feature/cognito-sign-in-ui`. The Angular source was synced to GitHub, not deployed by this release.

## API deployment

- Function: `zep-docx-dev-api`, region `us-east-1`.
- Production API Gateway invokes the unqualified function, serving `$LATEST`.
- Published version: `1`; latest update status `Successful`, state `Active`.
- Original package CodeSha256: `FJMdeJPKqsN2JfVMxBy80FdepNScpMz28CD1x1oWlpI=`.
- Released package CodeSha256: `4BKEJfiPj5VtSRHWh8SXuucrznAobd89yBHzCcoM3Ns=`.
- Artifact: `s3://cdk-hnb659fds-assets-718468742783-us-east-1/releases/signup-field-errors-20261228/signup-api.zip`.

The live package predates the feature branch's social authentication and observability changes. To keep this deployment scoped, the source diff for the signup fix was compiled and applied to the original deployed JavaScript modules. The package preserves the original Linux dependencies and all other files. All 13,978 archive entries were compared by uncompressed content SHA-256: only `dist/modules/auth/cognito-auth-router.js` and `dist/modules/auth/cognito-client.js` changed. Both replacement modules passed JavaScript syntax checks.

This was a direct, revision-guarded Lambda code update, not a CloudFormation deployment. The CloudFormation code reference remains unchanged. Future CDK releases must include the signup fix to preserve it. No worker, IAM, API Gateway, environment, database or migration changes were applied. The existing API email configuration was preserved.

## Verification

- Backend type checking passed; 34 focused Cognito adapter/router tests passed using mocked services.
- Live REST health: 200.
- Live GraphQL health: 200, `health.success=true`.
- Live signup with deliberately invalid email/password/firstName and omitted lastName: 400, `BAD_USER_INPUT`, with separate details for email, password, firstName and lastName. The lastName message is `Enter your last name.`
- Live responses include `Access-Control-Allow-Origin: http://localhost:4200` and `Access-Control-Allow-Credentials: true`.
- No real signup, confirmation email, invitation or application database mutation was used for verification. Invalid signup data is rejected before the rate limiter and Cognito signup call.

The original package was downloaded and verified against the original live CodeSha256 before deployment. A rollback copy and package manifests are retained locally under `artifacts/signup-field-errors-20261228/`; these binary artifacts are not committed to GitHub. To roll back, stage that verified original package in the existing artifact bucket and update only this API function with the current revision guard, then repeat health checks.
