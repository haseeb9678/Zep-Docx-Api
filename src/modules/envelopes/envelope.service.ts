import { z } from "zod";

import { assertDraftEnvelope, assertRecipientVisibilityEditable, recipientVisibilityEditableStatuses } from "../../common/envelopes/envelope-editability.js";
import { AppError } from "../../common/errors/app.error.js";
import { executeIdempotentOperation } from "../../common/idempotency/idempotency.service.js";
import { prisma } from "../../infrastructure/database/prisma.js";
import { envelopeRepository } from "./envelope.repository.js";
import {
    decodeEnvelopeCursor,
    encodeEnvelopeCursor,
    envelopeFilterHash,
    toEnvelopeView,
} from "./envelope.mapper.js";
import {
    createEnvelopeSchema,
    envelopeIdSchema,
    listEnvelopesSchema,
    updateEnvelopeSchema,
} from "./envelope.validation.js";
import type {
    EnvelopeAuditContext,
    EnvelopePage,
    EnvelopeView,
} from "./envelope.types.js";

const CREATE_OPERATION = "CREATE_ENVELOPE";

const envelopeViewSchema = z.strictObject({
    id: z.uuid(),
    creatorId: z.uuid().optional(),
    title: z.string(),
    subject: z.string(),
    message: z.string().nullable(),
    status: z.enum([
        "DRAFT",
        "SENT",
        "IN_PROGRESS",
        "FINALIZING",
        "COMPLETED",
        "DECLINED",
        "VOIDED",
        "EXPIRED",
    ]),
    signingMode: z.enum(["SEQUENTIAL", "PARALLEL"]),
    shareSubmittedFields: z.boolean().default(false),
    configurationVersion: z.number().int(),
    structuralVersion: z.number().int().positive(),
    issuedConfigurationVersion: z.number().int().positive().nullable(),
    currentRevisionId: z.uuid().nullable(),
    workingConfigurationDiffersFromIssuedRevision: z.boolean(),
    expiresAt: z.string().nullable(),
    sentAt: z.string().nullable(),
    completedAt: z.string().nullable(),
    voidedAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
});

