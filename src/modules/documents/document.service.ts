import { z } from "zod";

import { assertDraftEnvelope } from "../../common/envelopes/envelope-editability.js";
import { AppError } from "../../common/errors/app.error.js";
import {
    incrementEnvelopeStructuralVersion,
    lockOwnedEnvelope,
} from "../../common/envelopes/envelope-lock.js";
import { executeIdempotentOperation } from "../../common/idempotency/idempotency.service.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { ensureVerifiedPdfPageCount } from "../files/file.service.js";
import { prisma } from "../../infrastructure/database/prisma.js";
import { toDocumentView } from "./document.mapper.js";
import { documentRepository } from "./document.repository.js";
import {
    addDocumentSchema,
    envelopeIdSchema,
    removeDocumentSchema,
    replaceDocumentSchema,
    updateDocumentSchema,
} from "./document.validation.js";
import type {
    DocumentAuditContext,
    DocumentMutationResult,
    DocumentView,
} from "./document.types.js";

const ADD_DOCUMENT_OPERATION = "ADD_DOCUMENT";

const documentViewSchema = z.strictObject({
    id: z.uuid(),
    envelopeId: z.uuid(),
    sourceAssetId: z.uuid(),
    name: z.string(),
    pageCount: z.number().int().positive(),
    sourceAsset: z.strictObject({
        id: z.uuid(),
        originalFilename: z.string(),
        mimeType: z.string(),
        sizeBytes: z.string(),
        checksum: z.string().regex(/^[0-9a-f]{64}$/),
        verifiedAt: z.string(),
    }),
    createdAt: z.string(),
    updatedAt: z.string(),
});

const documentMutationSchema = z.strictObject({
    document: documentViewSchema.nullable(),
    configurationVersion: z.number().int().positive(),
});

