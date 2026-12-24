import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
    const tx = {
        $queryRaw: vi.fn(),
        idempotencyKey: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
        envelope: { create: vi.fn() },
        document: { create: vi.fn() },
        recipient: { createMany: vi.fn() },
        documentField: { createMany: vi.fn() },
        template: { update: vi.fn() },
        templateDocument: { create: vi.fn(), findUnique: vi.fn(), upsert: vi.fn() },
        templateRecipient: { create: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
        templateField: { create: vi.fn(), count: vi.fn(), updateMany: vi.fn() },
    };
    return {
        tx,
        prisma: { $transaction: vi.fn(), fileAsset: { findFirst: vi.fn() } },
        repository: {
            findOwned: vi.fn(), findOwnedInTransaction: vi.fn(), findDocument: vi.fn(), findRecipients: vi.fn(),
            findFields: vi.fn(), createAudit: vi.fn(), update: vi.fn(), create: vi.fn(),
        },
    };
});
vi.mock("../../infrastructure/database/prisma.js", () => ({ prisma: mocks.prisma }));
vi.mock("./template.repository.js", () => ({ templateRepository: mocks.repository }));

import { templateService } from "./template.service.js";

const owner = "10000000-0000-4000-8000-000000000001";
const templateId = "10000000-0000-4000-8000-000000000002";
const signer = "10000000-0000-4000-8000-000000000003";
const approver = "10000000-0000-4000-8000-000000000004";
const assetId = "10000000-0000-4000-8000-000000000005";
const envelopeId = "10000000-0000-4000-8000-000000000006";
const fieldId = "10000000-0000-4000-8000-000000000007";
const documentId = "10000000-0000-4000-8000-000000000008";
const contactId = "10000000-0000-4000-8000-000000000009";
const date = new Date("2026-12-09T12:00:00Z");
const template = {
    id: templateId, creatorId: owner, status: "ACTIVE", name: "Employment Agreement",
    configurationVersion: 4, structuralVersion: 2, signingMode: "SEQUENTIAL",
    subject: "Review this agreement", message: "Please sign", createdAt: date, updatedAt: date,
};
const recipients = [
    { id: signer, role: "SIGNER", roleName: "Employee", signingOrder: 1, colorIndex: 0 },
    { id: approver, role: "APPROVER", roleName: "HR", signingOrder: 2, colorIndex: 1 },
];
const document = {
    id: documentId, sourceAssetId: assetId, originalAssetId: null, pageCount: 1, name: "Agreement.pdf",
    sourceAsset: { ownerId: owner, deletedAt: null, status: "READY", purpose: "SOURCE_PDF", mimeType: "application/pdf", checksum: "sha", verifiedAt: date, pdfPageCount: 1 },
};
const signature = {
    id: fieldId, templateId, templateDocumentId: documentId, templateRecipientId: signer,
    type: "SIGNATURE", pageNumber: 1, x: 0.2, y: 0.25, width: 0.2, height: 0.05, required: true,
    readOnly: false, valueSource: "MANUAL", configuration: {}, createdAt: date, updatedAt: date,
};
const input = {
    templateId, title: "Alice's agreement", expectedConfigurationVersion: 4,
    recipientAssignments: [
        { templateRecipientId: signer, name: "Alice", email: "ALICE@example.test" },
        { templateRecipientId: approver, name: "Bob", email: "bob@example.test" },
    ],
};
const key = "template-conversion-test-key";

beforeEach(() => {
    vi.resetAllMocks();
    let records = new Map<string, Record<string, unknown>>();
    mocks.prisma.$transaction.mockImplementation(async (operation) => {
        const previous = new Map(records);
        try { return await operation(mocks.tx); } catch (error) { records = previous; throw error; }
    });
    mocks.tx.idempotencyKey.findUnique.mockImplementation(async ({ where }) => records.get(where.userId_operation_key.key) ?? null);
    mocks.tx.idempotencyKey.create.mockImplementation(async ({ data }) => {
        const record = { ...data, id: data.key };
        records.set(data.key, record);
        return record;
    });
    mocks.tx.idempotencyKey.update.mockImplementation(async ({ where, data }) => {
        records.set(where.id, { ...records.get(where.id), ...data });
    });
    mocks.tx.$queryRaw.mockResolvedValue([{ id: templateId }]);
    mocks.repository.findOwnedInTransaction.mockResolvedValue(template);
    mocks.repository.findDocument.mockResolvedValue(document);
    mocks.repository.findRecipients.mockResolvedValue(recipients);
    mocks.repository.findFields.mockResolvedValue([signature]);
    mocks.tx.template.update.mockResolvedValue({ configurationVersion: 5 });
    mocks.tx.envelope.create.mockResolvedValue({ id: envelopeId, configurationVersion: 1 });
    mocks.tx.document.create.mockResolvedValue({ id: "copied-document" });
});

