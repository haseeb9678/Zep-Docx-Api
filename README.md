# Zep-Dot — Electronic Signature Platform

## 1. Project Overview

Zep-Dot is a secure, scalable and cloud-ready electronic signature platform designed to simplify digital document management and signing workflows.

The platform enables individuals and organizations to upload documents, configure recipients, request electronic signatures, track document status and securely manage completed agreements.

The application follows a modular, feature-based architecture with a focus on maintainability, security, performance efficiency, scalability and AWS cost optimization.

## 2. Project Information

| Attribute            | Description                                |
| -------------------- | ------------------------------------------ |
| Project Name         | Zep-Dot                                    |
| Project Type         | Electronic Signature Platform              |
| Architecture         | Modular Monolith                           |
| Backend Architecture | Feature-Based Architecture                 |
| API Architecture     | REST and GraphQL                           |
| Database             | PostgreSQL                                 |
| Cloud Provider       | Amazon Web Services (AWS)                  |
| Development Status   | Under Active Development                   |
| Current Phase        | Backend Foundation and Architecture Review |

## 3. Technology Stack

| Category                     | Technology                    |
| ---------------------------- | ----------------------------- |
| Frontend                     | Angular (Planned)             |
| Programming Language         | TypeScript                    |
| Runtime Environment          | Node.js                       |
| Backend Framework            | Express.js 5                  |
| REST API                     | Express.js                    |
| GraphQL API                  | Apollo Server                 |
| Database                     | PostgreSQL                    |
| Development Database Hosting | Neon                          |
| ORM                          | Prisma                        |
| Input Validation             | Zod                           |
| Logging                      | Pino                          |
| HTTP Security                | Helmet                        |
| Authentication               | JWT and AWS Cognito (Planned) |
| Password Hashing             | Argon2id (Planned)            |
| Object Storage               | Amazon S3 (Planned)           |
| Email Service                | Amazon SES (Planned)          |
| Background Processing        | Amazon SQS (Planned)          |
| Monitoring                   | Amazon CloudWatch (Planned)   |
| Version Control              | Git and GitHub                |

## 4. Core Features

| Feature               | Description                                          |
| --------------------- | ---------------------------------------------------- |
| Authentication        | Secure registration, login and session management    |
| Authorization         | Role-based access control and resource permissions   |
| User Management       | User profiles and account management                 |
| Document Management   | Upload, organize and manage documents                |
| Document Editor       | Configure signature fields and recipient information |
| Recipient Management  | Manage signers and signing order                     |
| Electronic Signatures | Secure electronic document signing                   |
| Document Tracking     | Track document and signing status                    |
| Templates             | Create and reuse document templates                  |
| Audit Trail           | Record document-related activities and events        |
| Notifications         | Email notifications and signing reminders            |
| Public API            | REST API for third-party integrations                |
| Administration        | Administrative controls and platform management      |

Core business features are planned and will be implemented incrementally.

## 5. Project Structure

