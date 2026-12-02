# Zep Docx Server

The Zep Docx server is a TypeScript API built with Express, Apollo GraphQL, Prisma, and PostgreSQL. It currently provides account authentication, user profile operations, email delivery, health checks, and server-side security and rate limiting.

Document upload, document management, and electronic-signature operations are not part of the current server API.

## Current capabilities

- Local account registration and login, JWT access tokens, and HttpOnly refresh-token cookies.
- Email verification, password reset and change, session revocation, and linked identity management.
- Google and GitHub OAuth routes when provider credentials are configured.
- Authenticated user profile queries and updates through GraphQL.
- Email delivery through the development console outbox or Resend.
- REST and GraphQL health endpoints, including a development-only monitoring dashboard.
- Request IDs, structured logging, security headers, CORS validation, API and login rate limits, and GraphQL operation limits.

## Technology

- Node.js 24 and TypeScript
- Express 5 and Apollo Server 5
- GraphQL
- Prisma 7 and PostgreSQL
- Zod, Argon2, and JOSE
- Pino and Vitest

## Local setup

Requirements: Node.js 24, npm, and a PostgreSQL database.

From the repository root:

```powershell
cd server
npm install
if (-not (Test-Path .env)) {
  Copy-Item .env.example .env
}
```

Configure `.env` with:

| Variable | Purpose |
|---|---|
| `CLIENT_URL` | Trusted frontend origin |
| `DATABASE_URL` | PostgreSQL connection used by the application |
| `DIRECT_URL` | Direct PostgreSQL connection used by Prisma commands |
| `JWT_SECRET` | 128-character hexadecimal signing secret |

`PORT` defaults to `5000` in `.env.example`. `EMAIL_DELIVERY_MODE=console` writes development email messages to the local outbox. Resend delivery uses `EMAIL_DELIVERY_MODE=resend`, `RESEND_API_KEY`, and `EMAIL_FROM`. Google and GitHub OAuth require their respective client ID, secret, and callback URL settings.

Keep `.env` and all credentials out of version control.

Generate Prisma Client, apply database migrations, and start the development server:

```powershell
npm run db:generate
npm run db:deploy
npm run dev
```

The server listens at `http://localhost:5000` with the example configuration. Prisma commands, including Studio, should be run from the `server` directory.

## Available commands

| Command | Description |
|---|---|
| `npm run dev` | Start the development server with watch mode |
| `npm run build` | Generate Prisma Client and compile TypeScript |
| `npm start` | Start the compiled server |
| `npm run typecheck` | Type-check without emitting files |
| `npm test` | Run server tests |
| `npm run test:coverage` | Run tests with coverage |
| `npm run db:generate` | Generate Prisma Client |
| `npm run db:validate` | Validate the Prisma schema |
| `npm run db:status` | Check migration status |
| `npm run db:deploy` | Apply pending migrations |
| `npm run db:studio` | Open Prisma Studio |
| `npm run email:preview` | Generate the email preview files |

## HTTP routes

| Method | Route | Description |
|---|---|---|
| `GET` | `/` | HTML API landing page |
| `GET` | `/health` | Health status |
| `GET` | `/health/dashboard` | Monitoring dashboard in development only |
| `POST` | `/graphql` | GraphQL API |
| `GET` | `/auth/google` | Start Google OAuth |
| `GET` | `/auth/google/callback` | Handle Google OAuth callback |
| `GET` | `/auth/github` | Start GitHub OAuth |
| `GET` | `/auth/github/callback` | Handle GitHub OAuth callback |

## GraphQL API

The GraphQL endpoint is `POST /graphql`. Queries include `health`, `me`, `mySessions`, and `myAuthIdentities`. Mutations include `register`, `login`, `refreshToken`, `verifyEmail`, `resendVerificationEmail`, `forgotPassword`, `resetPassword`, `logout`, `logoutAll`, `revokeSession`, `changePassword`, `unlinkIdentity`, and `updateMyProfile`.

Protected operations require an access token in the `Authorization: Bearer <accessToken>` header. Refresh tokens are sent in the HttpOnly cookie; do not put them in GraphQL variables. See the [authentication API testing guide](./docs/AUTH_API_TESTING.md) for request examples and the [email delivery guide](./docs/EMAIL_DELIVERY_IMPLEMENTATION.md) for delivery configuration.

## Database

The Prisma schema is in `prisma/schema.prisma`; migration history is in `prisma/migrations/`. Current models cover users, authentication identities, sessions, refresh-token history, and email verification/password-reset tokens.

## Source layout

```text
src/
  common/          Shared errors, guards, middleware, security, and utilities
  config/          Environment validation and logging
  graphql/         Apollo setup, context, schema, and resolvers
  infrastructure/  PostgreSQL and email providers
  modules/
    auth/          Authentication and OAuth
    health/        Health endpoints and monitoring
    home/          API landing page
    users/         User profile operations
prisma/
  migrations/
  schema.prisma
```
