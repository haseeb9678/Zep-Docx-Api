import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../infrastructure/database/prisma.js";
import type { EnvelopeCursor } from "./envelope.types.js";
import type { EnvelopeListFilters } from "./envelope.validation.js";

export const envelopeSummarySelect = {
    id: true,
    creatorId: true,
    title: true,
    subject: true,
    message: true,
    status: true,
    signingMode: true,
    currentRevisionId: true,
    configurationVersion: true,
    structuralVersion: true,
    issuedConfigurationVersion: true,
    expiresAt: true,
    sentAt: true,
    completedAt: true,
    voidedAt: true,
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.EnvelopeSelect;

function ownedEnvelopeFilter(ownerId: string, filters: EnvelopeListFilters): Prisma.EnvelopeWhereInput {
    return {
        creatorId: ownerId,
        deletedAt: null,
        status: filters.statuses ? { in: filters.statuses } : filters.status,
        ...(filters.search && { title: { contains: filters.search, mode: "insensitive" } }),
        ...((filters.createdFrom || filters.createdBefore) && {
            createdAt: {
                ...(filters.createdFrom && { gte: new Date(filters.createdFrom) }),
                ...(filters.createdBefore && { lt: new Date(filters.createdBefore) }),
            },
        }),
    };
}

export const envelopeRepository = {
    findOwnedEnvelope(ownerId: string, envelopeId: string) {
        return prisma.envelope.findFirst({
            where: { id: envelopeId, creatorId: ownerId, deletedAt: null },
            select: envelopeSummarySelect,
        });
    },

    listOwnedEnvelopes(
        ownerId: string,
        filters: EnvelopeListFilters,
        first: number,
        cursor?: EnvelopeCursor
    ) {
        const ascending = filters.sort === "OLDEST";
        const direction = ascending ? "asc" : "desc";
        const comparison = ascending ? "gt" : "lt";
        const where: Prisma.EnvelopeWhereInput = {
            ...ownedEnvelopeFilter(ownerId, filters),
            ...(cursor && {
                OR: [
                    { createdAt: { [comparison]: cursor.createdAt } },
                    {
                        createdAt: cursor.createdAt,
                        id: { [comparison]: cursor.id },
                    },
                ],
            }),
        };
        return prisma.envelope.findMany({
            where,
            select: envelopeSummarySelect,
            orderBy: [{ createdAt: direction }, { id: direction }],
            take: first + 1,
        });
    },

    countOwnedEnvelopes(ownerId: string, filters: EnvelopeListFilters) {
        return prisma.envelope.count({ where: ownedEnvelopeFilter(ownerId, filters) });
    },

    findOwnedEnvelopeInTransaction(
        tx: Prisma.TransactionClient,
        ownerId: string,
        envelopeId: string
    ) {
        return tx.envelope.findFirst({
            where: { id: envelopeId, creatorId: ownerId, deletedAt: null },
            select: envelopeSummarySelect,
        });
    },

    createInTransaction(
        tx: Prisma.TransactionClient,
        data: Prisma.EnvelopeUncheckedCreateInput
    ) {
        return tx.envelope.create({
            data,
            select: envelopeSummarySelect,
        });
    },

    createAuditEvent(
        tx: Prisma.TransactionClient,
        data: Prisma.AuditEventUncheckedCreateInput
    ) {
        return tx.auditEvent.create({ data });
    },

    updateOwnedInTransaction(
        tx: Prisma.TransactionClient,
        where: Prisma.EnvelopeWhereInput,
        data: Prisma.EnvelopeUpdateManyMutationInput
    ) {
        return tx.envelope.updateMany({ where, data });
    },

    revokeActiveSigningSessions(
        tx: Prisma.TransactionClient,
        envelopeId: string,
        revokedAt: Date
    ) {
        return tx.signingSession.updateMany({
            where: {
                envelopeId,
                revokedAt: null,
                completedAt: null,
            },
            data: { revokedAt },
        });
    },
};
