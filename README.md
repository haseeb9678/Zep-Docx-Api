# Zep docx backend

Zep docx manages PDF agreement preparation, approval, signing, and finalization. The backend runs on Node.js 24 with TypeScript, Express, Apollo GraphQL, Prisma, and PostgreSQL. AWS production uses API Gateway, API Lambda, and a separate queue worker.

Start with the [documentation index](docs/README.md) for architecture, API contracts, feature guides, deployment, and release evidence.

## Local setup

From the backend repository, install dependencies and copy the example configuration if you need a local environment file.

```powershell
npm ci
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm run db:generate
```

Configure the frontend origin and Cognito settings from the approved environment. Use the restricted development login and existing SSM tunnel if you are authorized to connect to the shared RDS instance. Start the tunnel with `npm run db:tunnel` and start the API with `npm run dev` in a second terminal. The example API port is 7000.

For isolated writes, configure `NODE_ENV=test` with a disposable loopback database and fixture dependencies. See [Postman fixture setup](docs/api/postman.md). Keep environment files and credentials out of Git.

## References

- [REST API](docs/api/rest.md) and [GraphQL API](docs/api/graphql.md)
- [Cognito authentication](docs/api/authentication.md) and [security](docs/architecture/security.md)
- [Database model](docs/architecture/database.md) and [AWS runbook](aws/README.md)
- [Email and workers](docs/infrastructure/email.md) and [historical records](docs/archive/README.md)

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Run local Express in watch mode |
| `npm run build` | Generate Prisma Client and compile TypeScript |
| `npm run typecheck` | Type-check without emitting files |
| `npm test` | Run the backend tests |
| `npm run db:validate` | Validate the Prisma schema |
| `npm run email:preview` | Render synthetic email previews |
| `npm run email:fixture:process` | Process document email using the disposable console fixture setup |
