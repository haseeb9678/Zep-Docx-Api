import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    repository: {
        findOwnedEnvelope: vi.fn(),
        findEnvelopeDocument: vi.fn(),
        countActiveFields: vi.fn(),
        updateEnvelopeConfiguration: vi.fn(),
        clearActiveFields: vi.fn(),
        update: vi.fn(),
        createAuditEvent: vi.fn(),
    },
    prisma: {
        $transaction: vi.fn(),
    },
}));

vi.mock("./document.repository.js", () => ({
    documentRepository: mocks.repository,
}));
vi.mock("../../infrastructure/database/prisma.js", () => ({
    prisma: mocks.prisma,
}));
vi.mock("../files/file.service.js", () => ({
    ensureVerifiedPdfPageCount: vi.fn(),
}));
vi.mock("../../common/envelopes/envelope-lock.js", () => ({
    lockOwnedEnvelope: vi.fn().mockResolvedValue(true),
    incrementEnvelopeStructuralVersion: vi.fn(),
}));

import { documentService } from "./document.service.js";

const ownerId = "15bd59b8-e132-4636-9558-1fa893b14044";
const envelopeId = "82c3d20e-f51f-4565-8529-6da4c145bc47";

describe("document removal", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.prisma.$transaction.mockImplementation(async (operation) =>
            operation({})
        );
        mocks.repository.findOwnedEnvelope.mockResolvedValue({
            id: envelopeId,
            status: "DRAFT",
            configurationVersion: 4,
        });
        mocks.repository.findEnvelopeDocument.mockResolvedValue({
            id: "41e53c4f-e286-4f2a-8e89-ecde9c614f12",
            deletedAt: null,
        });
        mocks.repository.countActiveFields.mockResolvedValue(1);
    });

    it("requires explicit field clearing before soft-removing the working document", async () => {
        await expect(documentService.removeDocument(
            ownerId,
            envelopeId,
            {}
        )).rejects.toMatchObject({
            statusCode: 409,
            code: "CONFLICT",
        });

        expect(mocks.repository.updateEnvelopeConfiguration)
            .not.toHaveBeenCalled();
        expect(mocks.repository.clearActiveFields).not.toHaveBeenCalled();
        expect(mocks.repository.update).not.toHaveBeenCalled();
    });

    it("rejects removing the source PDF after issuance", async () => {
        mocks.repository.findOwnedEnvelope.mockResolvedValue({ id: envelopeId, status: "SENT" });

        await expect(documentService.removeDocument(
            ownerId, envelopeId, { clearExistingFields: true }
        )).rejects.toMatchObject({ statusCode: 409, message: "Only draft envelopes can be modified" });
        expect(mocks.repository.update).not.toHaveBeenCalled();
    });
});
