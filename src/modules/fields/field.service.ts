import { z } from "zod";

import { assertDraftEnvelope } from "../../common/envelopes/envelope-editability.js";
import { lockOwnedEnvelope } from "../../common/envelopes/envelope-lock.js";
import { AppError } from "../../common/errors/app.error.js";
import { executeIdempotentOperation } from "../../common/idempotency/idempotency.service.js";
import { env } from "../../config/env.js";
import { Prisma } from "../../generated/prisma/client.js";
import type { Prisma as PrismaTypes } from "../../generated/prisma/client.js";
import { prisma } from "../../infrastructure/database/prisma.js";
import { toFieldView } from "./field.mapper.js";
import { fieldRepository } from "./field.repository.js";
import type { FieldMutationResult, FieldRecord, FieldView, FieldAuditContext } from "./field.types.js";
import {
    addFieldSchema,
    envelopeIdSchema,
    fieldIdSchema,
    saveFieldsSchema,
    updateFieldSchema,
} from "./field.validation.js";

const ADD_FIELD_OPERATION = "ADD_DOCUMENT_FIELD";
const SAVE_FIELDS_OPERATION = "SAVE_DOCUMENT_FIELDS";

const fieldViewSchema = z.strictObject({
    id: z.uuid(),
    envelopeId: z.uuid(),
    documentId: z.uuid(),
    recipientId: z.uuid(),
    type: z.string(),
    label: z.string().nullable(),
    placeholder: z.string().nullable(),
    pageNumber: z.number().int().positive(),
    x: z.number(),
    y: z.number(),
    width: z.number(),
    height: z.number(),
    required: z.boolean(),
    readOnly: z.boolean(),
    valueSource: z.string(),
    configuration: z.json().nullable(),
    radioGroupId: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
});

const mutationResultSchema = z.strictObject({
    fields: z.array(fieldViewSchema),
    structuralVersion: z.number().int().positive(),
});

type FieldInput = z.infer<typeof addFieldSchema>;

