import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../infrastructure/database/prisma.js";
import { documentSelect } from "./document.types.js";

export const documentRepository = {
    findOwnedEnvelopeOutsideTransaction(ownerId: string, envelopeId: string) {
        return prisma.envelope.findFirst({
            where: { id: envelopeId, creatorId: ownerId, deletedAt: null },
            select: { id: true, configurationVersion: true },
        });
    },

    findOwnedEnvelope(
        tx: Prisma.TransactionClient,
        ownerId: string,
        envelopeId: string
    ) {
        return tx.envelope.findFirst({
            where: { id: envelopeId, creatorId: ownerId, deletedAt: null },
            select: {
                id: true,
                configurationVersion: true,
                structuralVersion: true,
                signingMode: true,
                status: true,
            },
        });
    },

    findOwnedAsset(
        tx: Prisma.TransactionClient,
        ownerId: string,
        assetId: string
    ) {
        return tx.fileAsset.findFirst({
            where: { id: assetId, ownerId, deletedAt: null },
        });
    },

    findOwnedAssetOutsideTransaction(ownerId: string, assetId: string) {
        return prisma.fileAsset.findFirst({
            where: { id: assetId, ownerId, deletedAt: null },
        });
    },

    findEnvelopeDocument(
        tx: Prisma.TransactionClient,
        envelopeId: string
    ) {
        return tx.document.findUnique({
            where: { envelopeId },
            select: {
                ...documentSelect,
                deletedAt: true,
            },
        });
    },

    findActiveEnvelopeDocument(
        tx: Prisma.TransactionClient,
        envelopeId: string
    ) {
        return tx.document.findFirst({
            where: { envelopeId, deletedAt: null },
            select: documentSelect,
        });
    },

    countActiveFields(
        tx: Prisma.TransactionClient,
        documentId: string
    ) {
        return tx.documentField.count({
            where: { documentId, deletedAt: null },
        });
    },

    clearActiveFields(
        tx: Prisma.TransactionClient,
        documentId: string,
        deletedAt: Date
    ) {
        return tx.documentField.updateMany({
            where: { documentId, deletedAt: null },
            data: { deletedAt },
        });
    },

    create(
        tx: Prisma.TransactionClient,
        data: Prisma.DocumentUncheckedCreateInput
    ) {
        return tx.document.create({ data, select: documentSelect });
    },

    update(
        tx: Prisma.TransactionClient,
        where: Prisma.DocumentWhereInput,
        data: Prisma.DocumentUncheckedUpdateManyInput
    ) {
        return tx.document.updateMany({ where, data });
    },

    loadActiveForEnvelopes(envelopeIds: readonly string[]) {
        return prisma.document.findMany({
            where: {
                envelopeId: { in: [...envelopeIds] },
                deletedAt: null,
            },
            select: documentSelect,
        });
    },

    findOwnedEnvelopeDocument(ownerId: string, envelopeId: string) {
        return prisma.envelope.findFirst({
            where: { id: envelopeId, creatorId: ownerId, deletedAt: null },
            select: {
                id: true,
                document: {
                    select: {
                        ...documentSelect,
                        deletedAt: true,
                    },
                },
            },
        });
    },

    updateEnvelopeConfiguration(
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

    getEnvelopeConfigurationVersion(
        tx: Prisma.TransactionClient,
        ownerId: string,
        envelopeId: string
    ) {
        return tx.envelope.findFirst({
            where: { id: envelopeId, creatorId: ownerId, deletedAt: null },
            select: { configurationVersion: true },
        });
    },

    createAuditEvent(
        tx: Prisma.TransactionClient,
        data: Prisma.AuditEventUncheckedCreateInput
    ) {
        return tx.auditEvent.create({ data });
    },
};