```text
Zep-Dot/
│
├── client/                         # Angular frontend (planned)
│
├── docs/                           # Technical documentation
│
├── server/                         # Backend application
│   │
│   ├── prisma/
│   │   ├── migrations/             # Database migration history
│   │   └── schema.prisma           # Database models
│   │
│   ├── src/
│   │   │
│   │   ├── common/
│   │   │   ├── errors/             # Custom errors and normalization
│   │   │   ├── guards/             # Authentication guards
│   │   │   ├── middleware/         # Global Express middleware
│   │   │   └── utils/              # Shared utility functions
│   │   │
│   │   ├── config/
│   │   │   ├── env.ts              # Environment validation
│   │   │   └── logger.ts           # Logging configuration
│   │   │
│   │   ├── generated/
│   │   │   └── prisma/             # Generated Prisma Client
│   │   │
│   │   ├── graphql/
│   │   │   ├── apollo.ts           # Apollo Server configuration
│   │   │   ├── context.ts          # Request-specific context
│   │   │   ├── schema.ts           # Combined GraphQL schemas
│   │   │   └── resolvers.ts        # Combined GraphQL resolvers
│   │   │
│   │   ├── infrastructure/
│   │   │   └── database/
│   │   │       └── prisma.ts       # Database connection and client
│   │   │
│   │   ├── modules/
│   │   │   │
│   │   │   ├── health/
│   │   │   │   ├── health.schema.ts
│   │   │   │   ├── health.resolver.ts
│   │   │   │   ├── health.service.ts
│   │   │   │   ├── health.routes.ts
│   │   │   │   ├── health.metrics.ts
│   │   │   │   └── health.template.ts
│   │   │   │
│   │   │   └── users/
│   │   │       ├── user.schema.ts
│   │   │       ├── user.resolver.ts
│   │   │       ├── user.service.ts
│   │   │       ├── user.repository.ts
│   │   │       ├── user.validation.ts
│   │   │       └── user.types.ts
│   │   │
│   │   ├── app.ts                  # Express application setup
│   │   └── server.ts               # Application entry point
│   │
│   ├── .env.example                # Environment variable template
│   ├── .gitignore
│   ├── package.json
│   ├── package-lock.json
│   ├── prisma7.config.ts
│   └── tsconfig.json
│
├── .gitignore
└── README.md
```

## 6. Architecture Overview

The backend follows a layered, feature-based modular architecture. Each feature maintains its own schema, resolvers, services, repositories, validation schemas and types where applicable.

### Request Lifecycle

```text
Client Application
        |
        v
Express / Apollo Server
        |
        v
Security and Authentication
        |
        v
Controller / Resolver
        |
        v
Service Layer
        |
        v
Repository Layer
        |
        v
Prisma ORM
        |
        v
PostgreSQL Database
```

### Architectural Responsibilities

| Layer          | Responsibility                                         |
| -------------- | ------------------------------------------------------ |
| Controller     | Handles REST API requests and responses                |
| Resolver       | Handles GraphQL queries and mutations                  |
| Service        | Contains business logic and application rules          |
| Repository     | Handles database operations                            |
| Schema         | Defines GraphQL API contracts                          |
| Validation     | Validates and normalizes incoming data                 |
| Types          | Defines TypeScript interfaces and types                |
| Guards         | Enforces authentication and authorization requirements |
| Middleware     | Handles cross-cutting HTTP concerns                    |
| Infrastructure | Manages external services and database connections     |
| Configuration  | Manages application and environment settings           |

REST and GraphQL share the same service and repository layers to avoid duplication of business logic.

## 7. Getting Started

### Prerequisites

| Requirement | Recommended              |
| ----------- | ------------------------ |
| Node.js     | Version 24 LTS           |
| npm         | Compatible version       |
| Git         | Installed                |
| PostgreSQL  | Local or hosted instance |
| Code Editor | Visual Studio Code       |

### Clone the Repository

```bash
git clone https://github.com/YOUR_USERNAME/Zep-Dot.git

cd Zep-Dot

git switch develop
```

### Install Dependencies

```bash
cd server

npm install
```

### Configure Environment Variables

Create a `.env` file inside the server directory using `.env.example` as a reference.

```env
NODE_ENV=development
PORT=5000

CLIENT_URL=http://localhost:4200

LOG_LEVEL=debug

DATABASE_URL="YOUR_POOLED_DATABASE_URL"
DIRECT_URL="YOUR_DIRECT_DATABASE_URL"

DB_POOL_MAX=5
```

| Variable     | Description                                           |
| ------------ | ----------------------------------------------------- |
| NODE_ENV     | Application environment                               |
| PORT         | Backend server port                                   |
| CLIENT_URL   | Allowed frontend origin                               |
| LOG_LEVEL    | Application logging level                             |
| DATABASE_URL | Runtime PostgreSQL connection URL                     |
| DIRECT_URL   | Direct database connection for migrations             |
| DB_POOL_MAX  | Maximum database connections per application instance |

