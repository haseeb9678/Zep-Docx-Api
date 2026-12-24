import { beforeEach, describe, expect, it, vi } from "vitest";

const tx = vi.hoisted(() => ({
    $queryRaw: vi.fn(),
    envelope: { findFirst: vi.fn(), updateMany: vi.fn() },
    recipient: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
    auditEvent: { create: vi.fn() },
}));

vi.mock("../../infrastructure/database/prisma.js", () => ({
    prisma: { ...tx, $transaction: (run: (client: typeof tx) => unknown) => run(tx) },
}));
vi.mock("../../common/idempotency/idempotency.service.js", () => ({
    executeIdempotentOperation: ({ execute }: { execute: (client: typeof tx) => unknown }) => execute(tx),
}));

import { recipientService } from "./recipient.service.js";

const ownerId = "70000000-0000-4000-8000-000000000001";
const envelopeId = "70000000-0000-4000-8000-000000000002";
const recipientId = "70000000-0000-4000-8000-000000000003";
const email = "alex@example.test";
const recipient = {
    id: recipientId, envelopeId, name: "Alex", email, role: "SIGNER", colorIndex: 0,
    deletedAt: null, createdAt: new Date(), updatedAt: new Date(),
};
const duplicate = { statusCode: 409, code: "CONFLICT", message: "This email is already a recipient on this envelope." };

describe("recipient email uniqueness", () => {
    beforeEach(() => {
        vi.resetAllMocks();
        tx.$queryRaw.mockResolvedValue([{ id: envelopeId }]);
        tx.envelope.findFirst.mockResolvedValue({ id: envelopeId, status: "DRAFT", configurationVersion: 3 });
        tx.recipient.findFirst.mockResolvedValue(recipient);
    });

    it.each(["SIGNER", "APPROVER", "CC"])("rejects an existing email when adding a %s before mutating the draft", async role => {
        tx.recipient.findMany.mockResolvedValue([{ ...recipient, email: " Alex@Example.Test " }]);

        await expect(recipientService.addRecipient(ownerId, envelopeId, {
            name: "Duplicate", email: " ALEX@example.test ", role,
        }, "duplicate-recipient")).rejects.toMatchObject(duplicate);

        expect(tx.$queryRaw).toHaveBeenCalledBefore(tx.recipient.findMany);
        expect(tx.recipient.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { envelopeId, deletedAt: null },
        }));
        expect(tx.envelope.updateMany).not.toHaveBeenCalled();
        expect(tx.recipient.create).not.toHaveBeenCalled();
    });

    it("rejects editing a recipient to another active recipient's email", async () => {
        tx.recipient.findMany.mockResolvedValue([{ ...recipient, id: "other", email: "casey@example.test" }]);

        await expect(recipientService.updateRecipient(ownerId, envelopeId, recipientId, {
            email: " CASEY@example.test ", expectedConfigurationVersion: 3,
        })).rejects.toMatchObject(duplicate);

        expect(tx.envelope.updateMany).not.toHaveBeenCalled();
        expect(tx.recipient.updateMany).not.toHaveBeenCalled();
    });

    it("allows saving a recipient with their own normalized email", async () => {
        tx.envelope.updateMany.mockResolvedValue({ count: 1 });
        tx.recipient.updateMany.mockResolvedValue({ count: 1 });

        await expect(recipientService.updateRecipient(ownerId, envelopeId, recipientId, {
            email: " ALEX@example.test ", expectedConfigurationVersion: 3,
        })).resolves.toMatchObject({ recipient: { id: recipientId, email } });

        expect(tx.recipient.findMany).not.toHaveBeenCalled();
        expect(tx.recipient.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { email } }));
    });
});
