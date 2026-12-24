import { Prisma } from "../../generated/prisma/client.js";
import { readCreatedAtNumberedPage } from "../../infrastructure/database/numbered-page.js";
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

type TemplateFilters = { status?: "DRAFT" | "ACTIVE" | "ARCHIVED"; search?: string; sort: "NEWEST" | "OLDEST" };
const templateListSelect = {
    ...templateSelect,
    _count: { select: { recipients: { where: { deletedAt: null } } } },
} satisfies Prisma.TemplateSelect;

type NumberedTemplate = Prisma.TemplateGetPayload<{ select: typeof templateSelect }> & { recipientCount: number };

function ownedTemplateFilter(ownerId: string, filters: TemplateFilters): Prisma.TemplateWhereInput {
    return {
        creatorId: ownerId,
        deletedAt: null,
        status: filters.status,
        OR: filters.search ? [
            { name: { contains: filters.search, mode: "insensitive" } },
            { description: { contains: filters.search, mode: "insensitive" } },
        ] : undefined,
    };
}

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
    listOwned(ownerId: string, filters: TemplateFilters, first: number, cursor?: { createdAt: Date; id: string }) {
        const direction = filters.sort === "OLDEST" ? "asc" : "desc";
        const comparison = direction === "asc" ? "gt" : "lt";
        return prisma.template.findMany({
            where: {
                ...ownedTemplateFilter(ownerId, filters),
                AND: cursor ? { OR: [
                    { createdAt: { [comparison]: cursor.createdAt } },
                    { createdAt: cursor.createdAt, id: { [comparison]: cursor.id } },
                ] } : undefined,
            },
            select: templateListSelect,
            orderBy: [{ createdAt: direction }, { id: direction }],
            take: first + 1,
        });
    },
    async listOwnedPage(ownerId: string, filters: TemplateFilters, first: number, page: number) {
        const search = `%${filters.search}%`;
        const { records, ...pagination } = await readCreatedAtNumberedPage<NumberedTemplate>({
            table: Prisma.sql`public.templates`,
            filter: Prisma.sql`creator_id = ${ownerId}::uuid AND deleted_at IS NULL
                ${filters.status ? Prisma.sql`AND status = ${filters.status}::public."TemplateStatus"` : Prisma.empty}
                ${filters.search ? Prisma.sql`AND (name ILIKE ${search} OR description ILIKE ${search})` : Prisma.empty}`,
            projection: Prisma.sql`
                record.id, record.creator_id AS "creatorId", record.name, record.description, record.subject,
                record.message, record.signing_mode::text AS "signingMode", record.status::text AS status,
                record.configuration_version AS "configurationVersion", record.structural_version AS "structuralVersion",
                record.created_at AS "createdAt", record.updated_at AS "updatedAt",
                (SELECT count(*)::int FROM public.template_recipients
                 WHERE template_id = record.id AND deleted_at IS NULL) AS "recipientCount"`,
            first, requestedPage: page, ascending: filters.sort === "OLDEST",
        });
        return {
            records: records.map(({ recipientCount, ...record }) => ({ ...record, _count: { recipients: recipientCount } })),
            ...pagination,
        };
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
