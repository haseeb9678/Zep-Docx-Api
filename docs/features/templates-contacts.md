# Templates and contacts

Templates store reusable preparation data. Contacts provide an owner-scoped directory for recipient selection. A contact does not grant workspace access, and a template placeholder does not represent an issued signing session.

Create a draft template with `name`, `subject`, and optional `signingMode`. Attach a verified source PDF, configure placeholders and fields, and validate the template before use. Read the preparation endpoint for the current document, recipients, fields, and versions. Batch field changes use a structural version. Conversion expects the current configuration version and an idempotency key.

Template conversion creates an independent draft envelope. Map every required placeholder to the intended recipient. Assignment entries can reference a contact and include the recipient name and email. Changes to the template or contact after conversion do not rewrite issued evidence.

Contacts support list and search, create, read, update, and delete. Contact creation requires `firstName` and `email`. Owner scoping applies to lookups and writes.

[REST routes](../api/rest.md) · [GraphQL operations](../api/graphql.md) · [Local examples](../postman/Local/Local.postman_collection.json)
