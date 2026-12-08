import { randomUUID } from "node:crypto";
import { z } from "zod";

import { AppError } from "../../common/errors/app.error.js";
import { executeIdempotentOperation } from "../../common/idempotency/idempotency.service.js";
import { prisma } from "../../infrastructure/database/prisma.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { env } from "../../config/env.js";
import { templateRepository } from "./template.repository.js";
import { addFieldSchema } from "../fields/field.validation.js";
import {
    createEnvelopeFromTemplateSchema,
    createTemplateSchema,
    duplicateTemplateSchema,
    listTemplatesSchema,
    saveEnvelopeAsTemplateSchema,
    templateIdSchema,
    updateTemplateSchema,
} from "./template.validation.js";
import type { TemplateValidationResult, TemplateView } from "./template.types.js";

const CREATE_TEMPLATE = "CREATE_TEMPLATE";
const DUPLICATE_TEMPLATE = "DUPLICATE_TEMPLATE";
const CREATE_ENVELOPE_FROM_TEMPLATE = "CREATE_ENVELOPE_FROM_TEMPLATE";
const SAVE_ENVELOPE_AS_TEMPLATE = "SAVE_ENVELOPE_AS_TEMPLATE";

const templateViewSchema = z.strictObject({
    id: z.uuid(),
    name: z.string(),
    description: z.string().nullable(),
    subject: z.string(),
    message: z.string().nullable(),
    signingMode: z.enum(["SEQUENTIAL", "PARALLEL"]),
    status: z.enum(["DRAFT", "ACTIVE", "ARCHIVED"]),
    configurationVersion: z.number().int().positive(),
    structuralVersion: z.number().int().positive(),
    createdAt: z.string(),
    updatedAt: z.string(),
});