describe("template preparation", () => {
    it("only clears template fields when replacement is confirmed against the current version", async () => {
        const replacementId = "10000000-0000-4000-8000-000000000014";
        mocks.repository.findOwned.mockResolvedValue(template);
        mocks.prisma.fileAsset.findFirst.mockResolvedValue({ ...document.sourceAsset, originalFilename: "Replacement.pdf" });
        mocks.tx.templateDocument.findUnique.mockResolvedValue(document);
        mocks.tx.templateField.count.mockResolvedValue(1);
        mocks.tx.templateDocument.upsert.mockResolvedValue({ ...document, sourceAssetId: replacementId });

        await expect(templateService.attachDocument(owner, templateId, { sourceAssetId: replacementId }))
            .rejects.toMatchObject({ statusCode: 409 });
        await expect(templateService.attachDocument(owner, templateId, {
            sourceAssetId: replacementId, clearFields: true, expectedConfigurationVersion: 3,
        })).rejects.toMatchObject({ statusCode: 409 });
        expect(mocks.tx.templateField.updateMany).not.toHaveBeenCalled();
        expect(mocks.tx.templateDocument.upsert).not.toHaveBeenCalled();

        await expect(templateService.attachDocument(owner, templateId, {
            sourceAssetId: replacementId, clearFields: true, expectedConfigurationVersion: 4,
        })).resolves.toMatchObject({ sourceAssetId: replacementId });
        expect(mocks.tx.templateField.updateMany).toHaveBeenCalledExactlyOnceWith({
            where: { templateId, deletedAt: null }, data: { deletedAt: expect.any(Date) },
        });
        expect(mocks.tx.templateDocument.upsert).toHaveBeenCalledOnce();
        expect(mocks.tx.template.update).toHaveBeenCalledWith(expect.objectContaining({
            data: { configurationVersion: { increment: 1 }, structuralVersion: { increment: 1 } },
        }));
    });

    it("creates a template as a draft and audits its creation", async () => {
        mocks.repository.create.mockResolvedValue({ ...template, description: null, status: "DRAFT" });
        await expect(templateService.createTemplate(owner, { name: "Employment Agreement", subject: template.subject }, key))
            .resolves.toMatchObject({ status: "DRAFT" });
        expect(mocks.repository.create).toHaveBeenCalledWith(mocks.tx, expect.objectContaining({ creatorId: owner, status: "DRAFT" }));
        expect(mocks.repository.createAudit).toHaveBeenCalledWith(mocks.tx, expect.objectContaining({ eventType: "TEMPLATE_CREATED" }));
    });

    it("creates a placeholder without identity and assigns the next available color and order", async () => {
        await templateService.addRecipient(owner, templateId, { roleName: "Director", role: "SIGNER" });
        expect(mocks.tx.templateRecipient.create).toHaveBeenCalledWith({ data: {
            templateId, roleName: "Director", role: "SIGNER", colorIndex: 2, signingOrder: 3,
        } });
        expect(mocks.tx.template.update).toHaveBeenCalledWith(expect.objectContaining({
            data: { configurationVersion: { increment: 1 }, structuralVersion: { increment: 1 } },
        }));
    });

    it("updates a placeholder's name and color without bumping the structural version", async () => {
        mocks.tx.templateRecipient.findFirst.mockResolvedValue(recipients[0]);
        mocks.tx.templateRecipient.update.mockResolvedValue({ ...recipients[0], roleName: "New hire", colorIndex: 3 });
        await templateService.updateRecipient(owner, templateId, signer, { roleName: "New hire", colorIndex: 3 });
        expect(mocks.tx.templateRecipient.update).toHaveBeenCalledWith({
            where: { id: signer, templateId, deletedAt: null }, data: { roleName: "New hire", colorIndex: 3 },
        });
        expect(mocks.tx.template.update).toHaveBeenCalledWith({
            where: { id: templateId }, data: { configurationVersion: { increment: 1 } },
        });
    });

    it("prevents orphaned fields and reassigns them within the same transaction on confirmation", async () => {
        mocks.tx.templateRecipient.findFirst.mockResolvedValueOnce(recipients[0])
            .mockResolvedValueOnce(recipients[0]).mockResolvedValueOnce(recipients[1]);
        mocks.tx.templateField.count.mockResolvedValue(1);
        await expect(templateService.removeRecipient(owner, templateId, signer, {})).rejects.toMatchObject({ statusCode: 409 });
        expect(mocks.tx.templateRecipient.update).not.toHaveBeenCalled();
        mocks.repository.findRecipients.mockResolvedValue([recipients[1]]);
        await templateService.removeRecipient(owner, templateId, signer, { reassignTo: approver });
        expect(mocks.tx.templateField.updateMany).toHaveBeenCalledWith({
            where: { templateId, templateRecipientId: signer, deletedAt: null }, data: { templateRecipientId: approver },
        });
        expect(mocks.tx.templateRecipient.update).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: signer, templateId, deletedAt: null }, data: { deletedAt: expect.any(Date) },
        }));
    });

    it("validates field ownership and optimistic structural version for field batches", async () => {
        const field = { recipientId: signer, type: "SIGNATURE", pageNumber: 1, x: 0, y: 0.2, width: 0.2, height: 0.05 };
        const request = (recipientId: string, expectedStructuralVersion = 2) => ({
            expectedStructuralVersion, operations: [{ operation: "CREATE", field: { ...field, recipientId } }],
        });
        await expect(templateService.saveFields(owner, templateId, request(contactId), key)).rejects.toMatchObject({ statusCode: 400 });
        await expect(templateService.saveFields(owner, templateId, request(signer, 1), key)).rejects.toMatchObject({ statusCode: 409 });
        await expect(templateService.saveFields(owner, templateId, request(signer), key)).resolves.toMatchObject({ structuralVersion: 2 });
        expect(mocks.tx.templateField.create).toHaveBeenCalledWith({ data: expect.objectContaining({
            templateId, templateDocumentId: documentId, templateRecipientId: signer, pageNumber: 1, y: 0.2,
        }) });
    });

    it("duplicates a template into an independent draft with remapped fields", async () => {
        const copyId = "10000000-0000-4000-8000-000000000012";
        mocks.repository.create.mockResolvedValue({ ...template, id: copyId, status: "DRAFT" });
        mocks.tx.templateDocument.findUnique.mockResolvedValue({ id: "duplicate-document" });
        await expect(templateService.duplicateTemplate(owner, templateId, {}, key)).resolves.toMatchObject({
            id: copyId, status: "DRAFT",
        });
        expect(mocks.tx.templateDocument.create).toHaveBeenCalledWith({ data: expect.objectContaining({
            templateId: copyId, sourceAssetId: assetId,
        }) });
        const newSigner = mocks.tx.templateRecipient.create.mock.calls[0][0].data;
        expect(newSigner).toMatchObject({ templateId: copyId, colorIndex: 0 });
        expect(newSigner.id).not.toBe(signer);
        expect(mocks.tx.templateField.create).toHaveBeenCalledWith({ data: expect.objectContaining({
            templateId: copyId, templateRecipientId: newSigner.id, type: "SIGNATURE", x: 0.2,
        }) });
    });

    it("reports missing signatures and prevents activation", async () => {
        mocks.repository.findFields.mockResolvedValue([]);
        await expect(templateService.validateTemplate(owner, templateId)).resolves.toMatchObject({
            valid: false, errors: [expect.objectContaining({ code: "SIGNER_SIGNATURE_FIELD_MISSING", recipientId: signer })],
        });
        await expect(templateService.updateTemplate(owner, templateId, { status: "ACTIVE" })).rejects.toMatchObject({ statusCode: 422 });
        expect(mocks.repository.update).not.toHaveBeenCalled();
    });
});

