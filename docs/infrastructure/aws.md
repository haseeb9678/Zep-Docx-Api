# AWS infrastructure and deployment

The production stage is `https://1fvzusb0vd.execute-api.us-east-1.amazonaws.com/production` in `us-east-1`. `ZepDocxDevApiStack` manages a Regional API Gateway REST API with explicit resources and methods and an existing greedy fallback. All methods use REST v1 Lambda proxy integration to `zep-docx-dev-api`. The fallback remains for the staged migration. The API and stage identifiers were preserved during the explicit route release.

The API Lambda uses private RDS and writes application state and durable job records. SQS and its DLQ support a separate private Node.js worker for file verification, PDF finalization, and document notification work. API and worker packages, configuration, permissions, and deployment reviews have separate responsibilities. The frontend is hosted separately in Amplify.

Use the [CDK and AWS runbook](../../aws/README.md). Before deployment, verify the account, stack and intended artifacts, review the CloudFormation scope and rollback evidence, and keep database, SES, and worker changes separately approved. After deployment, verify health, application authorization, the production stage tree, and Amplify preflights. The API-only route release did not validate an end-to-end customer signing or inbox-delivery flow.

[REST inventory](../api/rest.md) · [Release endpoint evidence](../api-release-endpoint-inventory.md) · [RDS grant review](../api-release-rds-grant-review.md)