Never commit environment credentials to version control.

### Database Setup

Configure a dedicated development database before applying migrations.

```bash
npx prisma generate

npx prisma migrate deploy
```

### Start Development Server

```bash
npm run dev
```

The backend will be available at:

```text
http://localhost:5000
```

## 8. Available Commands

| Command               | Description                                   |
| --------------------- | --------------------------------------------- |
| `npm run dev`         | Start development server                      |
| `npm run build`       | Generate Prisma Client and compile TypeScript |
| `npm start`           | Start compiled application                    |
| `npm run typecheck`   | Perform TypeScript type checking              |
| `npm run db:generate` | Generate Prisma Client                        |
| `npm run db:validate` | Validate Prisma schema                        |
| `npm run db:status`   | Check database migration status               |
| `npm run db:deploy`   | Apply pending database migrations             |
| `npm run db:studio`   | Open Prisma Studio                            |

## 9. API Endpoints

| Method | Endpoint            | Description                      |
| ------ | ------------------- | -------------------------------- |
| GET    | `/`                 | Application welcome endpoint     |
| GET    | `/health`           | Server health status             |
| GET    | `/health/dashboard` | Development monitoring dashboard |
| POST   | `/graphql`          | GraphQL API endpoint             |

The monitoring dashboard is available only in the development environment.

### GraphQL Operations

| Operation       | Type     | Description                         |
| --------------- | -------- | ----------------------------------- |
| health          | Query    | Retrieve application health status  |
| me              | Query    | Retrieve authenticated user profile |
| updateMyProfile | Mutation | Update authenticated user profile   |

The user profile operations remain protected and inaccessible until authentication is implemented.

## 10. API Response Standards

The application follows consistent response conventions while maintaining native REST and GraphQL response structures.

### REST Success Response

```json
{
  "success": true,
  "message": "Operation completed successfully",
  "data": {}
}
```

### REST Error Response

```json
{
  "success": false,
  "message": "Authentication required",
  "error": {
    "code": "UNAUTHENTICATED"
  }
}
```

### GraphQL Success Response

```json
{
  "data": {
    "health": {
      "success": true,
      "message": "Server is running successfully"
    }
  }
}
```

### GraphQL Error Response

```json
{
  "errors": [
    {
      "message": "Authentication required",
      "locations": [
        {
          "line": 2,
          "column": 5
        }
      ],
      "path": ["me"],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "statusCode": 401
      }
    }
  ],
  "data": null
}
```

GraphQL extension status codes represent application-level error metadata and do not necessarily match the actual HTTP response status.

### Standard Error Codes

| Status Code | Error Code             |
| ----------- | ---------------------- |
| 400         | BAD_USER_INPUT         |
| 401         | UNAUTHENTICATED        |
| 403         | FORBIDDEN              |
| 404         | NOT_FOUND              |
| 409         | CONFLICT               |
| 413         | PAYLOAD_TOO_LARGE      |
| 415         | UNSUPPORTED_MEDIA_TYPE |
| 429         | TOO_MANY_REQUESTS      |
| 500         | INTERNAL_SERVER_ERROR  |
| 503         | SERVICE_UNAVAILABLE    |

## 11. Security and Performance

| Practice                   | Purpose                                         |
| -------------------------- | ----------------------------------------------- |
| Environment Validation     | Prevent invalid application configuration       |
| Helmet                     | Configure secure HTTP headers                   |
| CORS                       | Restrict permitted browser origins              |
| Zod Validation             | Validate and sanitize supported input fields    |
| Centralized Error Handling | Maintain consistent and safe error responses    |
| Structured Logging         | Improve application monitoring and debugging    |
| Connection Pooling         | Manage database connection usage                |
| Selective Database Queries | Avoid retrieving unnecessary fields             |
| Authentication Guards      | Protect restricted API operations               |
| Graceful Shutdown          | Safely release application resources            |
| Rate Limiting              | Prevent excessive requests (planned)            |
| Role-Based Access Control  | Restrict privileged operations (planned)        |
| GraphQL Complexity Limits  | Control expensive operations (planned)          |
| Presigned Upload URLs      | Reduce backend file-transfer overhead (planned) |