describe("template conversion", () => {
    it("copies draft configuration and color with independent recipient records and replays on duplicate submission", async () => {
        mocks.repository.findFields.mockResolvedValue([signature, {
            ...signature, type: "TEXT", templateRecipientId: approver, readOnly: true, valueSource: "PREFILLED",
            configuration: { prefilledValue: "sensitive", maxLength: 100 }, historicalSignature: "never copy",
        }]);
        const result = await templateService.createEnvelopeFromTemplate(owner, input, key);
        await expect(templateService.createEnvelopeFromTemplate(owner, input, key)).resolves.toEqual(result);
        expect(mocks.tx.envelope.create).toHaveBeenCalledTimes(1);
        expect(mocks.tx.envelope.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ status: "DRAFT", templateId, signingMode: "SEQUENTIAL", subject: template.subject }),
        }));
        expect(mocks.tx.document.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ sourceAssetId: assetId }) }));
        const [alice, bob] = mocks.tx.recipient.createMany.mock.calls[0][0].data;
        expect(alice).toMatchObject({ name: "Alice", email: "alice@example.test", status: "PENDING", signingOrder: 1, colorIndex: 0 });
        expect(bob).toMatchObject({ name: "Bob", email: "bob@example.test", status: "PENDING", signingOrder: 2, colorIndex: 1 });
        expect(alice.id).not.toBe(signer);
        expect(mocks.tx.documentField.createMany).toHaveBeenCalledWith({ data: [
            expect.objectContaining({ recipientId: alice.id, x: 0.2, y: 0.25 }),
            expect.objectContaining({ recipientId: bob.id, valueSource: "MANUAL", readOnly: false, configuration: { maxLength: 100 } }),
        ] });
        const secondField = mocks.tx.documentField.createMany.mock.calls[0][0].data[1];
        expect(secondField).not.toHaveProperty("historicalSignature");
        expect(signature.templateRecipientId).toBe(signer);
        expect(mocks.repository.createAudit).toHaveBeenCalledExactlyOnceWith(mocks.tx, expect.objectContaining({
            eventType: "ENVELOPE_CREATED_FROM_TEMPLATE", metadata: { templateId, configurationVersion: 4 },
        }));
    });

    it("applies the requested signing order only to the independent envelope", async () => {
        await templateService.createEnvelopeFromTemplate(owner, { ...input, signingOrder: [approver, signer] }, key);
        expect(mocks.tx.recipient.createMany.mock.calls[0][0].data).toMatchObject([
            { name: "Alice", signingOrder: 2 }, { name: "Bob", signingOrder: 1 },
        ]);
        expect(mocks.tx.templateRecipient.update).not.toHaveBeenCalled();
    });

    it("rejects incomplete signing orders and overrides on parallel templates", async () => {
        await expect(templateService.createEnvelopeFromTemplate(owner, { ...input, signingOrder: [signer] }, key))
            .rejects.toMatchObject({ code: "BAD_USER_INPUT" });
        mocks.repository.findOwnedInTransaction.mockResolvedValue({ ...template, signingMode: "PARALLEL" });
        await expect(templateService.createEnvelopeFromTemplate(owner, { ...input, signingOrder: [approver, signer] }, key))
            .rejects.toMatchObject({ code: "BAD_USER_INPUT" });
        expect(mocks.tx.envelope.create).not.toHaveBeenCalled();
    });

    it("creates independent drafts for deliberate reuse with different recipients", async () => {
        const secondEnvelopeId = "10000000-0000-4000-8000-000000000013";
        mocks.tx.envelope.create.mockResolvedValueOnce({ id: envelopeId, configurationVersion: 1 })
            .mockResolvedValueOnce({ id: secondEnvelopeId, configurationVersion: 1 });
        await expect(templateService.createEnvelopeFromTemplate(owner, input, key)).resolves.toMatchObject({ envelopeId });
        const recipientAssignments = [
            { ...input.recipientAssignments[0], name: "Carla", email: "carla@example.test" },
            input.recipientAssignments[1],
        ];
        await expect(templateService.createEnvelopeFromTemplate(owner, { ...input, recipientAssignments }, "a-deliberate-second-envelope"))
            .resolves.toMatchObject({ envelopeId: secondEnvelopeId });
        const [first] = mocks.tx.recipient.createMany.mock.calls[0][0].data;
        const [second] = mocks.tx.recipient.createMany.mock.calls[1][0].data;
        expect(first).toMatchObject({ envelopeId, name: "Alice", colorIndex: 0 });
        expect(second).toMatchObject({ envelopeId: secondEnvelopeId, name: "Carla", colorIndex: 0 });
        expect(first.id).not.toBe(second.id);
        expect(mocks.tx.template.update).not.toHaveBeenCalled();
    });

    it("validates selected contact ownership while retaining edited envelope details", async () => {
        mocks.tx.$queryRaw.mockResolvedValueOnce([{ id: templateId }]).mockResolvedValueOnce([{ id: contactId }]);
        const recipientAssignments = [{ ...input.recipientAssignments[0], contactId, name: "Edited name" }, input.recipientAssignments[1]];
        await templateService.createEnvelopeFromTemplate(owner, { ...input, recipientAssignments }, key);
        expect(mocks.tx.$queryRaw.mock.calls[1]).toContain(owner);
        expect(mocks.tx.recipient.createMany.mock.calls[0][0].data[0]).toMatchObject({ name: "Edited name" });
        expect(mocks.tx.recipient.createMany.mock.calls[0][0].data[0]).not.toHaveProperty("contactId");
    });

    it("rejects a missing or unknown assignment before creating a draft", async () => {
        const [first, second] = input.recipientAssignments;
        await expect(templateService.createEnvelopeFromTemplate(owner, { ...input, recipientAssignments: [first] }, key))
            .rejects.toMatchObject({ statusCode: 400 });
        await expect(templateService.createEnvelopeFromTemplate(owner, { ...input, recipientAssignments: [first, { ...second, templateRecipientId: contactId }] }, key))
            .rejects.toMatchObject({ statusCode: 400 });
        await expect(templateService.createEnvelopeFromTemplate(owner, { ...input, recipientAssignments: [first, first] }, key)).rejects.toThrow();
        await expect(templateService.createEnvelopeFromTemplate(owner, {
            ...input,
            recipientAssignments: [first, { ...second, email: ` ${first.email.toUpperCase()} ` }],
        }, key)).rejects.toThrow("Assign a different email to each placeholder");
        expect(mocks.tx.envelope.create).not.toHaveBeenCalled();
    });

    it("rejects stale or inaccessible templates and unavailable contacts", async () => {
        const convert = () => templateService.createEnvelopeFromTemplate(owner, input, key);
        mocks.tx.$queryRaw.mockResolvedValueOnce([]);
        await expect(convert()).rejects.toMatchObject({ statusCode: 404 });
        mocks.repository.findOwnedInTransaction.mockResolvedValueOnce({ ...template, configurationVersion: 5 });
        await expect(convert()).rejects.toMatchObject({ statusCode: 409 });
        mocks.tx.$queryRaw.mockResolvedValueOnce([{ id: templateId }]).mockResolvedValueOnce([]);
        await expect(templateService.createEnvelopeFromTemplate(owner, {
            ...input, recipientAssignments: [{ ...input.recipientAssignments[0], contactId }, input.recipientAssignments[1]],
        }, key)).rejects.toMatchObject({ statusCode: 404 });
        expect(mocks.tx.envelope.create).not.toHaveBeenCalled();
    });

    it("propagates a copy failure and permits a retry with the original idempotency key", async () => {
        mocks.tx.documentField.createMany.mockRejectedValueOnce(new Error("copy failed"));
        await expect(templateService.createEnvelopeFromTemplate(owner, input, key)).rejects.toThrow("copy failed");
        expect(mocks.tx.idempotencyKey.update).not.toHaveBeenCalled();
        expect(mocks.repository.createAudit).not.toHaveBeenCalled();
        await expect(templateService.createEnvelopeFromTemplate(owner, input, key)).resolves.toMatchObject({ envelopeId });
        expect(mocks.tx.idempotencyKey.create).toHaveBeenCalledTimes(2);
        expect(mocks.tx.idempotencyKey.update).toHaveBeenCalledTimes(1);
    });
});
