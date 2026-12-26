# Zep Docx — Security and Logging

> Historical record. See the [current documentation](../../README.md) for supported contracts and operational guidance.

## Objective

Establish a lightweight, secure and observable backend foundation compatible with local development and AWS production deployment.

## Technologies

| Technology  | Responsibility                     |
| ----------- | ---------------------------------- |
| Helmet      | HTTP security headers              |
| CORS        | Browser cross-origin access policy |
| Pino        | Structured application logging     |
| Pino HTTP   | HTTP request logging               |
| Pino Pretty | Development log formatting         |

## Security practices

- Disable the X-Powered-By header.
- Configure HTTP security headers.
- Restrict approved browser origins through environment configuration.
- Limit JSON request bodies to 1 MB.
- Avoid logging confidential documents, credentials and signing URLs.
- Redact configured sensitive logging fields.

## Logging strategy

Development uses human-readable logs. Production uses structured JSON logs written to standard output.

Routine health-check request logging is disabled to reduce unnecessary log ingestion.

## Environment variables

| Variable   | Purpose                  |
| ---------- | ------------------------ |
| CLIENT_URL | Approved frontend origin |
| LOG_LEVEL  | Minimum logging severity |
| NODE_ENV   | Application environment  |

## AWS compatibility

Production logs will be collected through Amazon CloudWatch Logs using deployment-level configuration. Log retention and verbosity will be configured to control operational costs.

## Pending security features

- Authentication and authorization
- Rate limiting
- Centralized error handling
- Graceful shutdown
- GraphQL operation complexity limits
- Document ownership validation
- Security testing
