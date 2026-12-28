# Legacy Vercel deployment

> Historical record. See the [current documentation](../../README.md) for supported contracts and operational guidance.

Keep the currently deployed Vercel version available until AWS verification and traffic cutover are approved. The new source targets private AWS RDS. Keep public RDS access disabled, and pause pushes or merges that would redeploy this revision to Vercel.

## Frontend origin configuration

Set `CLIENT_URL` to the default web application and list the exact allowed browser origins in `CORS_ALLOWED_ORIGINS`. Additional OAuth return origins require `TRUSTED_FRONTEND_ORIGINS`. Provider callbacks continue to target the backend callback routes. Verify browser cookies, OAuth, direct REST and GraphQL calls, and any custom domains during the later full application release.

## Retirement sequence

1. Keep the current Vercel artifact, deployment configuration, and rollback access through the health-only AWS release.
2. Review the full application release, restricted CRUD grants, and traffic plan separately. The health-only API cannot serve existing application traffic.
3. After the full AWS backend is verified, approve the client/API and OAuth callback cutover. Monitor auth, signing, background jobs, and integrations. Preserve the prior routing for rollback.
4. Retire the Vercel backend only after approval and the agreed rollback window. Any external database retention or deletion decision requires separate approval. Keep Neon Object Storage until the S3 replacement has been verified.
