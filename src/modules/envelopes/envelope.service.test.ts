import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
    let idempotencyRecord: Record<string, unknown> | null = null;
    const tx = {
        idempotencyKey: {
            findUnique: vi.fn(async () => idempotencyRecord),
            create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
                idempotencyRecord = {
                    id: "key-row-id",
                    ...data,
                };
                return { id: "key-row-id" };
            }),
            update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
                idempotencyRecord = {
                    ...idempotencyRecord,
                    ...data,
                };
                return idempotencyRecord;
            }),
            updateMany: vi.fn(async () => ({ count: 0 })),
        },
    };

    return {
        repository: {
            createInTransaction: vi.fn(),
            createAuditEvent: vi.fn(),
            findOwnedEnvelopeInTransaction: vi.fn(),
            updateOwnedInTransaction: vi.fn(),
            revokeActiveSigningSessions: vi.fn(),
        },
        prisma: {
            $transaction: vi.fn(),
            idempotencyKey: { findUnique: vi.fn() },
        },
        tx,
        resetIdempotencyRecord: () => {
            idempotencyRecord = null;
        },
    };
});

describe("envelope editing", () => {
    const envelope = { findFirst: vi.fn(), updateMany: vi.fn() };

    beforeEach(() => {
        vi.clearAllMocks();
        mocks.prisma.$transaction.mockImplementation(async (operation) => operation({ envelope }));
    });

    it("rejects a details update when issuance wins the write race", async () => {
        mocks.repository.findOwnedEnvelopeInTransaction
            .mockResolvedValueOnce(envelopeRecord)
            .mockResolvedValueOnce({ ...envelopeRecord, status: "SENT" });
        mocks.repository.updateOwnedInTransaction.mockResolvedValue({ count: 0 });

        await expect(envelopeService.updateEnvelope(ownerId, envelopeId, { title: "Renamed" }))
            .rejects.toMatchObject({ statusCode: 409, message: "Only draft envelopes can be modified" });
        expect(mocks.repository.updateOwnedInTransaction).toHaveBeenCalledWith(
            expect.anything(), expect.objectContaining({ id: envelopeId, status: "DRAFT" }), expect.anything()
        );
        expect(mocks.repository.createAuditEvent).not.toHaveBeenCalled();
    });

    it("rejects deleting a completed envelope", async () => {
        envelope.findFirst.mockResolvedValue({ status: "COMPLETED", deletedAt: null });

        await expect(envelopeService.deleteEnvelope(ownerId, envelopeId))
            .rejects.toMatchObject({ statusCode: 409, message: "Only draft envelopes can be modified" });
        expect(envelope.updateMany).not.toHaveBeenCalled();
        expect(mocks.repository.revokeActiveSigningSessions).not.toHaveBeenCalled();
    });

    it.each(["DRAFT", "SENT", "IN_PROGRESS"])("updates just recipient visibility in %s", async (status) => {
        mocks.repository.findOwnedEnvelopeInTransaction
            .mockResolvedValueOnce({ ...envelopeRecord, status })
            .mockResolvedValueOnce({ ...envelopeRecord, status, shareSubmittedFields: true });
        mocks.repository.updateOwnedInTransaction.mockResolvedValue({ count: 1 });

        await expect(envelopeService.updateEnvelope(ownerId, envelopeId, { shareSubmittedFields: true }))
            .resolves.toMatchObject({ shareSubmittedFields: true, configurationVersion: 1 });
        expect(mocks.repository.updateOwnedInTransaction).toHaveBeenCalledWith(
            expect.anything(),
            { id: envelopeId, creatorId: ownerId, deletedAt: null, status: { in: ["DRAFT", "SENT", "IN_PROGRESS"] } },
            { shareSubmittedFields: true }
        );
    });

    it.each(["FINALIZING", "COMPLETED", "DECLINED", "EXPIRED", "VOIDED"])("locks recipient visibility in %s", async (status) => {
        mocks.repository.findOwnedEnvelopeInTransaction.mockResolvedValue({ ...envelopeRecord, status });
        await expect(envelopeService.updateEnvelope(ownerId, envelopeId, { shareSubmittedFields: true }))
            .rejects.toMatchObject({ statusCode: 409 });
        expect(mocks.repository.updateOwnedInTransaction).not.toHaveBeenCalled();
    });
});

vi.mock("./envelope.repository.js", () => ({
    envelopeRepository: mocks.repository,
}));
vi.mock("../../infrastructure/database/prisma.js", () => ({
    prisma: mocks.prisma,
}));

import { envelopeService } from "./envelope.service.js";

const ownerId = "15bd59b8-e132-4636-9558-1fa893b14044";
const envelopeId = "82c3d20e-f51f-4565-8529-6da4c145bc47";
const key = "create-envelope-test-001";
const envelopeRecord = {
    id: envelopeId,
    creatorId: ownerId,
    title: "Agreement",
    subject: "Review and sign",
    message: null,
    status: "DRAFT",
    signingMode: "SEQUENTIAL",
    shareSubmittedFields: false,
    currentRevisionId: null,
    configurationVersion: 1,
    structuralVersion: 1,
    issuedConfigurationVersion: null,
    expiresAt: null,
    sentAt: null,
    completedAt: null,
    voidedAt: null,
    createdAt: new Date("2026-12-04T12:00:00.000Z"),
    updatedAt: new Date("2026-12-04T12:00:00.000Z"),
};
const input = {
    title: "Agreement",
    subject: "Review and sign",
};

describe("envelope creation idempotency", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.resetIdempotencyRecord();
        mocks.prisma.$transaction.mockImplementation(async (operation) =>
            operation(mocks.tx)
        );
        mocks.repository.createInTransaction.mockResolvedValue(envelopeRecord);
        mocks.repository.createAuditEvent.mockResolvedValue({});
    });

    it("replays the original result for the same key and payload", async () => {
        const first = await envelopeService.createEnvelope(ownerId, input, key);
        const replay = await envelopeService.createEnvelope(ownerId, input, key);

        expect(replay).toEqual(first);
        expect(mocks.repository.createInTransaction).toHaveBeenCalledTimes(1);
        expect(mocks.repository.createAuditEvent).toHaveBeenCalledTimes(1);
    });

    it("rejects reuse of a completed key with a different payload", async () => {
        await envelopeService.createEnvelope(ownerId, input, key);

        await expect(envelopeService.createEnvelope(ownerId, {
            ...input,
            title: "Changed agreement",
        }, key)).rejects.toMatchObject({
            statusCode: 409,
            code: "CONFLICT",
        });
        expect(mocks.repository.createInTransaction).toHaveBeenCalledTimes(1);
    });
});
