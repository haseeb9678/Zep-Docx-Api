import { z } from "zod";
import { nextRecipientColor, recipientColorSchema } from "./recipient-color.js";
import { assertDraftEnvelope } from "../../common/envelopes/envelope-editability.js";

import { AppError } from "../../common/errors/app.error.js";
import {
    incrementEnvelopeStructuralVersion,
    lockOwnedEnvelope,
} from "../../common/envelopes/envelope-lock.js";
import { executeIdempotentOperation } from "../../common/idempotency/idempotency.service.js";
import { env } from "../../config/env.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../infrastructure/database/prisma.js";
import { toRecipientView } from "./recipient.mapper.js";
import { recipientRepository } from "./recipient.repository.js";
import {
    addRecipientSchema,
    envelopeIdSchema,
    recipientIdSchema,
    removeRecipientSchema,
    updateRecipientSchema,
    updateSigningOrderSchema,
} from "./recipient.validation.js";
import type {
    RecipientAuditContext,
    RecipientMutationResult,
    RecipientView,
    SigningOrderResult,
} from "./recipient.types.js";

const ADD_RECIPIENT_OPERATION = "ADD_RECIPIENT";

const recipientViewSchema = z.strictObject({
    id: z.uuid(),
    envelopeId: z.uuid(),
    name: z.string(),
    email: z.email(),
    phone: z.string().nullable(),
    company: z.string().nullable(),
    jobTitle: z.string().nullable(),
    role: z.enum(["SIGNER", "APPROVER", "CC"]),
    colorIndex: recipientColorSchema.nullable().optional(),
    signingOrder: z.number().int().nonnegative(),
    status: z.enum([
        "PENDING",
        "SENT",
        "VIEWED",
        "SIGNED",
        "APPROVED",
        "DECLINED",
    ]),
    viewedAt: z.string().nullable(),
    signedAt: z.string().nullable(),
    declinedAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
});
const recipientMutationSchema = z.strictObject({
    recipient: recipientViewSchema.nullable(),
    configurationVersion: z.number().int().positive(),
});

function assertRecipientEmailAvailable(recipients: readonly { email: string }[], email: string) {
    if (recipients.some(recipient => recipient.email.trim().toLowerCase() === email)) {
        throw new AppError("This email is already a recipient on this envelope.", 409, "CONFLICT");
    }
}