export const fieldService = {
    async listFields(ownerId: string, envelopeIdValue: unknown): Promise<FieldView[]> {
        const envelopeId = envelopeIdSchema.parse(envelopeIdValue);
        const envelope = await fieldRepository.findOwnedEnvelopeOutsideTransaction(
            ownerId,
            envelopeId
        );
        if (!envelope) throw notFound();
        const fields = await fieldRepository.listActiveForEnvelope(ownerId, envelopeId);
        if (fields.length > env.MAX_FIELDS_PER_ENVELOPE) {
            throw new AppError(
                "Envelope exceeds the configured field limit",
                500,
                "INTERNAL_SERVER_ERROR"
            );
        }
        return fields.map(toFieldView);
    },

    async getField(
        ownerId: string,
        envelopeIdValue: unknown,
        fieldIdValue: unknown
    ): Promise<FieldView> {
        const envelopeId = envelopeIdSchema.parse(envelopeIdValue);
        const fieldId = fieldIdSchema.parse(fieldIdValue);
        const field = await fieldRepository.findActiveOwnedField(
            ownerId,
            envelopeId,
            fieldId
        );
        if (!field) throw notFound();
        return toFieldView(field);
    },

    async addField(
        ownerId: string,
        envelopeIdValue: unknown,
        input: unknown,
        idempotencyKey: unknown,
        audit: FieldAuditContext = {}
    ): Promise<FieldMutationResult> {
        const envelopeId = envelopeIdSchema.parse(envelopeIdValue);
        const request = addFieldSchema.parse(input);
        const envelope = await fieldRepository.findOwnedEnvelopeOutsideTransaction(
            ownerId,
            envelopeId
        );
        if (!envelope) throw notFound();

        return executeIdempotentOperation({
            userId: ownerId,
            operation: ADD_FIELD_OPERATION,
            key: idempotencyKey,
            request: { envelopeId, field: request },
            parseResponse: parseMutationResult,
            execute: async (tx) => {
                await lockEnvelope(tx, ownerId, envelopeId);
                const current = await requireWorkingEnvelope(tx, ownerId, envelopeId);
                await assertRecipient(tx, envelopeId, request.recipientId);
                assertPageInDocument(request.pageNumber, current.document.pageCount);
                const existing = await fieldRepository.listActiveFields(
                    tx,
                    envelopeId,
                    current.document.id
                );
                assertFieldCapacity(existing.length, 1);
                const created = await fieldRepository.create(
                    tx,
                    toCreateData(envelopeId, current.document.id, request)
                );
                if (request.type === "RADIO") {
                    assertRadioGroups([...existing, created]);
                }
                await bumpConfiguration(tx, ownerId, envelopeId);
                await createAudit(tx, {
                    ownerId,
                    envelopeId,
                    fieldId: created.id,
                    eventType: "FIELD_ADDED",
                    metadata: { type: created.type, documentId: current.document.id },
                    audit,
                });
                const result = await mutationResult(tx, envelopeId, [created]);
                return {
                    resourceId: created.id,
                    responseStatus: 201,
                    responseBody: result,
                };
            },
        });
    },

    async updateField(
        ownerId: string,
        envelopeIdValue: unknown,
        fieldIdValue: unknown,
        input: unknown,
        audit: FieldAuditContext = {}
    ): Promise<FieldMutationResult> {
        const envelopeId = envelopeIdSchema.parse(envelopeIdValue);
        const fieldId = fieldIdSchema.parse(fieldIdValue);
        const patch = updateFieldSchema.parse(input);

        return prisma.$transaction(async (tx) => {
            await lockEnvelope(tx, ownerId, envelopeId);
            const currentEnvelope = await requireWorkingEnvelope(tx, ownerId, envelopeId);
            const current = await fieldRepository.findActiveField(
                tx,
                envelopeId,
                currentEnvelope.document.id,
                fieldId
            );
            if (!current) throw notFound();
            const request = mergeFieldPatch(current, patch);
            await assertRecipient(tx, envelopeId, request.recipientId);
            assertPageInDocument(request.pageNumber, currentEnvelope.document.pageCount);
            const updated = await applyUpdate(tx, envelopeId, current, request);
            if (current.type === "RADIO" || request.type === "RADIO") {
                const fields = await fieldRepository.listActiveFields(
                    tx,
                    envelopeId,
                    currentEnvelope.document.id
                );
                assertRadioGroups(fields);
            }
            await bumpConfiguration(tx, ownerId, envelopeId);
            await createAudit(tx, {
                ownerId,
                envelopeId,
                fieldId: updated.id,
                eventType: "FIELD_UPDATED",
                metadata: {
                    type: updated.type,
                    reassigned: current.recipientId !== request.recipientId,
                    ...(current.recipientId !== request.recipientId && {
                        previousFieldId: current.id,
                    }),
                },
                audit,
            });
            return mutationResult(tx, envelopeId, [updated]);
        });
    },

    async removeField(
        ownerId: string,
        envelopeIdValue: unknown,
        fieldIdValue: unknown,
        audit: FieldAuditContext = {}
    ): Promise<FieldMutationResult> {
        const envelopeId = envelopeIdSchema.parse(envelopeIdValue);
        const fieldId = fieldIdSchema.parse(fieldIdValue);

        return prisma.$transaction(async (tx) => {
            await lockEnvelope(tx, ownerId, envelopeId);
            const currentEnvelope = await requireWorkingEnvelope(tx, ownerId, envelopeId);
            const field = await fieldRepository.findActiveField(
                tx,
                envelopeId,
                currentEnvelope.document.id,
                fieldId
            );
            if (!field) throw notFound();
            const removed = await fieldRepository.update(
                tx,
                { id: fieldId, envelopeId, documentId: currentEnvelope.document.id, deletedAt: null },
                { deletedAt: new Date() }
            );
            if (removed.count !== 1) throw concurrentConflict();
            if (field.type === "RADIO") {
                const remaining = await fieldRepository.listActiveFields(
                    tx,
                    envelopeId,
                    currentEnvelope.document.id
                );
                assertRadioGroups(remaining);
            }
            await bumpConfiguration(tx, ownerId, envelopeId);
            await createAudit(tx, {
                ownerId,
                envelopeId,
                fieldId,
                eventType: "FIELD_REMOVED",
                metadata: { type: field.type },
                audit,
            });
            return mutationResult(tx, envelopeId, []);
        });
    },

    async saveFields(
        ownerId: string,
        envelopeIdValue: unknown,
        input: unknown,
        idempotencyKey: unknown,
        audit: FieldAuditContext = {}
    ): Promise<FieldMutationResult> {
        const envelopeId = envelopeIdSchema.parse(envelopeIdValue);
        const request = saveFieldsSchema.parse(input);
        const envelope = await fieldRepository.findOwnedEnvelopeOutsideTransaction(
            ownerId,
            envelopeId
        );
        if (!envelope) throw notFound();

        return executeIdempotentOperation({
            userId: ownerId,
            operation: SAVE_FIELDS_OPERATION,
            key: idempotencyKey,
            request: { envelopeId, input: request },
            parseResponse: parseMutationResult,
            execute: async (tx) => {
                await lockEnvelope(tx, ownerId, envelopeId);
                const currentEnvelope = await requireWorkingEnvelope(tx, ownerId, envelopeId);
                if (currentEnvelope.structuralVersion !== request.expectedStructuralVersion) {
                    throw concurrentConflict();
                }
                const existing = await fieldRepository.listActiveFields(
                    tx,
                    envelopeId,
                    currentEnvelope.document.id
                );
                const recipients = await fieldRepository.listRecipients(tx, envelopeId);
                const recipientIds = new Set(recipients.map(({ id }) => id));
                const byId = new Map(existing.map((field) => [field.id, field]));
                let validateRadioGroups = false;

                for (const operation of request.operations) {
                    if (operation.operation === "CREATE") {
                        assertKnownRecipient(recipientIds, operation.field.recipientId);
                        if (operation.field.type === "RADIO") {
                            validateRadioGroups = true;
                        }
                        assertPageInDocument(
                            operation.field.pageNumber,
                            currentEnvelope.document.pageCount
                        );
                        const created = await fieldRepository.create(
                            tx,
                            toCreateData(
                                envelopeId,
                                currentEnvelope.document.id,
                                operation.field,
                                operation.clientId,
                            )
                        );
                        byId.set(created.id, created);
                        continue;
                    }

                    const fieldId = operation.operation === "DELETE"
                        ? operation.id
                        : operation.field.id;
                    const current = byId.get(fieldId);
                    if (!current) throw notFound();
                    if (operation.operation === "DELETE") {
                        if (current.type === "RADIO") validateRadioGroups = true;
                        const removed = await fieldRepository.update(
                            tx,
                            {
                                id: fieldId,
                                envelopeId,
                                documentId: currentEnvelope.document.id,
                                deletedAt: null,
                            },
                            { deletedAt: new Date() }
                        );
                        if (removed.count !== 1) throw concurrentConflict();
                        byId.delete(fieldId);
                        continue;
                    }

                    assertKnownRecipient(recipientIds, operation.field.recipientId);
                    assertPageInDocument(
                        operation.field.pageNumber,
                        currentEnvelope.document.pageCount
                    );
                    if (
                        current.type === "RADIO" ||
                        operation.field.type === "RADIO"
                    ) {
                        validateRadioGroups = true;
                    }
                    const updated = await applyUpdate(
                        tx,
                        envelopeId,
                        current,
                        operation.field
                    );
                    byId.delete(fieldId);
                    byId.set(updated.id, updated);
                }

                const resultingFields = await fieldRepository.listActiveFields(
                    tx,
                    envelopeId,
                    currentEnvelope.document.id
                );
                assertFieldCapacity(resultingFields.length, 0);
                if (validateRadioGroups) {
                    assertRadioGroups(resultingFields);
                }
                await bumpConfiguration(tx, ownerId, envelopeId);
                await fieldRepository.createAuditEvent(tx, {
                    envelopeId,
                    actorType: "USER",
                    actorUserId: ownerId,
                    eventType: "FIELD_BATCH_SAVED",
                    entityType: "Envelope",
                    entityId: envelopeId,
                    metadata: { fieldCount: request.operations.length },
                    ...(audit.ipAddress && { ipAddress: audit.ipAddress.slice(0, 45) }),
                    ...(audit.userAgent && { userAgent: audit.userAgent.slice(0, 1024) }),
                    ...(audit.requestId && { requestId: audit.requestId.slice(0, 128) }),
                });
                const result = await mutationResult(tx, envelopeId, resultingFields);
                return {
                    resourceId: envelopeId,
                    responseStatus: 200,
                    responseBody: result,
                };
            },
        });
    },
};

