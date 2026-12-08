import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../infrastructure/database/prisma.js";

export const activityRepository = {
    findOwnedEnvelope(ownerId: string, envelopeId: string) {
        return prisma.envelope.findFirst({
            where: { id: envelopeId, creatorId: ownerId, deletedAt: null },
            select: { id: true },
        });
    },

    findRevisionRecipientIds(envelopeId: string, recipientId: string) {
        return prisma.revisionRecipient.findMany({
            where: { envelopeId, recipientId },
            select: { id: true },
        });
    },

    findRecipientNames(envelopeId: string, recipientIds: string[]) {
        return prisma.recipient.findMany({
            where: { envelopeId, id: { in: recipientIds } },
            select: { id: true, name: true },
        });
    },

    findRevisionRecipientNames(envelopeId: string, revisionRecipientIds: string[]) {
        return prisma.revisionRecipient.findMany({
            where: { envelopeId, id: { in: revisionRecipientIds } },
            select: { id: true, recipient: { select: { id: true, name: true } } },
        });
    },

    listEvents(where: Prisma.AuditEventWhereInput, order: "asc" | "desc", take: number) {
        return prisma.auditEvent.findMany({
            where,
            select: {
                id: true,
                envelopeId: true,
                envelopeRevisionId: true,
                actorType: true,
                actorUser: { select: { firstName: true, lastName: true } },
                actorRecipient: { select: { id: true, name: true } },
                eventType: true,
                entityType: true,
                entityId: true,
                metadata: true,
                ipAddress: true,
                userAgent: true,
                createdAt: true,
                revision: { select: { revisionNumber: true } },
            },
            orderBy: [{ createdAt: order }, { id: order }],
            take,
        });
    },
};
