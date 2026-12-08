import DataLoader from "dataloader";

import { toDocumentView } from "../modules/documents/document.mapper.js";
import { documentRepository } from "../modules/documents/document.repository.js";
import { toRecipientView } from "../modules/recipients/recipient.mapper.js";
import { recipientRepository } from "../modules/recipients/recipient.repository.js";
import { fieldRepository } from "../modules/fields/field.repository.js";
import { toFieldView } from "../modules/fields/field.mapper.js";
import type { DocumentView } from "../modules/documents/document.types.js";
import type { RecipientView } from "../modules/recipients/recipient.types.js";
import type { FieldView } from "../modules/fields/field.types.js";

export const createGraphQLLoaders = () => ({
    documentByEnvelope: new DataLoader<string, DocumentView | null>(
        async (envelopeIds) => {
            const documents = await documentRepository.loadActiveForEnvelopes(
                envelopeIds
            );
            const byEnvelope = new Map(
                documents.map((document) => [
                    document.envelopeId,
                    toDocumentView(document),
                ])
            );
            return envelopeIds.map((id) => byEnvelope.get(id) ?? null);
        },
        { maxBatchSize: 100 }
    ),
    recipientsByEnvelope: new DataLoader<string, RecipientView[]>(
        async (envelopeIds) => {
            const recipients = await recipientRepository.loadActiveForEnvelopes(
                envelopeIds
            );
            const byEnvelope = new Map<string, RecipientView[]>();
            for (const recipient of recipients) {
                const batch = byEnvelope.get(recipient.envelopeId) ?? [];
                batch.push(toRecipientView(recipient));
                byEnvelope.set(recipient.envelopeId, batch);
            }
            return envelopeIds.map((id) => byEnvelope.get(id) ?? []);
        },
        { maxBatchSize: 100 }
    ),
    fieldsByDocument: new DataLoader<string, FieldView[]>(
        async (documentIds) => {
            const fields = await fieldRepository.loadActiveForDocuments(documentIds);
            const byDocument = new Map<string, FieldView[]>();
            for (const field of fields) {
                const batch = byDocument.get(field.documentId) ?? [];
                batch.push(toFieldView(field));
                byDocument.set(field.documentId, batch);
            }
            return documentIds.map((id) => byDocument.get(id) ?? []);
        },
        { maxBatchSize: 100 }
    ),
});

export type GraphQLLoaders = ReturnType<typeof createGraphQLLoaders>;
