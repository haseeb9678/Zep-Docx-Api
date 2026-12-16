import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    repository: {
        findOwnedEnvelopeOutsideTransaction: vi.fn(),
        findOwnedEnvelope: vi.fn(),
        findActiveField: vi.fn(),
        findRecipient: vi.fn(),
        listActiveFields: vi.fn(),
        listRecipients: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        incrementConfigurationVersion: vi.fn(),
        getStructuralVersion: vi.fn(),
        createAuditEvent: vi.fn(),
    },
    lock: vi.fn(),
    executeIdempotentOperation: vi.fn(),
    prisma: {
        $transaction: vi.fn(),
    },
}));

vi.mock("./field.repository.js", () => ({
    fieldRepository: mocks.repository,
}));
vi.mock("../../common/envelopes/envelope-lock.js", () => ({
    lockOwnedEnvelope: mocks.lock,
}));
vi.mock("../../common/idempotency/idempotency.service.js", () => ({
    executeIdempotentOperation: mocks.executeIdempotentOperation,
}));
vi.mock("../../infrastructure/database/prisma.js", () => ({
    prisma: mocks.prisma,
}));

import { fieldService } from "./field.service.js";

const ownerId = "15bd59b8-e132-4636-9558-1fa893b14044";
const envelopeId = "82c3d20e-f51f-4565-8529-6da4c145bc47";
const recipientId = "d27f61a5-9091-4596-9d02-f7dd7728a9e3";

