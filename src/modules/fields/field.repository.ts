import type { Prisma } from "../../generated/prisma/client.js";
import { env } from "../../config/env.js";
import { prisma } from "../../infrastructure/database/prisma.js";
import { fieldSelect } from "./field.types.js";

export const fieldRepository = {
    findOwnedEnvelope(
        tx: Prisma.TransactionClient,
        ownerId: string,
        envelopeId: string
    ) {
        return tx.envelope.findFirst({
            where: { id: envelopeId, creatorId: ownerId, deletedAt: null },
            select: {
                id: true,
                status: true,
                configurationVersion: true,
                structuralVersion: true,
                document: {
                    select: { id: true, pageCount: true, deletedAt: true },
                },
            },
        });
    },

    findOwnedEnvelopeOutsideTransaction(ownerId: string, envelopeId: string) {
        return prisma.envelope.findFirst({
            where: { id: envelopeId, creatorId: ownerId, deletedAt: null },
            select: { id: true },
        });
    },

    findRecipient(
        tx: Prisma.TransactionClient,
        envelopeId: string,
        recipientId: string
    ) {
        return tx.recipient.findFirst({
            where: {
                id: recipientId,
                envelopeId,
                deletedAt: null,
                role: { not: "CC" },
            },
            select: { id: true, role: true },
        });
    },

    findActiveField(
        tx: Prisma.TransactionClient,
        envelopeId: string,
        documentId: string,
        fieldId: string
    ) {
        return tx.documentField.findFirst({
            where: { id: fieldId, envelopeId, documentId, deletedAt: null },
            select: fieldSelect,
        });
    },

    findActiveOwnedField(ownerId: string, envelopeId: string, fieldId: string) {
        return prisma.documentField.findFirst({
            where: {
                id: fieldId,
                envelopeId,
                deletedAt: null,
                document: {
                    is: {
                        deletedAt: null,
                        envelope: {
                            is: { creatorId: ownerId, deletedAt: null },
                        },
                    },
                },
            },
            select: fieldSelect,
        });
    },

    listActiveFields(
        tx: Prisma.TransactionClient,
        envelopeId: string,
        documentId: string
    ) {
        return tx.documentField.findMany({
            where: { envelopeId, documentId, deletedAt: null },
            select: fieldSelect,
            orderBy: [{ pageNumber: "asc" }, { id: "asc" }],
        });
    },

    loadActiveForDocuments(documentIds: readonly string[]) {
        return prisma.documentField.findMany({
            where: {
                documentId: { in: [...documentIds] },
                deletedAt: null,
            },
            select: fieldSelect,
            orderBy: [{ documentId: "asc" }, { pageNumber: "asc" }, { id: "asc" }],
        });
    },

    listActiveForEnvelope(ownerId: string, envelopeId: string) {
        return prisma.documentField.findMany({
            where: {
                envelopeId,
                deletedAt: null,
                document: {
                    is: {
                        deletedAt: null,
                        envelope: {
                            is: { creatorId: ownerId, deletedAt: null },
                        },
                    },
                },
            },
            select: fieldSelect,
            orderBy: [{ pageNumber: "asc" }, { id: "asc" }],
            take: env.MAX_FIELDS_PER_ENVELOPE + 1,
        });
    },

    listRecipients(tx: Prisma.TransactionClient, envelopeId: string) {
        return tx.recipient.findMany({
            where: {
                envelopeId,
                deletedAt: null,
                role: { not: "CC" },
            },
            select: { id: true },
        });
    },

    create(tx: Prisma.TransactionClient, data: Prisma.DocumentFieldUncheckedCreateInput) {
        return tx.documentField.create({ data, select: fieldSelect });
    },

    update(
        tx: Prisma.TransactionClient,
        where: Prisma.DocumentFieldWhereInput,
        data: Prisma.DocumentFieldUncheckedUpdateManyInput
    ) {
        return tx.documentField.updateMany({ where, data });
    },

    incrementConfigurationVersion(
        tx: Prisma.TransactionClient,
        ownerId: string,
        envelopeId: string
    ) {
        return tx.envelope.updateMany({
            where: { id: envelopeId, creatorId: ownerId, deletedAt: null },
            data: { configurationVersion: { increment: 1 } },
        });
    },

    getStructuralVersion(tx: Prisma.TransactionClient, envelopeId: string) {
        return tx.envelope.findUnique({
            where: { id: envelopeId },
            select: { structuralVersion: true },
        });
    },

    createAuditEvent(
        tx: Prisma.TransactionClient,
        data: Prisma.AuditEventUncheckedCreateInput
    ) {
        return tx.auditEvent.create({ data });
    },
};
