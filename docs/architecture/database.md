# Database architecture

[Prisma schema](../../prisma/schema.prisma) and [migration history](../../prisma/migrations/) define the database. The [historical ERD and data dictionary](../archive/database/database-foundation.md) and [DBML](../archive/database/database-foundation.dbml) preserve design rationale and the earlier model. Use Prisma to verify current columns and relationships.

| Domain | Core relationships |
| --- | --- |
| Accounts | `User` links to `AuthIdentity` and `AuthSession`. `CognitoAuthLimit` holds persistent account rate-limit state. Account identity is tied to the Cognito issuer and subject. |
| Authoring | An owner has envelopes, contacts, and templates. An envelope has working documents, recipients, and document fields. A document refers to its `FileAsset`. Template documents, recipients, and fields belong to the template. |
| Issued signing | `EnvelopeRevision` records the issued snapshot. `RevisionRecipient`, `SigningSession`, `ElectronicConsent`, `FieldValue`, and `SignatureArtifact` retain revision and actor scope. |
| Finalization | `PdfGenerationJob` tracks worker progress. `SignedDocument` and `FinalizationArtifact` refer to published files and revision evidence. |
| Durability | `AuditEvent` tracks attributed actions, `IdempotencyKey` tracks repeatable operations, and `OutboxEvent` stores asynchronous work. |

Configuration and structural versions fence concurrent writes. Revision snapshots preserve the issued identities and geometry when an owner later edits working configuration. A final file is available only when generation and its asset state satisfy the download checks. Keep source objects immutable and preserve migration history.

The application uses restricted runtime and development roles. Approved schema changes use the migration role through the private SSM tunnel. The [grant review](../api-release-rds-grant-review.md) and its linked SQL preserve the release evidence.