export const envelopeService = {
    async createEnvelope(
        ownerId: string,
        input: unknown,
        idempotencyKeyValue: unknown,
        audit: EnvelopeAuditContext = {}
    ): Promise<EnvelopeView> {
        const request = createEnvelopeSchema.parse(input);
        const canonicalPayload = {
            title: request.title,
            subject: request.subject,
            message: request.message ?? null,
            signingMode: request.signingMode,
        };
        return executeIdempotentOperation({
            userId: ownerId,
            operation: CREATE_OPERATION,
            key: idempotencyKeyValue,
            request: canonicalPayload,
            parseResponse: (value) => parseStoredEnvelope(value, ownerId),
            execute: async (tx) => {
                const envelope = await envelopeRepository.createInTransaction(tx, {
                    creatorId: ownerId,
                    title: request.title,
                    subject: request.subject,
                    message: request.message ?? null,
                    status: "DRAFT",
                    signingMode: request.signingMode,
                    currentRevisionId: null,
                });
                await envelopeRepository.createAuditEvent(tx, {
                    envelopeId: envelope.id,
                    actorType: "USER",
                    actorUserId: ownerId,
                    eventType: "ENVELOPE_CREATED",
                    entityType: "Envelope",
                    entityId: envelope.id,
                    metadata: { signingMode: request.signingMode },
                    ...auditData(audit),
                });
                return {
                    resourceId: envelope.id,
                    responseStatus: 201,
                    responseBody: toEnvelopeView(envelope),
                };
            },
        });
    },

    async listMyEnvelopes(
        ownerId: string,
        input: unknown
    ): Promise<EnvelopePage> {
        const filters = listEnvelopesSchema.parse(input);
        if (filters.page !== undefined) {
            const result = await envelopeRepository.listOwnedEnvelopePage(ownerId, filters, filters.first, filters.page);
            return {
                items: result.records.map(toEnvelopeView),
                totalCount: result.totalCount,
                pageInfo: { page: result.page, hasNextPage: result.hasNextPage, endCursor: null },
            };
        }
        const cursor = decodeEnvelopeCursor(filters.after, filters);
        const [records, totalCount] = await Promise.all([
            envelopeRepository.listOwnedEnvelopes(ownerId, filters, filters.first, cursor),
            filters.includeTotal ? envelopeRepository.countOwnedEnvelopes(ownerId, filters) : null,
        ]);
        const hasNextPage = records.length > filters.first;
        const items = records.slice(0, filters.first);
        const last = items.at(-1);
        return {
            items: items.map(toEnvelopeView),
            totalCount,
            pageInfo: {
                hasNextPage,
                endCursor: last
                    ? encodeEnvelopeCursor({
                        createdAt: last.createdAt,
                        id: last.id,
                        filterHash: envelopeFilterHash(filters),
                    })
                    : null,
            },
        };
    },

    async getEnvelope(
        ownerId: string,
        envelopeIdValue: unknown
    ): Promise<EnvelopeView> {
        const envelopeId = envelopeIdSchema.parse(envelopeIdValue);
        const envelope = await envelopeRepository.findOwnedEnvelope(ownerId, envelopeId);
        if (!envelope) throw envelopeNotFound();
        return toEnvelopeView(envelope);
    },

    async updateEnvelope(
        ownerId: string,
        envelopeIdValue: unknown,
        input: unknown,
        audit: EnvelopeAuditContext = {}
    ): Promise<EnvelopeView> {
        const envelopeId = envelopeIdSchema.parse(envelopeIdValue);
        const request = updateEnvelopeSchema.parse(input);
        const visibilityOnly = request.shareSubmittedFields !== undefined;
        const assertEditable = visibilityOnly ? assertRecipientVisibilityEditable : assertDraftEnvelope;
        const structuralChange =
            request.signingMode !== undefined || request.expiresAt !== undefined;
        const data = {
            ...(request.title !== undefined && { title: request.title }),
            ...(request.subject !== undefined && { subject: request.subject }),
            ...(request.message !== undefined && { message: request.message }),
            ...(request.signingMode !== undefined && {
                signingMode: request.signingMode,
            }),
            ...(request.expiresAt !== undefined && {
                expiresAt: request.expiresAt,
            }),
            ...(visibilityOnly
                ? { shareSubmittedFields: request.shareSubmittedFields }
                : { configurationVersion: { increment: 1 } }),
        };
        const changedFields = Object.keys(data).filter(
            (field) => field !== "configurationVersion"
        );

        return prisma.$transaction(async (tx) => {
            const existing = await envelopeRepository.findOwnedEnvelopeInTransaction(
                tx,
                ownerId,
                envelopeId
            );
            if (!existing) throw envelopeNotFound();
            assertEditable(existing.status);

            const updated = await envelopeRepository.updateOwnedInTransaction(
                tx,
                {
                    id: envelopeId,
                    creatorId: ownerId,
                    deletedAt: null,
                    status: visibilityOnly ? { in: [...recipientVisibilityEditableStatuses] } : "DRAFT",
                    ...(structuralChange && {
                        configurationVersion:
                            request.expectedConfigurationVersion,
                    }),
                },
                data
            );
            if (updated.count !== 1) {
                const stillOwned = await envelopeRepository
                    .findOwnedEnvelopeInTransaction(tx, ownerId, envelopeId);
                if (!stillOwned) throw envelopeNotFound();
                assertEditable(stillOwned.status);
                throw new AppError(
                    "Envelope configuration changed; reload before retrying",
                    409,
                    "CONFLICT"
                );
            }

            const result = await envelopeRepository.findOwnedEnvelopeInTransaction(
                tx,
                ownerId,
                envelopeId
            );
            if (!result) throw envelopeNotFound();
            await envelopeRepository.createAuditEvent(tx, {
                envelopeId,
                actorType: "USER",
                actorUserId: ownerId,
                eventType: "ENVELOPE_UPDATED",
                entityType: "Envelope",
                entityId: envelopeId,
                metadata: {
                    changedFields,
                    ...(visibilityOnly && { shareSubmittedFields: result.shareSubmittedFields }),
                    structuralChange,
                    configurationVersion: result.configurationVersion,
                },
                ...auditData(audit),
            });
            return toEnvelopeView(result);
        });
    },

    async deleteEnvelope(
        ownerId: string,
        envelopeIdValue: unknown,
        audit: EnvelopeAuditContext = {}
    ): Promise<void> {
        const envelopeId = envelopeIdSchema.parse(envelopeIdValue);
        await prisma.$transaction(async (tx) => {
            const envelope = await tx.envelope.findFirst({
                where: { id: envelopeId, creatorId: ownerId },
                select: { deletedAt: true, status: true },
            });
            if (!envelope) throw envelopeNotFound();
            if (envelope.deletedAt) return;
            assertDraftEnvelope(envelope.status);

            const deletedAt = new Date();
            const deleted = await tx.envelope.updateMany({
                where: {
                    id: envelopeId,
                    creatorId: ownerId,
                    deletedAt: null,
                    status: "DRAFT",
                },
                data: { deletedAt },
            });
            if (deleted.count !== 1) {
                const latest = await tx.envelope.findFirst({
                    where: { id: envelopeId, creatorId: ownerId },
                    select: { deletedAt: true, status: true },
                });
                if (!latest) throw envelopeNotFound();
                if (latest.deletedAt) return;
                assertDraftEnvelope(latest.status);
                throw new AppError("Envelope could not be deleted", 409, "CONFLICT");
            }
            await envelopeRepository.revokeActiveSigningSessions(tx, envelopeId, deletedAt);
            await envelopeRepository.createAuditEvent(tx, {
                envelopeId,
                actorType: "USER",
                actorUserId: ownerId,
                eventType: "ENVELOPE_DELETED",
                entityType: "Envelope",
                entityId: envelopeId,
                ...auditData(audit),
            });
        });
    },
};

const parseStoredEnvelope = (value: unknown, ownerId: string): EnvelopeView => {
    const result = envelopeViewSchema.safeParse(value);
    if (!result.success) {
        throw new AppError(
            "Stored idempotency result is invalid",
            500,
            "INTERNAL_SERVER_ERROR"
        );
    }
    return { ...result.data, creatorId: ownerId };
};

const envelopeNotFound = (): AppError =>
    new AppError("Envelope not found", 404, "NOT_FOUND");

const auditData = (audit: EnvelopeAuditContext) => ({
    ...(audit.ipAddress && { ipAddress: audit.ipAddress.slice(0, 45) }),
    ...(audit.userAgent && { userAgent: audit.userAgent.slice(0, 1024) }),
    ...(audit.requestId && { requestId: audit.requestId.slice(0, 128) }),
});