export const recipientService = {
    async addRecipient(
        ownerId: string,
        envelopeIdValue: unknown,
        input: unknown,
        idempotencyKey: unknown,
        audit: RecipientAuditContext = {}
    ): Promise<RecipientMutationResult> {
        const envelopeId = envelopeIdSchema.parse(envelopeIdValue);
        const request = addRecipientSchema.parse(input);
        const existingEnvelope =
            await recipientRepository.findOwnedEnvelopeOutsideTransaction(
                ownerId,
                envelopeId
            );
        if (!existingEnvelope) throw notFound();

        return executeIdempotentOperation({
            userId: ownerId,
            operation: ADD_RECIPIENT_OPERATION,
            key: idempotencyKey,
            request: {
                envelopeId,
                name: request.name,
                email: request.email,
                role: request.role,
                phone: request.phone ?? null,
                company: request.company ?? null,
                jobTitle: request.jobTitle ?? null,
                ...(request.colorIndex !== undefined && { colorIndex: request.colorIndex }),
            },
            parseResponse: parseRecipientMutation,
            execute: async (tx) => {
                if (!await lockOwnedEnvelope(tx, ownerId, envelopeId)) throw notFound();
                const envelope = await recipientRepository.findOwnedEnvelope(
                    tx,
                    ownerId,
                    envelopeId
                );
                if (!envelope) throw notFound();
                assertDraftEnvelope(envelope.status);
                const active = await recipientRepository.listActiveIdentities(tx, envelopeId);
                assertRecipientEmailAvailable(active, request.email);
                const activeCount = active.length;
                if (activeCount >= env.MAX_RECIPIENTS_PER_ENVELOPE) {
                    throw new AppError(
                        "Envelope has reached its recipient limit",
                        409,
                        "CONFLICT"
                    );
                }
                const requiredCount = request.role === "CC"
                    ? 0
                    : await recipientRepository.countActiveRequired(tx, envelopeId);
                const version = await bumpConfigurationVersion(
                    tx,
                    ownerId,
                    envelopeId,
                    envelope.configurationVersion
                );
                const recipient = await recipientRepository.create(tx, {
                    envelopeId,
                    userId: null,
                    name: request.name,
                    email: request.email,
                    role: request.role,
                    phone: request.phone ?? null,
                    company: request.company ?? null,
                    jobTitle: request.jobTitle ?? null,
                    signingOrder: request.role === "CC" ? 0 : requiredCount + 1,
                    status: "PENDING",
                    colorIndex: request.colorIndex ?? nextRecipientColor(active),
                });
                if (request.role !== "CC") {
                    await incrementEnvelopeStructuralVersion(tx, envelopeId);
                }
                await createAudit(tx, {
                    ownerId,
                    envelopeId,
                    recipientId: recipient.id,
                    eventType: "RECIPIENT_ADDED",
                    metadata: {
                        role: request.role,
                        signingOrder: recipient.signingOrder,
                    },
                    audit,
                });
                return {
                    resourceId: recipient.id,
                    responseStatus: 201,
                    responseBody: {
                        recipient: toRecipientView(recipient),
                        configurationVersion: version,
                    },
                };
            },
        });
    },

    async listRecipients(
        ownerId: string,
        envelopeIdValue: unknown
    ): Promise<RecipientView[]> {
        const envelopeId = envelopeIdSchema.parse(envelopeIdValue);
        const envelope = await recipientRepository.findOwnedEnvelopeOutsideTransaction(
            ownerId,
            envelopeId
        );
        if (!envelope) throw notFound();
        const recipients = await recipientRepository.listActiveForEnvelope(
            ownerId,
            envelopeId
        );
        if (recipients.length > env.MAX_RECIPIENTS_PER_ENVELOPE) {
            throw new AppError(
                "Envelope exceeds the configured recipient limit",
                500,
                "INTERNAL_SERVER_ERROR"
            );
        }
        return recipients.map(toRecipientView);
    },

    async getRecipient(
        ownerId: string,
        envelopeIdValue: unknown,
        recipientIdValue: unknown
    ): Promise<RecipientView> {
        const envelopeId = envelopeIdSchema.parse(envelopeIdValue);
        const recipientId = recipientIdSchema.parse(recipientIdValue);
        const recipient = await recipientRepository.findActiveOwnedRecipient(
            ownerId,
            envelopeId,
            recipientId
        );
        if (!recipient) throw notFound();
        return toRecipientView(recipient);
    },

    async updateRecipient(
        ownerId: string,
        envelopeIdValue: unknown,
        recipientIdValue: unknown,
        input: unknown,
        audit: RecipientAuditContext = {}
    ): Promise<RecipientMutationResult> {
        const envelopeId = envelopeIdSchema.parse(envelopeIdValue);
        const recipientId = recipientIdSchema.parse(recipientIdValue);
        const request = updateRecipientSchema.parse(input);
        const colorOnly = request.colorIndex !== undefined && request.name === undefined && request.email === undefined &&
            request.role === undefined && request.phone === undefined && request.company === undefined && request.jobTitle === undefined;
        const identityChange =
            request.name !== undefined ||
            request.email !== undefined ||
            request.role !== undefined;

        return prisma.$transaction(async (tx) => {
            if (!await lockOwnedEnvelope(tx, ownerId, envelopeId)) throw notFound();
            const envelope = await recipientRepository.findOwnedEnvelope(
                tx,
                ownerId,
                envelopeId
            );
            if (!envelope) throw notFound();
            assertDraftEnvelope(envelope.status);
            const current = await recipientRepository.findRecipient(
                tx,
                envelopeId,
                recipientId
            );
            if (!current || current.deletedAt !== null) throw notFound();
            if (
                identityChange &&
                envelope.configurationVersion !== request.expectedConfigurationVersion
            ) {
                throw configurationConflict();
            }

            if (request.email !== undefined && request.email !== current.email.trim().toLowerCase()) {
                const active = await recipientRepository.listActiveIdentities(tx, envelopeId);
                assertRecipientEmailAvailable(active, request.email);
            }

            const roleChanged =
                request.role !== undefined && request.role !== current.role;
            let clearedFieldCount = 0;
            if (roleChanged && request.role === "CC") {
                clearedFieldCount = await recipientRepository.countActiveFields(
                    tx,
                    recipientId
                );
                if (clearedFieldCount > 0 && !request.clearAssignedFields) {
                    throw new AppError(
                        "Changing this recipient to CC requires explicitly clearing assigned working fields",
                        409,
                        "CONFLICT"
                    );
                }
            }

            if (identityChange) {
                await bumpConfigurationVersion(tx, ownerId, envelopeId,
                    requireExpectedConfigurationVersion(request.expectedConfigurationVersion));
            } else if (!colorOnly) {
                await incrementConfigurationVersion(tx, ownerId, envelopeId);
            }
            const data = {
                ...(request.colorIndex !== undefined && { colorIndex: request.colorIndex }),
                ...(request.name !== undefined && { name: request.name }),
                ...(request.email !== undefined && { email: request.email }),
                ...(request.phone !== undefined && { phone: request.phone }),
                ...(request.company !== undefined && { company: request.company }),
                ...(request.jobTitle !== undefined && { jobTitle: request.jobTitle }),
                ...(roleChanged && { role: request.role }),
                ...(roleChanged && request.role === "CC" && { signingOrder: 0 }),
                ...(roleChanged &&
                    current.role === "CC" &&
                    request.role !== "CC" && {
                        signingOrder:
                            (await recipientRepository.countActiveRequired(tx, envelopeId)) + 1,
                    }),
            };
            if (clearedFieldCount > 0 && request.role === "CC") {
                await recipientRepository.clearActiveFields(
                    tx,
                    recipientId,
                    new Date()
                );
            }
            const updated = await recipientRepository.update(
                tx,
                { id: recipientId, envelopeId, deletedAt: null },
                data
            );
            if (updated.count !== 1) throw configurationConflict();
            if (roleChanged && (current.role !== "CC" || request.role !== "CC")) {
                await incrementEnvelopeStructuralVersion(tx, envelopeId);
            }

            if (
                roleChanged &&
                envelope.signingMode === "SEQUENTIAL" &&
                request.role === "CC"
            ) {
                const remaining =
                    await recipientRepository.findActiveRecipients(
                        tx,
                        envelopeId,
                        true
                    );
                await updateSigningOrderRows(
                    tx,
                    envelopeId,
                    remaining.map(({ id }) => id)
                );
            }

            const recipient = await recipientRepository.findRecipient(
                tx,
                envelopeId,
                recipientId
            );
            const configuration =
                await currentConfiguration(tx, ownerId, envelopeId);
            if (!recipient || recipient.deletedAt !== null) throw notFound();
            if (!configuration) throw notFound();
            const changedFields = Object.keys(data);
            await createAudit(tx, {
                ownerId,
                envelopeId,
                recipientId,
                eventType: "RECIPIENT_UPDATED",
                metadata: { changedFields, clearedFieldCount },
                audit,
            });
            return {
                recipient: toRecipientView(recipient),
                configurationVersion: configuration.configurationVersion,
            };
        });
    },

    async removeRecipient(
        ownerId: string,
        envelopeIdValue: unknown,
        recipientIdValue: unknown,
        input: unknown,
        audit: RecipientAuditContext = {}
    ): Promise<RecipientMutationResult> {
        const envelopeId = envelopeIdSchema.parse(envelopeIdValue);
        const recipientId = recipientIdSchema.parse(recipientIdValue);
        const request = removeRecipientSchema.parse(input ?? {});

        return prisma.$transaction(async (tx) => {
            if (!await lockOwnedEnvelope(tx, ownerId, envelopeId)) throw notFound();
            const envelope = await recipientRepository.findOwnedEnvelope(
                tx,
                ownerId,
                envelopeId
            );
            if (!envelope) throw notFound();
            assertDraftEnvelope(envelope.status);
            const recipient = await recipientRepository.findRecipient(
                tx,
                envelopeId,
                recipientId
            );
            if (!recipient) throw notFound();
            if (recipient.deletedAt !== null) {
                return {
                    recipient: null,
                    configurationVersion: envelope.configurationVersion,
                };
            }
            const fieldCount = await recipientRepository.countActiveFields(
                tx,
                recipientId
            );
            if (fieldCount > 0 && !request.clearAssignedFields) {
                throw new AppError(
                    "Recipient removal requires explicitly clearing assigned working fields",
                    409,
                    "CONFLICT"
                );
            }
            const version = await bumpConfigurationVersion(
                tx,
                ownerId,
                envelopeId,
                envelope.configurationVersion
            );
            const deletedAt = new Date();
            if (fieldCount > 0) {
                await recipientRepository.clearActiveFields(
                    tx,
                    recipientId,
                    deletedAt
                );
            }
            const removed = await recipientRepository.update(
                tx,
                { id: recipientId, envelopeId, deletedAt: null },
                { deletedAt }
            );
            if (removed.count !== 1) throw configurationConflict();
            if (recipient.role !== "CC") {
                await incrementEnvelopeStructuralVersion(tx, envelopeId);
            }

            if (
                envelope.signingMode === "SEQUENTIAL" &&
                recipient.role !== "CC"
            ) {
                const remaining =
                    await recipientRepository.findActiveRecipients(
                        tx,
                        envelopeId,
                        true
                    );
                await updateSigningOrderRows(
                    tx,
                    envelopeId,
                    remaining.map(({ id }) => id)
                );
            }
            await createAudit(tx, {
                ownerId,
                envelopeId,
                recipientId,
                eventType: "RECIPIENT_REMOVED",
                metadata: { clearedFieldCount: fieldCount },
                audit,
            });
            return { recipient: null, configurationVersion: version };
        });
    },

    async updateSigningOrder(
        ownerId: string,
        envelopeIdValue: unknown,
        input: unknown,
        audit: RecipientAuditContext = {}
    ): Promise<SigningOrderResult> {
        const envelopeId = envelopeIdSchema.parse(envelopeIdValue);
        const request = updateSigningOrderSchema.parse(input);

        return prisma.$transaction(async (tx) => {
            if (!await lockOwnedEnvelope(tx, ownerId, envelopeId)) throw notFound();
            const envelope = await recipientRepository.findOwnedEnvelope(
                tx,
                ownerId,
                envelopeId
            );
            if (!envelope) throw notFound();
            assertDraftEnvelope(envelope.status);
            const required = await recipientRepository.findActiveRecipients(
                tx,
                envelopeId,
                true
            );
            if (request.recipientIds) {
                const supplied = new Set(request.recipientIds);
                if (
                    supplied.size !== required.length ||
                    required.some(({ id }) => !supplied.has(id))
                ) {
                    throw new AppError(
                        "Signing order must include every active required recipient in this envelope exactly once",
                        400,
                        "BAD_USER_INPUT"
                    );
                }
            }

            if (
                envelope.signingMode === request.signingMode &&
                request.recipientIds === undefined
            ) {
                const recipients = await recipientRepository.findActiveRecipients(
                    tx,
                    envelopeId
                );
                return {
                    signingMode: envelope.signingMode,
                    configurationVersion: envelope.configurationVersion,
                    recipients: recipients.map(toRecipientView),
                };
            }
            const updated = await recipientRepository.updateEnvelopeConfiguration(
                tx,
                ownerId,
                envelopeId,
                request.expectedConfigurationVersion,
                request.signingMode
            );
            if (updated.count !== 1) throw configurationConflict();
            if (request.recipientIds) {
                await updateSigningOrderRows(tx, envelopeId, request.recipientIds);
                await createAudit(tx, {
                    ownerId,
                    envelopeId,
                    eventType: "SIGNING_ORDER_UPDATED",
                    metadata: { recipientIds: request.recipientIds },
                    audit,
                });
            }
            if (envelope.signingMode !== request.signingMode) {
                await createAudit(tx, {
                    ownerId,
                    envelopeId,
                    eventType: "SIGNING_MODE_UPDATED",
                    metadata: {
                        previousMode: envelope.signingMode,
                        signingMode: request.signingMode,
                    },
                    audit,
                });
            }
            const result = await currentConfiguration(tx, ownerId, envelopeId);
            const recipients = await recipientRepository.findActiveRecipients(
                tx,
                envelopeId
            );
            if (!result) throw notFound();
            return {
                signingMode: result.signingMode,
                configurationVersion: result.configurationVersion,
                recipients: recipients.map(toRecipientView),
            };
        });
    },
};