describe("field batch concurrency", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.repository.findOwnedEnvelopeOutsideTransaction.mockResolvedValue({
            id: envelopeId,
        });
        mocks.repository.findOwnedEnvelope.mockResolvedValue({
            id: envelopeId,
            status: "DRAFT",
            structuralVersion: 3,
            document: {
                id: "c35ea467-c53d-479e-a61b-59d9a95e8a7f",
                pageCount: 1,
                deletedAt: null,
            },
        });
        mocks.lock.mockResolvedValue(true);
        mocks.prisma.$transaction.mockImplementation(async (operation) =>
            operation({})
        );
        mocks.repository.findRecipient.mockResolvedValue({
            id: recipientId,
            role: "SIGNER",
        });
        mocks.repository.incrementConfigurationVersion.mockResolvedValue({ count: 1 });
        mocks.repository.getStructuralVersion.mockResolvedValue({
            structuralVersion: 3,
        });
        mocks.repository.createAuditEvent.mockResolvedValue({});
        mocks.executeIdempotentOperation.mockImplementation(async (operation) => {
            const result = await operation.execute({});
            return operation.parseResponse(result.responseBody);
        });
    });

    it("rejects a stale structural generation before any field writes", async () => {
        await expect(fieldService.saveFields(
            ownerId,
            envelopeId,
            {
                expectedStructuralVersion: 2,
                operations: [{
                    operation: "CREATE",
                    field: {
                        recipientId,
                        type: "TEXT",
                        pageNumber: 1,
                        x: 0.1,
                        y: 0.2,
                        width: 0.3,
                        height: 0.1,
                    },
                }],
            },
            "batch-001"
        )).rejects.toMatchObject({
            statusCode: 409,
            code: "CONFLICT",
        });

        expect(mocks.repository.listActiveFields).not.toHaveBeenCalled();
        expect(mocks.repository.create).not.toHaveBeenCalled();
        expect(mocks.repository.update).not.toHaveBeenCalled();
    });

    it("preserves client field ids and returns the complete active field set for a batch", async () => {
        const clientId = "50d0ac68-1619-4bf1-91e3-48b4eab8146d";
        const createdAt = new Date("2026-12-04T12:00:00.000Z");
        const createdField = {
            id: clientId,
            envelopeId,
            documentId: "c35ea467-c53d-479e-a61b-59d9a95e8a7f",
            recipientId,
            type: "TEXT",
            label: null,
            placeholder: null,
            pageNumber: 1,
            x: 0.1,
            y: 0.2,
            width: 0.3,
            height: 0.1,
            required: true,
            readOnly: false,
            valueSource: "MANUAL",
            configuration: null,
            radioGroupId: null,
            createdAt,
            updatedAt: createdAt,
        };
        mocks.repository.listActiveFields
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([createdField]);
        mocks.repository.listRecipients.mockResolvedValue([{ id: recipientId }]);
        mocks.repository.create.mockResolvedValue(createdField);

        const result = await fieldService.saveFields(
            ownerId,
            envelopeId,
            {
                expectedStructuralVersion: 3,
                operations: [{
                    operation: "CREATE",
                    clientId,
                    field: {
                        recipientId,
                        type: "TEXT",
                        pageNumber: 1,
                        x: 0.1,
                        y: 0.2,
                        width: 0.3,
                        height: 0.1,
                    },
                }],
            },
            "batch-create-001"
        );

        expect(result.fields).toHaveLength(1);
        expect(result.fields[0]?.id).toBe(clientId);
        expect(mocks.repository.create).toHaveBeenCalledWith(
            {},
            expect.objectContaining({ id: clientId })
        );
        expect(mocks.repository.createAuditEvent).toHaveBeenCalledTimes(1);
        expect(mocks.repository.createAuditEvent).toHaveBeenCalledWith(
            {},
            expect.objectContaining({
                eventType: "FIELD_BATCH_SAVED",
                entityType: "Envelope",
                entityId: envelopeId,
                metadata: { fieldCount: 1 },
            })
        );
    });

    it("allows the owner to edit working fields in a draft", async () => {
        const fieldId = "50d0ac68-1619-4bf1-91e3-48b4eab8146d";
        const current = {
            id: fieldId,
            envelopeId,
            documentId: "c35ea467-c53d-479e-a61b-59d9a95e8a7f",
            recipientId,
            type: "TEXT",
            label: "Old label",
            placeholder: null,
            pageNumber: 1,
            x: 0.1,
            y: 0.2,
            width: 0.3,
            height: 0.1,
            required: true,
            readOnly: false,
            valueSource: "MANUAL",
            configuration: null,
            radioGroupId: null,
            createdAt: new Date("2026-12-04T12:00:00.000Z"),
            updatedAt: new Date("2026-12-04T12:00:00.000Z"),
        };
        mocks.repository.findActiveField
            .mockResolvedValueOnce(current)
            .mockResolvedValueOnce({ ...current, label: "New label" });
        mocks.repository.findOwnedEnvelope.mockResolvedValue({
            id: envelopeId,
            status: "DRAFT",
            structuralVersion: 3,
            document: {
                id: "c35ea467-c53d-479e-a61b-59d9a95e8a7f",
                pageCount: 1,
                deletedAt: null,
            },
        });
        mocks.repository.update.mockResolvedValue({ count: 1 });

        const result = await fieldService.updateField(
            ownerId,
            envelopeId,
            fieldId,
            { label: "New label" }
        );

        expect(result.fields[0]).toMatchObject({
            id: fieldId,
            label: "New label",
            x: 0.1,
            width: 0.3,
        });
        expect(mocks.repository.update).toHaveBeenCalledWith(
            {},
            { id: fieldId, envelopeId, deletedAt: null },
            expect.objectContaining({
                label: "New label",
                x: 0.1,
                width: 0.3,
                pageNumber: 1,
            })
        );
    });

    it.each(["SENT", "IN_PROGRESS", "FINALIZING", "COMPLETED", "DECLINED", "VOIDED", "EXPIRED"])(
        "rejects field edits in %s envelopes",
        async (status) => {
            mocks.repository.findOwnedEnvelope.mockResolvedValue({ id: envelopeId, status });

            await expect(fieldService.updateField(
                ownerId, envelopeId, "50d0ac68-1619-4bf1-91e3-48b4eab8146d", { label: "New label" }
            )).rejects.toMatchObject({ statusCode: 409, message: "Only draft envelopes can be modified" });
            expect(mocks.repository.update).not.toHaveBeenCalled();
        }
    );
});
