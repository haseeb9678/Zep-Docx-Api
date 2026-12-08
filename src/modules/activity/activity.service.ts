import { createHash } from "node:crypto";
import { z } from "zod";

import { AppError } from "../../common/errors/app.error.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { activityRepository } from "./activity.repository.js";

const inputSchema = z.strictObject({
    envelopeId: z.uuid(),
    first: z.coerce.number().int().min(1).max(50).default(20),
    after: z.string().max(2048).nullish().transform((value) => value ?? undefined),
    filter: z.strictObject({
        eventTypes: z.array(z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/)).max(50).optional(),
        recipientId: z.uuid().optional(),
        revisionId: z.uuid().optional(),
        from: z.iso.datetime().optional(),
        to: z.iso.datetime().optional(),
        order: z.enum(["NEWEST_FIRST", "OLDEST_FIRST"]).default("NEWEST_FIRST"),
    }).nullish().transform((value) => value ?? { order: "NEWEST_FIRST" as const }),
});

const cursorSchema = z.strictObject({
    envelopeId: z.uuid(),
    id: z.uuid(),
    createdAt: z.iso.datetime(),
    filterHash: z.string().regex(/^[a-f0-9]{64}$/),
});

const metadataAllowlist: Record<string, readonly string[]> = {
    ENVELOPE_CREATED: ["signingMode"],
    ENVELOPE_UPDATED: ["changedFields"],
    DOCUMENT_ADDED: ["name", "pageCount", "sizeBytes"],
    DOCUMENT_UPDATED: ["changedFields"],
    DOCUMENT_REPLACED: ["name", "pageCount", "sizeBytes"],
    DOCUMENT_REMOVED: ["name"],
    RECIPIENT_ADDED: ["role", "signingOrder"],
    RECIPIENT_UPDATED: ["changedFields"],
    RECIPIENT_REMOVED: ["role"],
    SIGNING_ORDER_UPDATED: ["signingOrder"],
    SIGNING_MODE_UPDATED: ["signingMode"],
    FIELD_ADDED: ["fieldType", "pageNumber"],
    FIELD_UPDATED: ["fieldType", "changedFields"],
    FIELD_REMOVED: ["fieldType"],
    FIELD_BATCH_SAVED: ["fieldCount"],
    SIGNING_INVITATION_REQUESTED: ["recipientCount"],
    SIGNING_INVITATION_ACCEPTED: ["provider", "acceptedAt"],
    SIGNING_INVITATION_FAILED: ["attempts"],
    SIGNING_DOCUMENT_ACCESS_AUTHORIZED: ["revisionId"],
    SIGNING_INVITATION_EXCHANGED: [],
    SIGNATURE_ASSET_UPLOAD_REQUESTED: ["fieldPurpose", "sizeBytes"],
    SIGNATURE_ASSET_UPLOAD_CONFIRMED: ["fieldPurpose", "sizeBytes"],
    SIGNATURE_ADOPTED: ["method"],
    ELECTRONIC_CONSENT_ACCEPTED: ["consentPolicyVersion", "acceptedAt"],
    SIGNING_FIELDS_SAVED: ["fieldCount"],
    RECIPIENT_SIGNED: ["signedAt"],
    NEXT_RECIPIENT_ACTIVATED: ["signingOrder"],
    SIGNING_COMPLETED: ["completedAt"],
    RECIPIENT_APPROVED: ["approvedAt"],
    RECIPIENT_DECLINED: ["declinedAt"],
    ENVELOPE_EXPIRED: ["expiredAt"],
    ENVELOPE_FINALIZED: ["completedAt"],
    SIGNED_DOCUMENT_PUBLISHED: ["filename", "checksum"],
    AUDIT_CERTIFICATE_PUBLISHED: ["filename", "checksum"],
    PDF_GENERATION_RETRIED: ["revisionId"],
    COMPLETION_EMAIL_ACCEPTED: ["provider", "recipientRole"],
    COMPLETION_EMAIL_FAILED: ["attempts", "recipientRole"],
    RECIPIENT_ACTION_EMAIL_ACCEPTED: ["provider", "recipientRole"],
    RECIPIENT_ACTION_EMAIL_FAILED: ["attempts", "recipientRole"],
};

export const sanitizeActivityMetadata = (eventType: string, value: unknown): Record<string, string | number | boolean> => {
    if (!isRecord(value)) return {};
    const keys = metadataAllowlist[eventType] ?? [];
    const safe: Record<string, string | number | boolean> = {};
    for (const key of keys) {
        const item = value[key];
        if (typeof item === "boolean" || typeof item === "number") {
            safe[key] = item;
        } else if (typeof item === "string") {
            safe[key] = item.slice(0, 200);
        } else if (Array.isArray(item)) {
            const strings = item.filter((entry): entry is string => typeof entry === "string")
                .slice(0, 25)
                .map((entry) => entry.slice(0, 100));
            if (strings.length) safe[key] = strings.join(", ");
        }
    }
    return safe;
};

