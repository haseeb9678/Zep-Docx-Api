import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    loadDocuments: vi.fn(),
    loadRecipients: vi.fn(),
    loadFields: vi.fn(),
    toDocumentView: vi.fn((document: { id: string; envelopeId: string }) => ({
        id: document.id,
        envelopeId: document.envelopeId,
    })),
    toRecipientView: vi.fn((recipient: { id: string; envelopeId: string }) => ({
        id: recipient.id,
        envelopeId: recipient.envelopeId,
    })),
    toFieldView: vi.fn((field: { id: string; documentId: string }) => ({
        id: field.id,
        documentId: field.documentId,
    })),
}));

vi.mock("../modules/documents/document.repository.js", () => ({
    documentRepository: { loadActiveForEnvelopes: mocks.loadDocuments },
}));
vi.mock("../modules/recipients/recipient.repository.js", () => ({
    recipientRepository: { loadActiveForEnvelopes: mocks.loadRecipients },
}));
vi.mock("../modules/fields/field.repository.js", () => ({
    fieldRepository: { loadActiveForDocuments: mocks.loadFields },
}));
vi.mock("../modules/documents/document.mapper.js", () => ({
    toDocumentView: mocks.toDocumentView,
}));
vi.mock("../modules/recipients/recipient.mapper.js", () => ({
    toRecipientView: mocks.toRecipientView,
}));
vi.mock("../modules/fields/field.mapper.js", () => ({
    toFieldView: mocks.toFieldView,
}));

import { createGraphQLLoaders } from "./loaders.js";

const envelopeIds = [
    "82c3d20e-f51f-4565-8529-6da4c145bc47",
    "15bd59b8-e132-4636-9558-1fa893b14044",
    "41e53c4f-e286-4f2a-8e89-ecde9c614f12",
];

describe("GraphQL envelope loaders", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.loadDocuments.mockResolvedValue([
            { id: "document-2", envelopeId: envelopeIds[1] },
        ]);
        mocks.loadRecipients.mockResolvedValue([
            { id: "recipient-1", envelopeId: envelopeIds[0] },
            { id: "recipient-2", envelopeId: envelopeIds[0] },
        ]);
        mocks.loadFields.mockResolvedValue([
            { id: "field-1", documentId: "document-1" },
            { id: "field-2", documentId: "document-1" },
        ]);
    });

    it("batches relation reads and preserves empty results per envelope", async () => {
        const loaders = createGraphQLLoaders();
        const [documents, recipients] = await Promise.all([
            Promise.all(envelopeIds.map((id) =>
                loaders.documentByEnvelope.load(id)
            )),
            Promise.all(envelopeIds.map((id) =>
                loaders.recipientsByEnvelope.load(id)
            )),
        ]);

        expect(mocks.loadDocuments).toHaveBeenCalledTimes(1);
        expect(mocks.loadRecipients).toHaveBeenCalledTimes(1);
        expect(documents).toEqual([
            null,
            { id: "document-2", envelopeId: envelopeIds[1] },
            null,
        ]);
        expect(recipients).toEqual([
            [
                { id: "recipient-1", envelopeId: envelopeIds[0] },
                { id: "recipient-2", envelopeId: envelopeIds[0] },
            ],
            [],
            [],
        ]);
    });

    it("batches document field reads and groups results by document", async () => {
        const documentIds = ["document-1", "document-2"];
        const loaders = createGraphQLLoaders();
        const fields = await Promise.all(documentIds.map((id) =>
            loaders.fieldsByDocument.load(id)
        ));

        expect(mocks.loadFields).toHaveBeenCalledTimes(1);
        expect(fields).toEqual([
            [
                { id: "field-1", documentId: "document-1" },
                { id: "field-2", documentId: "document-1" },
            ],
            [],
        ]);
    });
});