const requireWorkingEnvelope = async (
    tx: PrismaTypes.TransactionClient,
    ownerId: string,
    envelopeId: string
) => {
    const envelope = await fieldRepository.findOwnedEnvelope(tx, ownerId, envelopeId);
    if (!envelope) throw notFound();
    assertDraftEnvelope(envelope.status);
    if (!envelope.document || envelope.document.deletedAt !== null) {
        throw new AppError("Envelope has no active document", 409, "CONFLICT");
    }
    return { ...envelope, document: envelope.document };
};

const lockEnvelope = async (
    tx: PrismaTypes.TransactionClient,
    ownerId: string,
    envelopeId: string
): Promise<void> => {
    if (!await lockOwnedEnvelope(tx, ownerId, envelopeId)) throw notFound();
};

const assertRecipient = async (
    tx: PrismaTypes.TransactionClient,
    envelopeId: string,
    recipientId: string
): Promise<void> => {
    if (!await fieldRepository.findRecipient(tx, envelopeId, recipientId)) {
        throw new AppError(
            "Field recipient must be an active signer or approver on this envelope",
            400,
            "BAD_USER_INPUT"
        );
    }
};

const assertKnownRecipient = (
    recipientIds: ReadonlySet<string>,
    recipientId: string
): void => {
    if (!recipientIds.has(recipientId)) {
        throw new AppError(
            "Field recipient must be an active signer or approver on this envelope",
            400,
            "BAD_USER_INPUT"
        );
    }
};