export const activityService = {
    async listEnvelopeActivity(ownerId: string, input: unknown) {
        const request = inputSchema.parse(input);
        const envelope = await activityRepository.findOwnedEnvelope(ownerId, request.envelopeId);
        if (!envelope) throw new AppError("Envelope not found", 404, "NOT_FOUND");

        const filter = request.filter;
        const filterHash = hash(JSON.stringify({
            eventTypes: filter.eventTypes ?? [],
            recipientId: filter.recipientId ?? null,
            revisionId: filter.revisionId ?? null,
            from: filter.from ?? null,
            to: filter.to ?? null,
            order: filter.order,
        }));
        const cursor = decodeCursor(request.after, request.envelopeId, filterHash);
        const clauses: Prisma.AuditEventWhereInput[] = [];
        if (filter.eventTypes?.length) clauses.push({ eventType: { in: filter.eventTypes } });
        if (filter.revisionId) clauses.push({ envelopeRevisionId: filter.revisionId });
        if (filter.from || filter.to) {
            clauses.push({
                createdAt: {
                    ...(filter.from && { gte: new Date(filter.from) }),
                    ...(filter.to && { lte: new Date(filter.to) }),
                },
            });
        }
        if (filter.recipientId) {
            const revisionRecipients = await activityRepository.findRevisionRecipientIds(
                request.envelopeId,
                filter.recipientId,
            );
            clauses.push({
                OR: [
                    { actorRecipientId: filter.recipientId },
                    { entityType: "Recipient", entityId: filter.recipientId },
                    ...(revisionRecipients.length
                        ? [{
                            entityType: "RevisionRecipient",
                            entityId: { in: revisionRecipients.map(({ id }) => id) },
                        }]
                        : []),
                ],
            });
        }
        if (cursor) {
            const createdAt = new Date(cursor.createdAt);
            const comparison = filter.order === "OLDEST_FIRST" ? "gt" : "lt";
            clauses.push({
                OR: [
                    { createdAt: { [comparison]: createdAt } },
                    { createdAt, id: { [comparison]: cursor.id } },
                ],
            });
        }
        const order = filter.order === "OLDEST_FIRST" ? "asc" : "desc";
        const records = await activityRepository.listEvents(
            {
                envelopeId: request.envelopeId,
                AND: clauses,
            },
            order,
            request.first + 1,
        );
        const hasNextPage = records.length > request.first;
        const items = records.slice(0, request.first);
        const relatedRecipientIds = new Set<string>();
        const relatedRevisionRecipientIds = new Set<string>();
        for (const event of items) {
            if (event.actorRecipient?.id) relatedRecipientIds.add(event.actorRecipient.id);
            if (event.entityType === "Recipient" && event.entityId) relatedRecipientIds.add(event.entityId);
            if (event.entityType === "RevisionRecipient" && event.entityId) {
                relatedRevisionRecipientIds.add(event.entityId);
            }
        }
        const [recipientNames, revisionRecipientNames] = await Promise.all([
            activityRepository.findRecipientNames(request.envelopeId, [...relatedRecipientIds]),
            activityRepository.findRevisionRecipientNames(request.envelopeId, [...relatedRevisionRecipientIds]),
        ]);
        const recipientNameById = new Map(recipientNames.map(({ id, name }) => [id, name]));
        for (const row of revisionRecipientNames) {
            recipientNameById.set(row.recipient.id, row.recipient.name);
        }
        const mapped = items.map((event) => {
            const relatedRecipientId = event.actorRecipient?.id ??
                (event.entityType === "Recipient" ? event.entityId : null) ??
                (event.entityType === "RevisionRecipient"
                    ? revisionRecipientNames.find(({ id }) => id === event.entityId)?.recipient.id ?? null
                    : null);
            const actorName = event.actorType === "SYSTEM"
                ? "Zep Docx system"
                : event.actorType === "RECIPIENT"
                    ? event.actorRecipient?.name ?? "Recipient"
                    : [event.actorUser?.firstName, event.actorUser?.lastName].filter(Boolean).join(" ") || "Envelope creator";
            return {
                id: event.id,
                envelopeId: event.envelopeId ?? request.envelopeId,
                eventType: event.eventType,
                actorType: event.actorType,
                actorName,
                createdAt: event.createdAt.toISOString(),
                revisionId: event.envelopeRevisionId,
                revisionNumber: event.revision?.revisionNumber ?? null,
                recipientId: relatedRecipientId,
                recipientName: relatedRecipientId ? recipientNameById.get(relatedRecipientId) ?? null : null,
                entityType: event.entityType,
                entityId: event.entityId,
                metadata: sanitizeActivityMetadata(event.eventType, event.metadata),
                ipAddress: event.ipAddress,
                userAgent: event.userAgent?.slice(0, 1024) ?? null,
            };
        });
        const last = items.at(-1);
        return {
            items: mapped,
            pageInfo: {
                hasNextPage,
                endCursor: hasNextPage && last
                    ? encodeCursor({
                        envelopeId: request.envelopeId,
                        id: last.id,
                        createdAt: last.createdAt.toISOString(),
                        filterHash,
                    })
                    : null,
            },
        };
    },
};

const encodeCursor = (cursor: z.infer<typeof cursorSchema>): string =>
    Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");

const decodeCursor = (
    value: string | undefined,
    envelopeId: string,
    filterHash: string,
): z.infer<typeof cursorSchema> | null => {
    if (!value) return null;
    try {
        const parsed = cursorSchema.parse(JSON.parse(Buffer.from(value, "base64url").toString("utf8")));
        if (parsed.envelopeId !== envelopeId || parsed.filterHash !== filterHash) {
            throw new Error("Cursor scope mismatch");
        }
        return parsed;
    } catch {
        throw new AppError("Activity cursor is invalid or does not match the filters", 400, "BAD_USER_INPUT");
    }
};

const hash = (value: string): string =>
    createHash("sha256").update(value).digest("hex");

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);
