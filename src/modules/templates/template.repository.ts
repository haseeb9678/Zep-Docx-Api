import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../infrastructure/database/prisma.js";

export const templateSelect = {
    id: true,
    creatorId: true,
    name: true,
    description: true,
    subject: true,
    message: true,
    signingMode: true,
    status: true,
    configurationVersion: true,
    structuralVersion: true,
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.TemplateSelect;

export const templateRepository = {
    findOwned(ownerId: string, templateId: string) {
        return prisma.template.findFirst({
            where: { id: templateId, creatorId: ownerId, deletedAt: null },
            select: templateSelect,
        });
    },
    findOwnedInTransaction(tx: Prisma.TransactionClient, ownerId: string, templateId: string) {
        return tx.template.findFirst({
            where: { id: templateId, creatorId: ownerId, deletedAt: null },
            select: templateSelect,
        });
    },
    listOwned(ownerId: string, filters: { status?: "DRAFT" | "ACTIVE" | "ARCHIVED"; search?: string; sort: "NEWEST" | "OLDEST" }, first: number, cursor?: { createdAt: Date; id: string }) {
        const direction = filters.sort === "OLDEST" ? "asc" : "desc";
        const comparison = direction === "asc" ? "gt" : "lt";
        return prisma.template.findMany({
            where: {
                creatorId: ownerId,
                deletedAt: null,
                ...(filters.status && { status: filters.status }),
                AND: [
                    ...(filters.search ? [{ OR: [
                        { name: { contains: filters.search, mode: "insensitive" as const } },
                        { description: { contains: filters.search, mode: "insensitive" as const } },
                    ] }] : []),
                    ...(cursor ? [{ OR: [
                        { createdAt: { [comparison]: cursor.createdAt } },
                        { createdAt: cursor.createdAt, id: { [comparison]: cursor.id } },
                    ] }] : []),
                ],
            },
            select: {
                ...templateSelect,
                _count: { select: { recipients: { where: { deletedAt: null } } } },
            },
            orderBy: [{ createdAt: direction }, { id: direction }],
            take: first + 1,
        });
    },
    create(tx: Prisma.TransactionClient, data: Prisma.TemplateUncheckedCreateInput) {
        return tx.template.create({ data, select: templateSelect });
    },
    update(tx: Prisma.TransactionClient, templateId: string, ownerId: string, data: Prisma.TemplateUncheckedUpdateManyInput) {
        return tx.template.updateMany({
            where: { id: templateId, creatorId: ownerId, deletedAt: null },
            data,
        });
    },
    softDelete(tx: Prisma.TransactionClient, templateId: string, ownerId: string, deletedAt: Date) {
        return tx.template.updateMany({
            where: { id: templateId, creatorId: ownerId, deletedAt: null },
            data: { deletedAt },
        });
    },
    findDocument(tx: Prisma.TransactionClient, templateId: string) {
        return tx.templateDocument.findFirst({
            where: { templateId, deletedAt: null },
            include: { sourceAsset: true },
        });
    },
    findRecipients(tx: Prisma.TransactionClient, templateId: string) {
        return tx.templateRecipient.findMany({
            where: { templateId, deletedAt: null },
            orderBy: [{ signingOrder: "asc" }, { id: "asc" }],
        });
    },
    findFields(tx: Prisma.TransactionClient, templateId: string, documentId: string) {
        return tx.templateField.findMany({
            where: { templateId, templateDocumentId: documentId, deletedAt: null },
            orderBy: [{ pageNumber: "asc" }, { id: "asc" }],
        });
    },
    createAudit(tx: Prisma.TransactionClient, data: Prisma.AuditEventUncheckedCreateInput) {
        return tx.auditEvent.create({ data });
    },
};