const assertFieldCapacity = (existingCount: number, additions: number): void => {
    if (existingCount + additions > env.MAX_FIELDS_PER_ENVELOPE) {
        throw new AppError("Envelope has reached its field limit", 409, "CONFLICT");
    }
};

const assertPageInDocument = (pageNumber: number, pageCount: number): void => {
    if (pageNumber > pageCount) {
        throw new AppError(
            "Field page number exceeds the active document page count",
            400,
            "BAD_USER_INPUT"
        );
    }
};

const toCreateData = (
    envelopeId: string,
    documentId: string,
    field: FieldInput,
    clientId?: string,
): PrismaTypes.DocumentFieldUncheckedCreateInput => ({
    ...(clientId && { id: clientId }),
    envelopeId,
    documentId,
    recipientId: field.recipientId,
    type: field.type,
    label: field.label ?? null,
    placeholder: field.placeholder ?? null,
    pageNumber: field.pageNumber,
    x: field.x,
    y: field.y,
    width: field.width,
    height: field.height,
    required: field.required,
    readOnly: field.readOnly,
    valueSource: field.valueSource,
    configuration: field.configuration == null
        ? Prisma.DbNull
        : field.configuration as PrismaTypes.InputJsonValue,
    radioGroupId: field.radioGroupId ?? null,
});

const mergeFieldPatch = (
    current: FieldRecord,
    patch: z.infer<typeof updateFieldSchema>
): FieldInput => addFieldSchema.parse({
    recipientId: patch.recipientId ?? current.recipientId,
    type: patch.type ?? current.type,
    label: patch.label === undefined ? current.label : patch.label,
    placeholder: patch.placeholder === undefined
        ? current.placeholder
        : patch.placeholder,
    pageNumber: patch.pageNumber ?? current.pageNumber,
    x: patch.x ?? current.x,
    y: patch.y ?? current.y,
    width: patch.width ?? current.width,
    height: patch.height ?? current.height,
    required: patch.required ?? current.required,
    readOnly: patch.readOnly ?? current.readOnly,
    valueSource: patch.valueSource ?? current.valueSource,
    configuration: patch.configuration === undefined
        ? current.configuration
        : patch.configuration,
    radioGroupId: patch.radioGroupId === undefined
        ? current.radioGroupId
        : patch.radioGroupId,
});

const applyUpdate = async (
    tx: PrismaTypes.TransactionClient,
    envelopeId: string,
    current: FieldRecord,
    next: FieldInput
): Promise<FieldRecord> => {
    if (current.recipientId !== next.recipientId) {
        const removed = await fieldRepository.update(
            tx,
            { id: current.id, envelopeId, deletedAt: null },
            { deletedAt: new Date() }
        );
        if (removed.count !== 1) throw concurrentConflict();
        return fieldRepository.create(
            tx,
            toCreateData(envelopeId, current.documentId, next)
        );
    }

    const updated = await fieldRepository.update(
        tx,
        { id: current.id, envelopeId, deletedAt: null },
        {
            recipientId: next.recipientId,
            type: next.type,
            label: next.label ?? null,
            placeholder: next.placeholder ?? null,
            pageNumber: next.pageNumber,
            x: next.x,
            y: next.y,
            width: next.width,
            height: next.height,
            required: next.required,
            readOnly: next.readOnly,
            valueSource: next.valueSource,
            configuration: next.configuration == null
                ? Prisma.DbNull
                : next.configuration as PrismaTypes.InputJsonValue,
            radioGroupId: next.radioGroupId ?? null,
        }
    );
    if (updated.count !== 1) throw concurrentConflict();
    const refreshed = await fieldRepository.findActiveField(
        tx,
        envelopeId,
        current.documentId,
        current.id
    );
    if (!refreshed) throw concurrentConflict();
    return refreshed;
};