const bumpConfigurationVersion = async (
    tx: Parameters<typeof recipientRepository.updateEnvelopeConfiguration>[0],
    ownerId: string,
    envelopeId: string,
    expectedVersion: number
): Promise<number> => {
    const updated = await recipientRepository.bumpEnvelopeConfiguration(
        tx,
        ownerId,
        envelopeId,
        expectedVersion
    );
    if (updated.count !== 1) throw configurationConflict();
    const result = await currentConfiguration(tx, ownerId, envelopeId);
    if (!result) throw notFound();
    return result.configurationVersion;
};

const requireExpectedConfigurationVersion = (
    value: number | undefined
): number => {
    if (value === undefined) throw configurationConflict();
    return value;
};

const incrementConfigurationVersion = async (
    tx: Parameters<typeof recipientRepository.incrementEnvelopeConfiguration>[0],
    ownerId: string,
    envelopeId: string
): Promise<number> => {
    const updated = await recipientRepository.incrementEnvelopeConfiguration(
        tx,
        ownerId,
        envelopeId
    );
    if (updated.count !== 1) throw configurationConflict();
    const result = await currentConfiguration(tx, ownerId, envelopeId);
    if (!result) throw notFound();
    return result.configurationVersion;
};

const currentConfiguration = (
    tx: Parameters<typeof recipientRepository.getEnvelopeConfiguration>[0],
    ownerId: string,
    envelopeId: string
) => recipientRepository.getEnvelopeConfiguration(tx, ownerId, envelopeId);

