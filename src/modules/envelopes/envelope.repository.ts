import { Prisma } from "../../generated/prisma/client.js";
import { readCreatedAtNumberedPage } from "../../infrastructure/database/numbered-page.js";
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
    shareSubmittedFields: true,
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

function envelopeListOrder(filters: EnvelopeListFilters): Prisma.EnvelopeOrderByWithRelationInput[] {
    const direction = filters.sort === "OLDEST" ? "asc" : "desc";
    return [{ createdAt: direction }, { id: direction }];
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
            orderBy: envelopeListOrder(filters),
            take: first + 1,
        });
    },

    async listOwnedEnvelopePage(ownerId: string, filters: EnvelopeListFilters, pageSize: number, requestedPage: number) {
        const statuses = filters.statuses ?? (filters.status ? [filters.status] : undefined);
        const statusFilter = statuses?.length
            ? Prisma.sql`AND status IN (${Prisma.join(statuses.map(status => Prisma.sql`${status}::public."EnvelopeStatus"`))})`
            : statuses ? Prisma.sql`AND FALSE` : Prisma.empty;
        const { records, totalCount, pageInfo } = await readCreatedAtNumberedPage<
            Prisma.EnvelopeGetPayload<{ select: typeof envelopeSummarySelect }>
        >({
            table: Prisma.sql`public.envelopes`,
            filter: Prisma.sql`creator_id = ${ownerId}::uuid AND deleted_at IS NULL ${statusFilter}
                ${filters.search ? Prisma.sql`AND title ILIKE ${`%${filters.search}%`}` : Prisma.empty}
                ${filters.createdFrom ? Prisma.sql`AND created_at >= ${new Date(filters.createdFrom)}::timestamptz` : Prisma.empty}
                ${filters.createdBefore ? Prisma.sql`AND created_at < ${new Date(filters.createdBefore)}::timestamptz` : Prisma.empty}`,
            projection: Prisma.sql`
                record.id, record.creator_id AS "creatorId", record.title, record.subject, record.message,
                record.status::text AS status, record.signing_mode::text AS "signingMode",
                record.share_submitted_fields AS "shareSubmittedFields", record.current_revision_id AS "currentRevisionId",
                record.configuration_version AS "configurationVersion", record.structural_version AS "structuralVersion",
                record.issued_configuration_version AS "issuedConfigurationVersion", record.expires_at AS "expiresAt",
                record.sent_at AS "sentAt", record.completed_at AS "completedAt", record.voided_at AS "voidedAt",
                record.created_at AS "createdAt", record.updated_at AS "updatedAt"`,
            first: pageSize, requestedPage, ascending: filters.sort === "OLDEST",
        });
        return { records, totalCount, page: pageInfo.page, hasNextPage: pageInfo.hasNextPage };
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