const lockTemplate = async (
    tx: Prisma.TransactionClient,
    ownerId: string,
    templateId: string
): Promise<boolean> => {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "templates"
        WHERE "id" = ${templateId}::UUID
          AND "creator_id" = ${ownerId}::UUID
          AND "deleted_at" IS NULL
        FOR UPDATE
    `;
    return rows.length === 1;
};

const toTemplateView = (template: {
    id: string;
    name: string;
    description: string | null;
    subject: string;
    message: string | null;
    signingMode: "SEQUENTIAL" | "PARALLEL";
    status: "DRAFT" | "ACTIVE" | "ARCHIVED";
    configurationVersion: number;
    structuralVersion: number;
    createdAt: Date;
    updatedAt: Date;
}): TemplateView => ({
    id: template.id,
    name: template.name,
    description: template.description,
    subject: template.subject,
    message: template.message,
    signingMode: template.signingMode,
    status: template.status,
    configurationVersion: template.configurationVersion,
    structuralVersion: template.structuralVersion,
    createdAt: template.createdAt.toISOString(),
    updatedAt: template.updatedAt.toISOString(),
});

export const templateService = {
    async addRecipient(ownerId: string, templateIdValue: unknown, input: unknown) {
        const templateId = templateIdSchema.parse(templateIdValue);
        const request = z.strictObject({
            roleName: z.string().trim().min(1).max(100),
            role: z.enum(["SIGNER", "APPROVER", "CC"]),
            defaultName: z.string().trim().min(1).max(200).nullable().optional(),
            defaultEmail: z.string().trim().email().max(254).nullable().optional(),
            signingOrder: z.number().int().nonnegative(),
        }).parse(input);
        return prisma.$transaction(async (tx) => {
            if (!await lockTemplate(tx, ownerId, templateId)) throw templateNotFound();
            const template = await templateRepository.findOwnedInTransaction(tx, ownerId, templateId);
            if (!template) throw templateNotFound();
            const count = await tx.templateRecipient.count({ where: { templateId, deletedAt: null } });
            if (count >= env.MAX_RECIPIENTS_PER_ENVELOPE) throw new AppError("Template recipient limit reached", 409, "CONFLICT");
            return tx.templateRecipient.create({
                data: {
                    templateId,
                    roleName: request.roleName,
                    role: request.role,
                    defaultName: request.defaultName ?? null,
                    defaultEmail: request.defaultEmail?.toLowerCase() ?? null,
                    signingOrder: request.signingOrder,
                },
            });
        });
    },

    async listRecipients(ownerId: string, templateIdValue: unknown) {
        const templateId = templateIdSchema.parse(templateIdValue);
        const template = await templateRepository.findOwned(ownerId, templateId);
        if (!template) throw templateNotFound();
        return prisma.templateRecipient.findMany({
            where: { templateId, deletedAt: null },
            orderBy: [{ signingOrder: "asc" }, { id: "asc" }],
        });
    },

    async listFields(ownerId: string, templateIdValue: unknown) {
        const templateId = templateIdSchema.parse(templateIdValue);
        const template = await templateRepository.findOwned(ownerId, templateId);
        if (!template) throw templateNotFound();
        const document = await prisma.templateDocument.findFirst({
            where: { templateId, deletedAt: null },
            select: { id: true },
        });
        if (!document) return [];
        return prisma.templateField.findMany({
            where: { templateId, templateDocumentId: document.id, deletedAt: null },
            orderBy: [{ pageNumber: "asc" }, { id: "asc" }],
        });
    },

    async addField(ownerId: string, templateIdValue: unknown, input: unknown) {
        const templateId = templateIdSchema.parse(templateIdValue);
        const request = addFieldSchema.parse(input);
        return prisma.$transaction(async (tx) => {
            if (!await lockTemplate(tx, ownerId, templateId)) throw templateNotFound();
            const template = await templateRepository.findOwnedInTransaction(tx, ownerId, templateId);
            if (!template) throw templateNotFound();
            const document = await tx.templateDocument.findFirst({
                where: { templateId, deletedAt: null },
                select: { id: true, pageCount: true },
            });
            if (!document) throw new AppError("Template has no active document", 409, "CONFLICT");
            if (request.pageNumber > document.pageCount) {
                throw new AppError("Field page exceeds template page count", 400, "BAD_USER_INPUT");
            }
            const recipient = await tx.templateRecipient.findFirst({
                where: { id: request.recipientId, templateId, deletedAt: null },
                select: { id: true, role: true },
            });
            if (!recipient || recipient.role === "CC") {
                throw new AppError("Field recipient must be an active signer or approver role", 400, "BAD_USER_INPUT");
            }
            const count = await tx.templateField.count({
                where: { templateId, templateDocumentId: document.id, deletedAt: null },
            });
            if (count >= env.MAX_FIELDS_PER_ENVELOPE) throw new AppError("Template field limit reached", 409, "CONFLICT");
            const field = await tx.templateField.create({
                data: {
                    templateId,
                    templateDocumentId: document.id,
                    templateRecipientId: recipient.id,
                    type: request.type,
                    label: request.label ?? null,
                    placeholder: request.placeholder ?? null,
                    pageNumber: request.pageNumber,
                    x: request.x,
                    y: request.y,
                    width: request.width,
                    height: request.height,
                    required: request.required,
                    readOnly: request.readOnly,
                    valueSource: request.valueSource,
                    configuration: request.configuration as Prisma.InputJsonValue | undefined,
                    radioGroupId: request.radioGroupId ?? null,
                },
            });
            await tx.template.update({
                where: { id: templateId },
                data: { configurationVersion: { increment: 1 } },
            });
            return field;
        });
    },

    async listTemplates(ownerId: string, input: unknown) {
        const filters = listTemplatesSchema.parse(input);
        const cursor = decodeTemplateCursor(filters.after);
        const records = await templateRepository.listOwned(
            ownerId,
            filters,
            filters.first,
            cursor
        );
        const hasNextPage = records.length > filters.first;
        const items = records.slice(0, filters.first).map(toTemplateView);
        const last = items.at(-1);
        return {
            items,
            pageInfo: {
                hasNextPage,
                endCursor: hasNextPage && last
                    ? encodeTemplateCursor(records[filters.first - 1])
                    : null,
            },
        };
    },

    async getTemplate(ownerId: string, templateIdValue: unknown): Promise<TemplateView> {
        const templateId = templateIdSchema.parse(templateIdValue);
        const template = await templateRepository.findOwned(ownerId, templateId);
        if (!template) throw templateNotFound();
        return toTemplateView(template);
    },

    async createTemplate(
        ownerId: string,
        input: unknown,
        idempotencyKey: unknown,
        audit: AuditContext = {}
    ): Promise<TemplateView> {
        const request = createTemplateSchema.parse(input);
        return executeIdempotentOperation({
            userId: ownerId,
            operation: CREATE_TEMPLATE,
            key: idempotencyKey,
            request,
            parseResponse: parseTemplateView,
            execute: async (tx) => {
                const template = await templateRepository.create(tx, {
                    creatorId: ownerId,
                    name: request.name,
                    description: request.description ?? null,
                    subject: request.subject,
                    message: request.message ?? null,
                    signingMode: request.signingMode,
                    status: "DRAFT",
                });
                await templateRepository.createAudit(tx, {
                    envelopeId: null,
                    templateId: template.id,
                    actorType: "USER",
                    actorUserId: ownerId,
                    eventType: "TEMPLATE_CREATED",
                    entityType: "Template",
                    entityId: template.id,
                    metadata: { signingMode: request.signingMode },
                    ...auditData(audit),
                });
                return {
                    resourceId: template.id,
                    responseStatus: 201,
                    responseBody: toTemplateView(template),
                };
            },
        });
    },

    async updateTemplate(
        ownerId: string,
        templateIdValue: unknown,
        input: unknown,
        audit: AuditContext = {}
    ): Promise<TemplateView> {
        const templateId = templateIdSchema.parse(templateIdValue);
        const request = updateTemplateSchema.parse(input);
        return prisma.$transaction(async (tx) => {
            if (!await lockTemplate(tx, ownerId, templateId)) throw templateNotFound();
            const current = await templateRepository.findOwnedInTransaction(tx, ownerId, templateId);
            if (!current) throw templateNotFound();
            if (
                request.expectedConfigurationVersion !== undefined &&
                request.expectedConfigurationVersion !== current.configurationVersion
            ) {
                throw staleTemplateConflict();
            }
            const structuralChange =
                request.signingMode !== undefined && request.signingMode !== current.signingMode;
            const data: Prisma.TemplateUncheckedUpdateManyInput = {
                ...(request.name !== undefined && { name: request.name }),
                ...(request.description !== undefined && { description: request.description }),
                ...(request.subject !== undefined && { subject: request.subject }),
                ...(request.message !== undefined && { message: request.message }),
                ...(request.signingMode !== undefined && { signingMode: request.signingMode }),
                ...(request.status !== undefined && { status: request.status }),
                configurationVersion: { increment: 1 },
                ...(structuralChange && { structuralVersion: { increment: 1 } }),
            };
            const updated = await templateRepository.update(tx, templateId, ownerId, data);
            if (updated.count !== 1) throw staleTemplateConflict();
            const result = await templateRepository.findOwnedInTransaction(tx, ownerId, templateId);
            if (!result) throw templateNotFound();
            await templateRepository.createAudit(tx, {
                templateId,
                actorType: "USER",
                actorUserId: ownerId,
                eventType: "TEMPLATE_UPDATED",
                entityType: "Template",
                entityId: templateId,
                metadata: {
                    changedFields: Object.keys(request).filter((key) => key !== "expectedConfigurationVersion"),
                },
                ...auditData(audit),
            });
            return toTemplateView(result);
        });
    },

    async deleteTemplate(ownerId: string, templateIdValue: unknown, audit: AuditContext = {}) {
        const templateId = templateIdSchema.parse(templateIdValue);
        await prisma.$transaction(async (tx) => {
            if (!await lockTemplate(tx, ownerId, templateId)) throw templateNotFound();
            const deleted = await templateRepository.softDelete(tx, templateId, ownerId, new Date());
            if (deleted.count !== 1) throw templateNotFound();
            await templateRepository.createAudit(tx, {
                templateId,
                actorType: "USER",
                actorUserId: ownerId,
                eventType: "TEMPLATE_DELETED",
                entityType: "Template",
                entityId: templateId,
                metadata: {},
                ...auditData(audit),
            });
        });
    },

    async validateTemplate(ownerId: string, templateIdValue: unknown): Promise<TemplateValidationResult> {
        const templateId = templateIdSchema.parse(templateIdValue);
        return prisma.$transaction(async (tx) => {
            const template = await templateRepository.findOwnedInTransaction(tx, ownerId, templateId);
            if (!template) throw templateNotFound();
            const document = await templateRepository.findDocument(tx, templateId);
            const recipients = await templateRepository.findRecipients(tx, templateId);
            const fields = document
                ? await templateRepository.findFields(tx, templateId, document.id)
                : [];
            const errors: TemplateValidationResult["errors"] = [];
            const warnings: TemplateValidationResult["warnings"] = [];
            if (!document) {
                errors.push({ code: "DOCUMENT_MISSING", message: "An active verified template PDF is required" });
            } else {
                const asset = document.sourceAsset;
                if (
                    asset.status !== "READY" ||
                    asset.purpose !== "SOURCE_PDF" ||
                    !asset.checksum ||
                    !asset.verifiedAt ||
                    asset.pdfPageCount !== document.pageCount
                ) {
                    errors.push({ code: "SOURCE_PDF_UNVERIFIED", message: "The template source PDF is not verified" });
                }
            }
            if (recipients.length > env.MAX_RECIPIENTS_PER_ENVELOPE) {
                errors.push({ code: "RECIPIENT_LIMIT_EXCEEDED", message: "Recipient role count exceeds the configured limit" });
            }
            const required = recipients.filter(({ role }) => role !== "CC");
            if (!recipients.some(({ role }) => role === "SIGNER")) {
                errors.push({ code: "SIGNER_MISSING", message: "At least one reusable signer role is required" });
            }
            if (template.signingMode === "SEQUENTIAL") {
                const ordered = required.map(({ signingOrder }) => signingOrder).sort((a, b) => a - b);
                if (
                    required.some(({ signingOrder }) => signingOrder <= 0) ||
                    ordered.some((order, index) => order !== index + 1)
                ) {
                    errors.push({ code: "INVALID_SIGNING_ORDER", message: "Sequential role orders must be unique and complete" });
                }
            }
            const recipientIds = new Set(recipients.map(({ id }) => id));
            for (const field of fields) {
                if (!recipientIds.has(field.templateRecipientId)) {
                    errors.push({ code: "FIELD_RECIPIENT_MISSING", fieldId: field.id, message: "Field references a removed recipient role" });
                }
                const recipient = recipients.find(({ id }) => id === field.templateRecipientId);
                if (recipient?.role === "CC") {
                    errors.push({ code: "CC_FIELD_NOT_ALLOWED", fieldId: field.id, recipientId: recipient.id, message: "CC roles cannot own fields" });
                }
                if (
                    document &&
                    (
                        field.pageNumber < 1 ||
                        field.pageNumber > document.pageCount ||
                        field.x < 0 ||
                        field.y < 0 ||
                        field.width <= 0 ||
                        field.height <= 0 ||
                        field.x + field.width > 1 ||
                        field.y + field.height > 1
                    )
                ) {
                    errors.push({ code: "INVALID_FIELD_GEOMETRY", fieldId: field.id, recipientId: field.templateRecipientId, message: "Field geometry or page is invalid" });
                }
            }
            for (const signer of recipients.filter(({ role }) => role === "SIGNER")) {
                if (!fields.some((field) => field.templateRecipientId === signer.id && field.type === "SIGNATURE" && field.required)) {
                    errors.push({ code: "SIGNER_SIGNATURE_FIELD_MISSING", recipientId: signer.id, message: "Reusable signer role requires a required signature field" });
                }
            }
            return {
                valid: errors.length === 0,
                configurationVersion: template.configurationVersion,
                structuralVersion: template.structuralVersion,
                errors,
                warnings,
            };
        });
    },

    async duplicateTemplate(
        ownerId: string,
        templateIdValue: unknown,
        input: unknown,
        idempotencyKey: unknown,
        audit: AuditContext = {}
    ) {
        const templateId = templateIdSchema.parse(templateIdValue);
        const request = duplicateTemplateSchema.parse(input ?? {});
        return executeIdempotentOperation({
            userId: ownerId,
            operation: DUPLICATE_TEMPLATE,
            key: idempotencyKey,
            request: { templateId, name: request.name ?? null },
            parseResponse: parseTemplateView,
            execute: async (tx) => {
                if (!await lockTemplate(tx, ownerId, templateId)) throw templateNotFound();
                const source = await templateRepository.findOwnedInTransaction(tx, ownerId, templateId);
                if (!source) throw templateNotFound();
                const document = await templateRepository.findDocument(tx, templateId);
                const recipients = await templateRepository.findRecipients(tx, templateId);
                const fields = document
                    ? await templateRepository.findFields(tx, templateId, document.id)
                    : [];
                const duplicate = await templateRepository.create(tx, {
                    creatorId: ownerId,
                    name: request.name ?? `${source.name} Copy`,
                    description: source.description,
                    subject: source.subject,
                    message: source.message,
                    signingMode: source.signingMode,
                    status: "DRAFT",
                });
                if (document) {
                    await tx.templateDocument.create({
                        data: {
                            templateId: duplicate.id,
                            sourceAssetId: document.sourceAssetId,
                            originalAssetId: document.originalAssetId,
                            name: document.name,
                            pageCount: document.pageCount,
                            sortOrder: 0,
                        },
                    });
                }
                const duplicatedDocument = document
                    ? await tx.templateDocument.findUnique({ where: { templateId: duplicate.id } })
                    : null;
                const recipientMap = new Map<string, string>();
                for (const recipient of recipients) {
                    const id = randomUUID();
                    recipientMap.set(recipient.id, id);
                    await tx.templateRecipient.create({
                        data: {
                            id,
                            templateId: duplicate.id,
                            roleName: recipient.roleName,
                            role: recipient.role,
                            defaultName: recipient.defaultName,
                            defaultEmail: recipient.defaultEmail,
                            signingOrder: recipient.signingOrder,
                        },
                    });
                }
                if (duplicatedDocument) {
                    for (const field of fields) {
                        const recipientId = recipientMap.get(field.templateRecipientId);
                        if (!recipientId) continue;
                        await tx.templateField.create({
                            data: {
                                templateId: duplicate.id,
                                templateDocumentId: duplicatedDocument.id,
                                templateRecipientId: recipientId,
                                type: field.type,
                                label: field.label,
                                placeholder: field.placeholder,
                                pageNumber: field.pageNumber,
                                x: field.x,
                                y: field.y,
                                width: field.width,
                                height: field.height,
                                required: field.required,
                                readOnly: field.readOnly,
                                valueSource: field.valueSource,
                                configuration: stripSensitiveTemplateConfig(field.configuration, field.valueSource),
                                radioGroupId: field.radioGroupId,
                            },
                        });
                    }
                }
                await templateRepository.createAudit(tx, {
                    templateId: duplicate.id,
                    actorType: "USER",
                    actorUserId: ownerId,
                    eventType: "TEMPLATE_DUPLICATED",
                    entityType: "Template",
                    entityId: duplicate.id,
                    metadata: { sourceTemplateId: templateId },
                    ...auditData(audit),
                });
                return {
                    resourceId: duplicate.id,
                    responseStatus: 201,
                    responseBody: toTemplateView(duplicate),
                };
            },
        });
    },

    async createEnvelopeFromTemplate(
        ownerId: string,
        input: unknown,
        idempotencyKey: unknown,
        audit: AuditContext = {}
    ) {
        const request = createEnvelopeFromTemplateSchema.parse(input);
        return executeIdempotentOperation({
            userId: ownerId,
            operation: CREATE_ENVELOPE_FROM_TEMPLATE,
            key: idempotencyKey,
            request,
            parseResponse: (value) => z.object({
                envelopeId: z.uuid(),
                configurationVersion: z.number().int().positive(),
            }).parse(value),
            execute: async (tx) => {
                if (!await lockTemplate(tx, ownerId, request.templateId)) throw templateNotFound();
                const template = await templateRepository.findOwnedInTransaction(tx, ownerId, request.templateId);
                if (!template) throw templateNotFound();
                if (template.status !== "ACTIVE") {
                    throw new AppError("Only ACTIVE templates can create envelopes", 409, "CONFLICT");
                }
                if (template.configurationVersion !== request.expectedConfigurationVersion) {
                    throw staleTemplateConflict();
                }
                const document = await templateRepository.findDocument(tx, template.id);
                const recipientRoles = await templateRepository.findRecipients(tx, template.id);
                const fields = document
                    ? await templateRepository.findFields(tx, template.id, document.id)
                    : [];
                const validation = await templateService.validateTemplate(ownerId, template.id);
                if (!validation.valid) {
                    throw new AppError("Template is not ready", 422, "BAD_USER_INPUT", validation.errors);
                }
                if (!document) throw templateNotFound();
                const assignments = new Map(
                    request.recipientAssignments.map((assignment) => [
                        assignment.templateRecipientId,
                        assignment,
                    ])
                );
                for (const role of recipientRoles.filter(({ role }) => role !== "CC")) {
                    if (!assignments.has(role.id)) {
                        throw new AppError(
                            "Every required template recipient role must be assigned",
                            400,
                            "BAD_USER_INPUT"
                        );
                    }
                }
                const envelope = await tx.envelope.create({
                    data: {
                        creatorId: ownerId,
                        templateId: template.id,
                        title: request.title,
                        subject: request.subject ?? template.subject,
                        message: request.message ?? template.message,
                        status: "DRAFT",
                        signingMode: template.signingMode,
                    },
                    select: { id: true, configurationVersion: true },
                });
                const envelopeDocument = await tx.document.create({
                    data: {
                        envelopeId: envelope.id,
                        sourceAssetId: document.sourceAssetId,
                        originalAssetId: document.originalAssetId,
                        name: document.name,
                        pageCount: document.pageCount,
                        sortOrder: 0,
                    },
                    select: { id: true },
                });
                const recipientMap = new Map<string, string>();
                for (const role of recipientRoles) {
                    const assignment = assignments.get(role.id);
                    if (role.role === "CC" && !assignment) {
                        continue;
                    }
                    const recipientId = randomUUID();
                    recipientMap.set(role.id, recipientId);
                    await tx.recipient.create({
                        data: {
                            id: recipientId,
                            envelopeId: envelope.id,
                            name: assignment?.name ?? role.defaultName ?? role.roleName,
                            email: assignment?.email ?? role.defaultEmail ?? `${role.id}@unassigned.local`,
                            role: role.role,
                            signingOrder: role.signingOrder,
                            status: "PENDING",
                        },
                    });
                }
                for (const field of fields) {
                    const recipientId = recipientMap.get(field.templateRecipientId);
                    if (!recipientId) continue;
                    await tx.documentField.create({
                        data: {
                            envelopeId: envelope.id,
                            documentId: envelopeDocument.id,
                            recipientId,
                            type: field.type,
                            label: field.label,
                            placeholder: field.placeholder,
                            pageNumber: field.pageNumber,
                            x: field.x,
                            y: field.y,
                            width: field.width,
                            height: field.height,
                            required: field.required,
                            readOnly: field.readOnly,
                            valueSource: field.valueSource,
                            configuration: stripSensitiveTemplateConfig(field.configuration, field.valueSource),
                            radioGroupId: field.radioGroupId,
                        },
                    });
                }
                await templateRepository.createAudit(tx, {
                    envelopeId: envelope.id,
                    templateId: template.id,
                    actorType: "USER",
                    actorUserId: ownerId,
                    eventType: "ENVELOPE_CREATED_FROM_TEMPLATE",
                    entityType: "Envelope",
                    entityId: envelope.id,
                    metadata: { templateId: template.id },
                    ...auditData(audit),
                });
                return {
                    resourceId: envelope.id,
                    responseStatus: 201,
                    responseBody: {
                        envelopeId: envelope.id,
                        configurationVersion: envelope.configurationVersion,
                    },
                };
            },
        });
    },

    async saveEnvelopeAsTemplate(
        ownerId: string,
        input: unknown,
        idempotencyKey: unknown,
        audit: AuditContext = {}
    ) {
        const request = saveEnvelopeAsTemplateSchema.parse(input);
        return executeIdempotentOperation({
            userId: ownerId,
            operation: SAVE_ENVELOPE_AS_TEMPLATE,
            key: idempotencyKey,
            request,
            parseResponse: parseTemplateView,
            execute: async (tx) => {
                const envelope = await tx.envelope.findFirst({
                    where: { id: request.envelopeId, creatorId: ownerId, deletedAt: null },
                    select: {
                        id: true,
                        title: true,
                        subject: true,
                        message: true,
                        signingMode: true,
                        document: { select: { id: true, sourceAssetId: true, originalAssetId: true, name: true, pageCount: true, deletedAt: true } },
                        recipients: { where: { deletedAt: null }, select: { id: true, name: true, email: true, role: true, signingOrder: true } },
                    },
                });
                if (!envelope) throw new AppError("Envelope not found", 404, "NOT_FOUND");
                if (!envelope.document || envelope.document.deletedAt) {
                    throw new AppError("Envelope has no active document", 409, "CONFLICT");
                }
                const template = await templateRepository.create(tx, {
                    creatorId: ownerId,
                    name: request.name,
                    description: request.description ?? null,
                    subject: envelope.subject,
                    message: envelope.message,
                    signingMode: envelope.signingMode,
                    status: "DRAFT",
                });
                await tx.templateDocument.create({
                    data: {
                        templateId: template.id,
                        sourceAssetId: envelope.document.sourceAssetId,
                        originalAssetId: envelope.document.originalAssetId,
                        name: envelope.document.name,
                        pageCount: envelope.document.pageCount,
                        sortOrder: 0,
                    },
                });
                const templateDocument = await tx.templateDocument.findUnique({ where: { templateId: template.id } });
                if (!templateDocument) throw templateNotFound();
                const recipientMap = new Map<string, string>();
                for (const recipient of envelope.recipients) {
                    const roleId = randomUUID();
                    recipientMap.set(recipient.id, roleId);
                    await tx.templateRecipient.create({
                        data: {
                            id: roleId,
                            templateId: template.id,
                            roleName: recipient.role === "SIGNER" ? "Signer" : recipient.role === "APPROVER" ? "Approver" : "CC",
                            role: recipient.role,
                            defaultName: null,
                            defaultEmail: null,
                            signingOrder: recipient.signingOrder,
                        },
                    });
                }
                const fields = await tx.documentField.findMany({
                    where: { envelopeId: envelope.id, documentId: envelope.document.id, deletedAt: null },
                });
                for (const field of fields) {
                    const roleId = recipientMap.get(field.recipientId);
                    if (!roleId) continue;
                    await tx.templateField.create({
                        data: {
                            templateId: template.id,
                            templateDocumentId: templateDocument.id,
                            templateRecipientId: roleId,
                            type: field.type,
                            label: field.label,
                            placeholder: field.placeholder,
                            pageNumber: field.pageNumber,
                            x: field.x,
                            y: field.y,
                            width: field.width,
                            height: field.height,
                            required: field.required,
                            readOnly: field.readOnly,
                            valueSource: field.valueSource,
                            configuration: field.configuration as Prisma.InputJsonValue | undefined,
                        },
                    });
                }
                await templateRepository.createAudit(tx, {
                    envelopeId: envelope.id,
                    templateId: template.id,
                    actorType: "USER",
                    actorUserId: ownerId,
                    eventType: "ENVELOPE_SAVED_AS_TEMPLATE",
                    entityType: "Template",
                    entityId: template.id,
                    metadata: { sourceEnvelopeId: envelope.id },
                    ...auditData(audit),
                });
                return {
                    resourceId: template.id,
                    responseStatus: 201,
                    responseBody: toTemplateView(template),
                };
            },
        });
    },
};

interface AuditContext {
    ipAddress?: string;
    userAgent?: string;
    requestId?: string;
}

const auditData = (audit: AuditContext) => ({
    ...(audit.ipAddress && { ipAddress: audit.ipAddress.slice(0, 45) }),
    ...(audit.userAgent && { userAgent: audit.userAgent.slice(0, 1024) }),
    ...(audit.requestId && { requestId: audit.requestId.slice(0, 128) }),
});

const parseTemplateView = (value: unknown): TemplateView => {
    const parsed = templateViewSchema.safeParse(value);
    if (!parsed.success) throw new AppError("Stored idempotency result is invalid", 500, "INTERNAL_SERVER_ERROR");
    return parsed.data;
};

const templateNotFound = () => new AppError("Template not found", 404, "NOT_FOUND");
const staleTemplateConflict = () => new AppError("Template configuration changed; reload before retrying", 409, "CONFLICT");

const stripSensitiveTemplateConfig = (
    configuration: unknown,
    valueSource: string
): Prisma.InputJsonValue | undefined => {
    if (!configuration || typeof configuration !== "object" || Array.isArray(configuration)) {
        return undefined;
    }
    const result = { ...(configuration as Record<string, unknown>) };
    if (valueSource === "PREFILLED") {
        delete result.prefilledValue;
    }
    return result as Prisma.InputJsonValue;
};

const encodeTemplateCursor = (record: { createdAt: Date; id: string }): string =>
    Buffer.from(JSON.stringify({
        version: 1,
        createdAt: record.createdAt.toISOString(),
        id: record.id,
    })).toString("base64url");

const decodeTemplateCursor = (value?: string): { createdAt: Date; id: string } | undefined => {
    if (!value) return undefined;
    try {
        const parsed = z.strictObject({
            version: z.literal(1),
            createdAt: z.iso.datetime(),
            id: z.uuid(),
        }).parse(JSON.parse(Buffer.from(value, "base64url").toString("utf8")));
        return { createdAt: new Date(parsed.createdAt), id: parsed.id };
    } catch {
        throw new AppError("Invalid or incompatible template cursor", 400, "BAD_USER_INPUT");
    }
};
