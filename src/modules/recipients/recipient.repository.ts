import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../infrastructure/database/prisma.js";
import { recipientSelect } from "./recipient.types.js";

export const recipientRepository = {
    findOwnedEnvelopeOutsideTransaction(ownerId: string, envelopeId: string) {
        return prisma.envelope.findFirst({
            where: { id: envelopeId, creatorId: ownerId, deletedAt: null },
            select: { id: true, configurationVersion: true, signingMode: true },
        });
    },

    findOwnedEnvelope(
        tx: Prisma.TransactionClient,
        ownerId: string,
        envelopeId: string
    ) {
        return tx.envelope.findFirst({
            where: { id: envelopeId, creatorId: ownerId, deletedAt: null },
            select: { id: true, status: true, configurationVersion: true, signingMode: true },
        });
    },

    findRecipient(
        tx: Prisma.TransactionClient,
        envelopeId: string,
        recipientId: string
    ) {
        return tx.recipient.findFirst({
            where: { id: recipientId, envelopeId },
            select: { ...recipientSelect, deletedAt: true },
        });
    },

    listActiveIdentities(tx: Prisma.TransactionClient, envelopeId: string) {
        return tx.recipient.findMany({
            where: { envelopeId, deletedAt: null },
            select: { id: true, email: true, colorIndex: true },
        });
    },

    findActiveRecipients(
        tx: Prisma.TransactionClient,
        envelopeId: string,
        requiredOnly = false
    ) {
        return tx.recipient.findMany({
            where: {
                envelopeId,
                deletedAt: null,
                ...(requiredOnly && { role: { not: "CC" } }),
            },
            select: recipientSelect,
            orderBy: [{ signingOrder: "asc" }, { id: "asc" }],
        });
    },

    listActiveForEnvelope(ownerId: string, envelopeId: string) {
        return prisma.recipient.findMany({
            where: {
                envelopeId,
                deletedAt: null,
                envelope: {
                    is: { id: envelopeId, creatorId: ownerId, deletedAt: null },
                },
            },
            select: recipientSelect,
            orderBy: [{ signingOrder: "asc" }, { id: "asc" }],
            take: 100,
        });
    },

    findActiveOwnedRecipient(
        ownerId: string,
        envelopeId: string,
        recipientId: string
    ) {
        return prisma.recipient.findFirst({
            where: {
                id: recipientId,
                envelopeId,
                deletedAt: null,
                envelope: {
                    is: { id: envelopeId, creatorId: ownerId, deletedAt: null },
                },
            },
            select: recipientSelect,
        });
    },

    loadActiveForEnvelopes(envelopeIds: readonly string[]) {
        return prisma.recipient.findMany({
            where: {
                envelopeId: { in: [...envelopeIds] },
                deletedAt: null,
            },
            select: recipientSelect,
            orderBy: [
                { envelopeId: "asc" },
                { signingOrder: "asc" },
                { id: "asc" },
            ],
        });
    },

    countActive(tx: Prisma.TransactionClient, envelopeId: string) {
        return tx.recipient.count({
            where: { envelopeId, deletedAt: null },
        });
    },

    countActiveRequired(tx: Prisma.TransactionClient, envelopeId: string) {
        return tx.recipient.count({
            where: { envelopeId, deletedAt: null, role: { not: "CC" } },
        });
    },

    countActiveFields(tx: Prisma.TransactionClient, recipientId: string) {
        return tx.documentField.count({
            where: { recipientId, deletedAt: null },
        });
    },

    clearActiveFields(
        tx: Prisma.TransactionClient,
        recipientId: string,
        deletedAt: Date
    ) {
        return tx.documentField.updateMany({
            where: { recipientId, deletedAt: null },
            data: { deletedAt },
        });
    },

    create(tx: Prisma.TransactionClient, data: Prisma.RecipientUncheckedCreateInput) {
        return tx.recipient.create({ data, select: recipientSelect });
    },

    update(
        tx: Prisma.TransactionClient,
        where: Prisma.RecipientWhereInput,
        data: Prisma.RecipientUpdateManyMutationInput
    ) {
        return tx.recipient.updateMany({ where, data });
    },

    async updateRequiredSigningOrder(
        tx: Prisma.TransactionClient,
        envelopeId: string,
        recipientIds: readonly string[]
    ): Promise<number> {
        if (recipientIds.length === 0) return 0;
        return tx.$executeRaw`
            UPDATE "recipients" AS recipient
            SET "signing_order" = ordering.position::INTEGER,
                "updated_at" = CURRENT_TIMESTAMP
            FROM UNNEST(${[...recipientIds]}::UUID[]) WITH ORDINALITY
                AS ordering(id, position)
            WHERE recipient."id" = ordering.id
              AND recipient."envelope_id" = ${envelopeId}::UUID
              AND recipient."deleted_at" IS NULL
              AND recipient."role" <> 'CC'
        `;
    },

    updateEnvelopeConfiguration(
        tx: Prisma.TransactionClient,
        ownerId: string,
        envelopeId: string,
        expectedVersion: number,
        signingMode: "SEQUENTIAL" | "PARALLEL"
    ) {
        return tx.envelope.updateMany({
            where: {
                id: envelopeId,
                creatorId: ownerId,
                deletedAt: null,
                configurationVersion: expectedVersion,
            },
            data: {
                signingMode,
                configurationVersion: { increment: 1 },
            },
        });
    },

    incrementEnvelopeConfiguration(
        tx: Prisma.TransactionClient,
        ownerId: string,
        envelopeId: string
    ) {
        return tx.envelope.updateMany({
            where: { id: envelopeId, creatorId: ownerId, deletedAt: null },
            data: { configurationVersion: { increment: 1 } },
        });
    },

    bumpEnvelopeConfiguration(
        tx: Prisma.TransactionClient,
        ownerId: string,
        envelopeId: string,
        expectedVersion: number
    ) {
        return tx.envelope.updateMany({
            where: {
                id: envelopeId,
                creatorId: ownerId,
                deletedAt: null,
                configurationVersion: expectedVersion,
            },
            data: { configurationVersion: { increment: 1 } },
        });
    },

    getEnvelopeConfiguration(
        tx: Prisma.TransactionClient,
        ownerId: string,
        envelopeId: string
    ) {
        return tx.envelope.findFirst({
            where: { id: envelopeId, creatorId: ownerId, deletedAt: null },
            select: { configurationVersion: true, signingMode: true },
        });
    },

    createAuditEvent(
        tx: Prisma.TransactionClient,
        data: Prisma.AuditEventUncheckedCreateInput
    ) {
        return tx.auditEvent.create({ data });
    },
};
