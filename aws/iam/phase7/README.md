# Development deployment IAM policies

The two approved policy documents are live in account `718468742783`, region `us-east-1`. Execution policy v5 is the default, and `AWSCloudFormationReadOnlyAccess` is detached from the deploy role. The baseline files capture execution policy v4 and the previous deploy role `default` inline policy for comparison and rollback.

| Live policy | Applied change |
|---|---|
| `ZepDocx-CDKExecutionPolicy` | Replace `ManageRegionalHttpApi` with API management scoped to `5q3prtfti4`, its stages, routes, integrations and encoded tag paths. Gate `POST /apis` on the exact request API name `zep-docx-dev-api`. Carry forward v4's `AllowStageTagOnCreate` verbatim, including the region condition. All other statements carry forward. |
| `cdk-hnb659fds-deploy-role-718468742783-us-east-1` inline `default` | Scope stack writes, change sets, rollback, termination protection and stack reads to `ZepDocxDevApiStack/*`. Keep named CDK change-set event reads and named `CDKToolkit` reads. Remove stack refactor and cross-account artifact S3/KMS statements. Restrict `iam:PassRole` to the existing execution role, when passed to CloudFormation. Preserve the local staging bucket and bootstrap SSM reads. |
| `AWSCloudFormationReadOnlyAccess` on the CDK deployment role | Detach its account-wide CloudFormation read access after installing scoped reads in the inline policy. Leave the AWS managed policy itself and its other attachments intact. |

The live stack inventory showed only `ZepDocxDevApiStack` using this execution role. `CDKToolkit` has no service role assigned. The separate file publisher already limits its S3 permissions to the account's bootstrap bucket and is outside this change. The OIDC role, runtime role, permission boundary and application authentication are outside this change.

## Resource scope and API replacement

- The API creation request provides a name before an API ID exists. AWS documents `apigateway:Request/ApiName` for `POST` on the API collection. The name is a request filter. Management access after creation uses an exact API ID, and tag endpoints use the URL-encoded resource ARN.
- AWS lists resource-tag support by operation and resource type. The current API and stage have CloudFormation system tags, but tag inheritance for authorization on routes and integrations is documented for REST API v1. A request tag on API creation cannot authorize later calls to create HTTP API children. The candidate therefore avoids relying on tag propagation or `IfExists` conditions that would let unrelated resources through.
- The candidate permits stage, integration and route creation, replacement, deletion and rollback under the current API ID. **Recreating or replacing the HTTP API itself requires a planned maintenance window.** A new API gets an unpredictable ID, and CloudFormation creates its children in the same stack operation. Before that future operation, review and separately approve temporary execution access for the new ID lifecycle. The known fallback is v4 for the execution policy only, with the narrowed deploy policy still in effect. Restrict deployment access during that window. After durable completion or rollback, capture any surviving API IDs and immediately install a scoped execution version for the surviving API. The approval for this proposal excludes activating that fallback for future deployments.
- `AllowStageTagOnCreate` retains its regional stage-collection wildcard as requested because it operates before a stage exists. The previously confirmed provider and IAM validation discrepancy remains. It does not grant the ordinary stage creation verb on unrelated APIs. The existing region-wide logging control-plane permissions remain outside this proposal because changing them needs separate provider and delivery validation.
- CloudFormation authorizes change-set create, execute and delete against the owning **stack ARN**. The separately scoped `DescribeEvents` permission covers CDK's known change-set names when CloudFormation authorizes event reads against a change-set ARN. Those read ARNs have no stack name component. No wildcard CloudFormation write grants remain in the deploy policy.

AWS references: [API Gateway V2 authorization](https://docs.aws.amazon.com/service-authorization/latest/reference/list_apigatewayv2.html), [API Gateway tag inheritance](https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-tagging-supported-resources.html), [API Gateway ARN formats](https://docs.aws.amazon.com/apigateway/latest/developerguide/arn-format-reference.html), [CloudFormation authorization](https://docs.aws.amazon.com/service-authorization/latest/reference/list_cloudformation.html).

## Read-only validation

| Simulation | Development | Unrelated |
|---|---|---|
| API read, patch and delete, route creation and encoded tag read/write | Allowed | Implicit deny |
| Create API with the expected request name | Allowed | Implicit deny for another name |
| Stage creation (`apigateway:POST`) | Allowed | Implicit deny |
| Retained `apigateway:TagResource` on stage collections in `us-east-1` | Allowed | Allowed |
| Stack and change-set create, execute, read, update, delete and rollback | Allowed on the named stack | Implicit deny |
| S3 asset read | Allowed on the bootstrap bucket | Read, write and delete implicitly denied on a foreign bucket |
| Cross-account KMS decrypt through regional S3 | | Implicit deny |

Access Analyzer returned no findings for the deploy policy and reported the existing `INVALID_ACTION` discrepancy for the literal stage-tag action in the execution policy. Simulations used individual target ARNs and supplied condition context where needed. The live CDK diff used a temporary change set with zero differences. Provider write behavior remains to be verified during a separately authorized deployment. [IAM simulator limits](https://docs.aws.amazon.com/IAM/latest/UserGuide/access_policies_testing-policies.html)

## Rollback

Keep `DEV_PHASE6_READY=false` during an IAM rollback. If essential deployment authorization fails, set execution policy v4 as the default, restore the captured deploy inline policy, and reattach `AWSCloudFormationReadOnlyAccess`. Confirm the restored version, inline document and attachment, then repeat the essential permission and health checks.