export const assertRadioGroups = (fields: readonly Pick<FieldRecord, "type" | "recipientId" | "radioGroupId" | "configuration" | "required" | "valueSource">[]): void => {
    const groups = new Map<string, {
        values: Set<string>;
        required: boolean;
        valueSource: string;
        prefilledValue: unknown;
    }>();
    for (const field of fields) {
        if (field.type !== "RADIO") continue;
        if (!field.radioGroupId || !isRecord(field.configuration)) {
            throw invalidRadioGroup();
        }
        const optionValue = field.configuration.optionValue;
        if (typeof optionValue !== "string") throw invalidRadioGroup();
        const key = `${field.recipientId}:${field.radioGroupId}`;
        const group = groups.get(key) ?? {
            values: new Set<string>(),
            required: field.required,
            valueSource: field.valueSource,
            prefilledValue: isRecord(field.configuration)
                ? field.configuration.prefilledValue
                : undefined,
        };
        if (
            group.required !== field.required ||
            group.valueSource !== field.valueSource ||
            group.values.has(optionValue) ||
            (
                group.valueSource === "PREFILLED" &&
                group.prefilledValue !== field.configuration.prefilledValue
            )
        ) {
            throw invalidRadioGroup();
        }
        group.values.add(optionValue);
        groups.set(key, group);
    }
    for (const group of groups.values()) {
        if (
            group.values.size < 2 ||
            (group.valueSource === "PREFILLED" &&
                (typeof group.prefilledValue !== "string" ||
                    !group.values.has(group.prefilledValue)))
        ) {
            throw invalidRadioGroup();
        }
    }
};

const invalidRadioGroup = (): AppError =>
    new AppError(
        "Each radio group must contain at least two unique options for one recipient",
        400,
        "BAD_USER_INPUT"
    );

const bumpConfiguration = async (
    tx: PrismaTypes.TransactionClient,
    ownerId: string,
    envelopeId: string
): Promise<void> => {
    const changed = await fieldRepository.incrementConfigurationVersion(
        tx,
        ownerId,
        envelopeId
    );
    if (changed.count !== 1) throw notFound();
};

const mutationResult = async (
    tx: PrismaTypes.TransactionClient,
    envelopeId: string,
    fields: readonly FieldRecord[]
): Promise<FieldMutationResult> => {
    const envelope = await fieldRepository.getStructuralVersion(tx, envelopeId);
    if (!envelope) throw notFound();
    return {
        fields: fields.map(toFieldView),
        structuralVersion: envelope.structuralVersion,
    };
};

const createAudit = (
    tx: PrismaTypes.TransactionClient,
    input: {
        ownerId: string;
        envelopeId: string;
        fieldId: string;
        eventType: string;
        metadata: PrismaTypes.InputJsonObject;
        audit: FieldAuditContext;
    }
) => fieldRepository.createAuditEvent(tx, {
    envelopeId: input.envelopeId,
    actorType: "USER",
    actorUserId: input.ownerId,
    eventType: input.eventType,
    entityType: "DocumentField",
    entityId: input.fieldId,
    metadata: input.metadata,
    ...(input.audit.ipAddress && { ipAddress: input.audit.ipAddress.slice(0, 45) }),
    ...(input.audit.userAgent && { userAgent: input.audit.userAgent.slice(0, 1024) }),
    ...(input.audit.requestId && { requestId: input.audit.requestId.slice(0, 128) }),
});

const parseMutationResult = (value: unknown): FieldMutationResult => {
    const parsed = mutationResultSchema.safeParse(value);
    if (!parsed.success) {
        throw new AppError(
            "Stored idempotency result is invalid",
            500,
            "INTERNAL_SERVER_ERROR"
        );
    }
    return {
        fields: parsed.data.fields,
        structuralVersion: parsed.data.structuralVersion,
    };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

const notFound = (): AppError =>
    new AppError("Envelope, document, or field not found", 404, "NOT_FOUND");

const concurrentConflict = (): AppError =>
    new AppError(
        "Envelope structure changed; reload before saving these fields",
        409,
        "CONFLICT"
    );