export const documentService = {
    async addDocument(
        ownerId: string,
        envelopeIdValue: unknown,
        input: unknown,
        idempotencyKey: unknown,
        audit: DocumentAuditContext = {}
    ): Promise<DocumentMutationResult> {
        const envelopeId = envelopeIdSchema.parse(envelopeIdValue);
        const request = addDocumentSchema.parse(input);
        const envelope = await documentRepository.findOwnedEnvelopeOutsideTransaction(
            ownerId,
            envelopeId
        );
        if (!envelope) throw notFound();
        const asset = await documentRepository.findOwnedAssetOutsideTransaction(
            ownerId,
            request.assetId
        );
        if (!asset) throw notFound();
        const pageCount = await ensureVerifiedPdfPageCount(asset);

        try {
            return await executeIdempotentOperation({
                userId: ownerId,
                operation: ADD_DOCUMENT_OPERATION,
                key: idempotencyKey,
                request: {
                    envelopeId,
                    assetId: request.assetId,
                    name: request.name,
                },
                parseResponse: parseDocumentMutation,
                execute: async (tx) => {
                    if (!await lockOwnedEnvelope(tx, ownerId, envelopeId)) throw notFound();
                    const envelope = await documentRepository.findOwnedEnvelope(
                        tx,
                        ownerId,
                        envelopeId
                    );
                    if (!envelope) throw notFound();
                    assertDraftEnvelope(envelope.status);

                    const currentAsset = await documentRepository.findOwnedAsset(
                        tx,
                        ownerId,
                        request.assetId
                    );
                    if (!currentAsset) throw notFound();
                    assertAttachableAsset(currentAsset, pageCount);

                    const existing = await documentRepository.findEnvelopeDocument(
                        tx,
                        envelopeId
                    );
                    if (existing && existing.deletedAt === null) {
                        throw documentConflict();
                    }

                    const version = await bumpConfigurationVersion(
                        tx,
                        ownerId,
                        envelopeId,
                        envelope.configurationVersion
                    );

                    let documentId: string;
                    if (existing) {
                        await documentRepository.clearActiveFields(
                            tx,
                            existing.id,
                            new Date()
                        );
                        const reactivated = await documentRepository.update(
                            tx,
                            {
                                id: existing.id,
                                envelopeId,
                                deletedAt: { not: null },
                            },
                            {
                                sourceAssetId: currentAsset.id,
                                originalAssetId: null,
                                name: request.name,
                                pageCount,
                                deletedAt: null,
                            }
                        );
                        if (reactivated.count !== 1) throw documentConflict();
                        documentId = existing.id;
                    } else {
                        const created = await documentRepository.create(tx, {
                            envelopeId,
                            sourceAssetId: currentAsset.id,
                            originalAssetId: null,
                            name: request.name,
                            pageCount,
                            sortOrder: 0,
                        });
                        documentId = created.id;
                    }

                    const document = await documentRepository.findActiveEnvelopeDocument(
                        tx,
                        envelopeId
                    );
                    if (!document) throw notFound();
                    await incrementEnvelopeStructuralVersion(tx, envelopeId);
                    await createAudit(tx, {
                        ownerId,
                        envelopeId,
                        documentId,
                        eventType: "DOCUMENT_ADDED",
                        metadata: {
                            sourceAssetId: currentAsset.id,
                            pageCount,
                        },
                        audit,
                    });
                    return {
                        resourceId: documentId,
                        responseStatus: 201,
                        responseBody: {
                            document: toDocumentView(document),
                            configurationVersion: version,
                        },
                    };
                },
            });
        } catch (error) {
            if (isUniqueViolation(error)) throw documentConflict();
            throw error;
        }
    },

    async getDocument(
        ownerId: string,
        envelopeIdValue: unknown
    ): Promise<DocumentView | null> {
        const envelopeId = envelopeIdSchema.parse(envelopeIdValue);
        const envelope = await documentRepository.findOwnedEnvelopeDocument(
            ownerId,
            envelopeId
        );
        if (!envelope) throw notFound();
        if (!envelope.document || envelope.document.deletedAt !== null) return null;
        return toDocumentView(envelope.document);
    },

    async updateDocument(
        ownerId: string,
        envelopeIdValue: unknown,
        input: unknown,
        audit: DocumentAuditContext = {}
    ): Promise<DocumentMutationResult> {
        const envelopeId = envelopeIdSchema.parse(envelopeIdValue);
        const request = updateDocumentSchema.parse(input);

        return prisma.$transaction(async (tx) => {
            if (!await lockOwnedEnvelope(tx, ownerId, envelopeId)) throw notFound();
            const envelope = await documentRepository.findOwnedEnvelope(
                tx,
                ownerId,
                envelopeId
            );
            if (!envelope) throw notFound();
            assertDraftEnvelope(envelope.status);
            const current = await documentRepository.findActiveEnvelopeDocument(
                tx,
                envelopeId
            );
            if (!current) throw notFound();

            const bumped = await documentRepository.incrementEnvelopeConfiguration(
                tx,
                ownerId,
                envelopeId
            );
            if (bumped.count !== 1) throw configurationConflict();
            const changed = await documentRepository.update(
                tx,
                { id: current.id, envelopeId, deletedAt: null },
                { name: request.name }
            );
            if (changed.count !== 1) throw configurationConflict();

            const document = await documentRepository.findActiveEnvelopeDocument(
                tx,
                envelopeId
            );
            const configurationVersion =
                await currentConfigurationVersion(tx, ownerId, envelopeId);
            if (!document) throw notFound();
            await createAudit(tx, {
                ownerId,
                envelopeId,
                documentId: current.id,
                eventType: "DOCUMENT_UPDATED",
                metadata: { changedFields: ["name"] },
                audit,
            });
            return {
                document: toDocumentView(document),
                configurationVersion,
            };
        });
    },

    async replaceDocument(
        ownerId: string,
        envelopeIdValue: unknown,
        input: unknown,
        audit: DocumentAuditContext = {}
    ): Promise<DocumentMutationResult> {
        const envelopeId = envelopeIdSchema.parse(envelopeIdValue);
        const request = replaceDocumentSchema.parse(input);
        const envelope = await documentRepository.findOwnedEnvelopeOutsideTransaction(
            ownerId,
            envelopeId
        );
        if (!envelope) throw notFound();
        if (envelope.configurationVersion !== request.expectedConfigurationVersion) {
            throw configurationConflict();
        }
        const asset = await documentRepository.findOwnedAssetOutsideTransaction(
            ownerId,
            request.assetId
        );
        if (!asset) throw notFound();
        const pageCount = await ensureVerifiedPdfPageCount(asset);

        return prisma.$transaction(async (tx) => {
            if (!await lockOwnedEnvelope(tx, ownerId, envelopeId)) throw notFound();
            const envelope = await documentRepository.findOwnedEnvelope(
                tx,
                ownerId,
                envelopeId
            );
            if (!envelope) throw notFound();
            assertDraftEnvelope(envelope.status);
            if (envelope.configurationVersion !== request.expectedConfigurationVersion) {
                throw configurationConflict();
            }
            const document = await documentRepository.findActiveEnvelopeDocument(
                tx,
                envelopeId
            );
            if (!document) throw notFound();
            if (document.sourceAssetId === request.assetId) {
                return {
                    document: toDocumentView(document),
                    configurationVersion: envelope.configurationVersion,
                };
            }

            const currentAsset = await documentRepository.findOwnedAsset(
                tx,
                ownerId,
                request.assetId
            );
            if (!currentAsset) throw notFound();
            assertAttachableAsset(currentAsset, pageCount);

            const fieldCount = await documentRepository.countActiveFields(
                tx,
                document.id
            );
            if (fieldCount > 0 && !request.clearExistingFields) {
                throw new AppError(
                    "Document replacement requires explicitly clearing its working fields",
                    409,
                    "CONFLICT"
                );
            }
            const bumped = await documentRepository.updateEnvelopeConfiguration(
                tx,
                ownerId,
                envelopeId,
                request.expectedConfigurationVersion
            );
            if (bumped.count !== 1) throw configurationConflict();
            if (fieldCount > 0) {
                await documentRepository.clearActiveFields(tx, document.id, new Date());
            }
            const changed = await documentRepository.update(
                tx,
                { id: document.id, envelopeId, deletedAt: null },
                {
                    sourceAssetId: currentAsset.id,
                    originalAssetId: null,
                    pageCount,
                }
            );
            if (changed.count !== 1) throw configurationConflict();
            await incrementEnvelopeStructuralVersion(tx, envelopeId);

            const updated = await documentRepository.findActiveEnvelopeDocument(
                tx,
                envelopeId
            );
            const configurationVersion =
                await currentConfigurationVersion(tx, ownerId, envelopeId);
            if (!updated) throw notFound();
            await createAudit(tx, {
                ownerId,
                envelopeId,
                documentId: document.id,
                eventType: "DOCUMENT_REPLACED",
                metadata: {
                    previousAssetId: document.sourceAssetId,
                    sourceAssetId: currentAsset.id,
                    pageCount,
                    clearedFieldCount: fieldCount,
                },
                audit,
            });
            return {
                document: toDocumentView(updated),
                configurationVersion,
            };
        });
    },

    async removeDocument(
        ownerId: string,
        envelopeIdValue: unknown,
        input: unknown,
        audit: DocumentAuditContext = {}
    ): Promise<DocumentMutationResult> {
        const envelopeId = envelopeIdSchema.parse(envelopeIdValue);
        const request = removeDocumentSchema.parse(input ?? {});

        return prisma.$transaction(async (tx) => {
            if (!await lockOwnedEnvelope(tx, ownerId, envelopeId)) throw notFound();
            const envelope = await documentRepository.findOwnedEnvelope(
                tx,
                ownerId,
                envelopeId
            );
            if (!envelope) throw notFound();
            assertDraftEnvelope(envelope.status);
            const document = await documentRepository.findEnvelopeDocument(
                tx,
                envelopeId
            );
            if (!document || document.deletedAt !== null) {
                return {
                    document: null,
                    configurationVersion: envelope.configurationVersion,
                };
            }
            const fieldCount = await documentRepository.countActiveFields(
                tx,
                document.id
            );
            if (fieldCount > 0 && !request.clearExistingFields) {
                throw new AppError(
                    "Document removal requires explicitly clearing its working fields",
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
                await documentRepository.clearActiveFields(
                    tx,
                    document.id,
                    deletedAt
                );
            }
            const removed = await documentRepository.update(
                tx,
                { id: document.id, envelopeId, deletedAt: null },
                { deletedAt }
            );
            if (removed.count !== 1) throw configurationConflict();
            await incrementEnvelopeStructuralVersion(tx, envelopeId);
            await createAudit(tx, {
                ownerId,
                envelopeId,
                documentId: document.id,
                eventType: "DOCUMENT_REMOVED",
                metadata: {
                    sourceAssetId: document.sourceAssetId,
                    clearedFieldCount: fieldCount,
                },
                audit,
            });
            return { document: null, configurationVersion: version };
        });
    },
};

const assertAttachableAsset = (
    asset: {
        status: string;
        purpose: string;
        mimeType: string;
        checksum: string | null;
        verifiedAt: Date | null;
        pdfPageCount: number | null;
    },
    pageCount: number
): void => {
    if (
        asset.status !== "READY" ||
        asset.purpose !== "SOURCE_PDF" ||
        asset.mimeType !== "application/pdf" ||
        !asset.checksum ||
        !asset.verifiedAt ||
        asset.pdfPageCount !== pageCount
    ) {
        throw new AppError(
            "A verified PDF source asset is required",
            409,
            "CONFLICT"
        );
    }
};

const bumpConfigurationVersion = async (
    tx: Parameters<typeof documentRepository.updateEnvelopeConfiguration>[0],
    ownerId: string,
    envelopeId: string,
    expectedVersion: number
): Promise<number> => {
    const updated = await documentRepository.updateEnvelopeConfiguration(
        tx,
        ownerId,
        envelopeId,
        expectedVersion
    );
    if (updated.count !== 1) throw configurationConflict();
    return currentConfigurationVersion(tx, ownerId, envelopeId);
};

const currentConfigurationVersion = async (
    tx: Parameters<typeof documentRepository.getEnvelopeConfigurationVersion>[0],
    ownerId: string,
    envelopeId: string
): Promise<number> => {
    const result = await documentRepository.getEnvelopeConfigurationVersion(
        tx,
        ownerId,
        envelopeId
    );
    if (!result) throw notFound();
    return result.configurationVersion;
};

const createAudit = (
    tx: Parameters<typeof documentRepository.createAuditEvent>[0],
    input: {
        ownerId: string;
        envelopeId: string;
        documentId: string;
        eventType: string;
        metadata: Prisma.InputJsonObject;
        audit: DocumentAuditContext;
    }
) => documentRepository.createAuditEvent(tx, {
    envelopeId: input.envelopeId,
    actorType: "USER",
    actorUserId: input.ownerId,
    eventType: input.eventType,
    entityType: "Document",
    entityId: input.documentId,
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

const parseDocumentMutation = (value: unknown): DocumentMutationResult => {
    const result = documentMutationSchema.safeParse(value);
    if (!result.success) {
        throw new AppError(
            "Stored idempotency result is invalid",
            500,
            "INTERNAL_SERVER_ERROR"
        );
    }
    return result.data;
};

const isUniqueViolation = (error: unknown): boolean =>
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002";

const notFound = (): AppError =>
    new AppError("Envelope or document not found", 404, "NOT_FOUND");

const documentConflict = (): AppError =>
    new AppError("Envelope already has a working document", 409, "CONFLICT");

const configurationConflict = (): AppError =>
    new AppError(
        "Envelope configuration changed; reload before retrying",
        409,
        "CONFLICT"
    );