## 12. Cloud Infrastructure

The application is designed for future deployment on AWS.

| AWS Service         | Intended Responsibility                   |
| ------------------- | ----------------------------------------- |
| Amazon EC2 / ECS    | Backend application hosting               |
| Amazon RDS          | Managed PostgreSQL database               |
| Amazon S3           | Document and file storage                 |
| Amazon CloudFront   | Content delivery                          |
| Amazon Cognito      | Authentication and identity management    |
| Amazon SES          | Transactional emails                      |
| Amazon SQS          | Asynchronous background processing        |
| AWS Lambda          | Event-driven processing where appropriate |
| AWS KMS             | Cryptographic key management              |
| Amazon CloudWatch   | Application monitoring and logging        |
| AWS Secrets Manager | Secure credential management              |

The final infrastructure configuration will be selected according to application requirements, security, traffic patterns and operational costs.

## 13. Development Progress

| Module                       | Status      |
| ---------------------------- | ----------- |
| Project Initialization       | Implemented |
| Express Server Configuration | Implemented |
| Environment Configuration    | Implemented |
| Security Middleware          | Implemented |
| Structured Logging           | Implemented |
| GraphQL Integration          | Implemented |
| PostgreSQL Integration       | Implemented |
| Prisma Configuration         | Implemented |
| User Database Models         | Implemented |
| Centralized Error Handling   | Implemented |
| Standard API Responses       | Implemented |
| Server Monitoring Dashboard  | Implemented |
| Users Module                 | In Progress |
| Authentication               | Planned     |
| Authorization                | Planned     |
| Document Management          | Planned     |
| Electronic Signatures        | Planned     |
| Recipient Management         | Planned     |
| Audit Trail                  | Planned     |
| Automated Testing            | Planned     |
| AWS Deployment               | Planned     |
| CI/CD Pipeline               | Planned     |

Implemented components remain subject to technical review and testing.

## 14. Branching Strategy

The project uses a lightweight branching strategy to simplify development and collaboration.

| Branch    | Purpose                              |
| --------- | ------------------------------------ |
| `main`    | Stable and reviewed application code |
| `develop` | Active development and integration   |

### Development Workflow

1. Perform development on the `develop` branch.
2. Commit and push completed changes.
3. Create a pull request from `develop` to `main`.
4. Request senior developer review.
5. Address review feedback.
6. Merge approved changes into `main`.

## 15. Commit Conventions

The project follows Conventional Commits for maintaining a clear and understandable commit history.

| Prefix   | Purpose                              |
| -------- | ------------------------------------ |
| feat     | Introduce a new feature              |
| fix      | Resolve a bug                        |
| refactor | Improve existing code structure      |
| docs     | Update documentation                 |
| chore    | Update configuration or dependencies |
| test     | Add or update tests                  |
| perf     | Improve application performance      |
| ci       | Update CI/CD configuration           |

Example:

```bash
git commit -m "feat: implement user authentication"

git commit -m "refactor: improve error handling"

git commit -m "docs: update project documentation"
```

## 16. Contribution Guidelines

- Follow the established feature-based architecture.
- Maintain consistent naming and coding conventions.
- Reuse shared services, utilities and error handlers.
- Validate incoming data before processing.
- Never commit credentials or sensitive information.
- Perform type checking before pushing changes.
- Document significant architectural decisions.
- Obtain technical approval before merging into the main branch.

## 17. Project Status

Zep-Dot is currently under active development. The initial backend foundation is being prepared for technical review before proceeding with authentication, authorization and core electronic signature workflows.

The primary engineering objectives are security, scalability, maintainability, performance efficiency, low latency and cloud cost optimization.

---

**Zep-Dot | Electronic Signature Platform**