const updateSigningOrderRows = async (
    tx: Parameters<typeof recipientRepository.updateRequiredSigningOrder>[0],
    envelopeId: string,
    recipientIds: readonly string[]
): Promise<void> => {
    const changed = await recipientRepository.updateRequiredSigningOrder(
        tx,
        envelopeId,
        recipientIds
    );
    if (changed !== recipientIds.length) throw configurationConflict();
};

const createAudit = (
    tx: Parameters<typeof recipientRepository.createAuditEvent>[0],
    input: {
        ownerId: string;
        envelopeId: string;
        recipientId?: string;
        eventType: string;
        metadata: Prisma.InputJsonObject;
        audit: RecipientAuditContext;
    }
) => recipientRepository.createAuditEvent(tx, {
    envelopeId: input.envelopeId,
    actorType: "USER",
    actorUserId: input.ownerId,
    eventType: input.eventType,
    entityType: input.recipientId ? "Recipient" : "Envelope",
    ...(input.recipientId && { entityId: input.recipientId }),
    metadata: input.metadata,
    ...(input.audit.ipAddress && {
        ipAddress: input.audit.ipAddress.slice(0, 45),
    }),
    ...(input.audit.userAgent && {
        userAgent: input.audit.userAgent.slice(0, 1024),
    }),
    ...(input.audit.requestId && {
        requestId: input.audit.requestId.slice(0, 128),
    }),
});

const parseRecipientMutation = (value: unknown): RecipientMutationResult => {
    const result = recipientMutationSchema.safeParse(value);
    if (!result.success) {
        throw new AppError(
            "Stored idempotency result is invalid",
            500,
            "INTERNAL_SERVER_ERROR"
        );
    }
    return result.data;
};

const notFound = (): AppError =>
    new AppError("Envelope or recipient not found", 404, "NOT_FOUND");

const configurationConflict = (): AppError =>
    new AppError(
        "Envelope configuration changed; reload before retrying",
        409,
        "CONFLICT"
    );
