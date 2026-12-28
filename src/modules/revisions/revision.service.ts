import { createHash, randomUUID } from "node:crypto";
import { draftSharingByRecipient } from "../signing/draft-sharing.js";
import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.js";
import { documentEmailTarget, hasLocalDocumentEmailAuthorization, isDevelopmentDocumentEmail, localDocumentEmailEvent, requireDocumentEmailReady } from "./local-document-email.js";

import { assertDraftEnvelope } from "../../common/envelopes/envelope-editability.js";
import { AppError } from "../../common/errors/app.error.js";
import { executeIdempotentOperation } from "../../common/idempotency/idempotency.service.js";
import { env } from "../../config/env.js";
import { prisma } from "../../infrastructure/database/prisma.js";
import { getRecipientAssetPrefix } from "../signing/signing-asset.service.js";
import { getStorageProvider } from "../../infrastructure/storage/storage.service.js";
import { lockOwnedEnvelope } from "../../common/envelopes/envelope-lock.js";
import {
    createInvitationToken,
    encryptInvitationPayload,
    hashInvitationToken,
} from "../../common/security/invitation-crypto.js";
import { revisionRepository } from "./revision.repository.js";
import { buildRevisionSnapshot } from "./revision.snapshot.js";
import { validateEnvelopeConfiguration } from "./revision.validation.js";
import type { SigningInvitationVariant } from "../../infrastructure/email/email.types.js";
import type {
    EnvelopeValidationResult,
    IssuanceResult,
    RevisionDetail,
    RevisionRecipientView,
    RevisionSummary,
    CreatorSigningPreview,
} from "./revision.types.js";

const SEND_OPERATION = "SEND_ENVELOPE";
const REISSUE_OPERATION = "REISSUE_ENVELOPE";
const RESEND_OPERATION = "RESEND_INVITATION";
const VOID_OPERATION = "VOID_ENVELOPE";

const envelopeIdSchema = z.uuid();
const recipientIdSchema = z.uuid();

export const sendEnvelopeSchema = z.strictObject({
    envelopeId: z.uuid(),
    expectedConfigurationVersion: z.number().int().positive(),
});

export const reissueEnvelopeSchema = z.strictObject({
    envelopeId: z.uuid(),
    expectedConfigurationVersion: z.number().int().positive(),
    expectedCurrentRevisionId: z.uuid(),
    reason: z.string().trim().min(1).max(500),
    confirmReissue: z.literal(true),
});

export const resendInvitationSchema = z.strictObject({
    envelopeId: z.uuid(),
    recipientId: z.uuid(),
});

export const voidEnvelopeSchema = z.strictObject({
    envelopeId: z.uuid(),
    expectedCurrentRevisionId: z.uuid(),
    reason: z.string().trim().min(1).max(500),
});

const issuanceResultSchema = z.strictObject({
    success: z.literal(true),
    envelopeId: z.uuid(),
    revisionId: z.uuid(),
    revisionNumber: z.number().int().positive(),
    status: z.enum(["SENT", "VOIDED"]),
    configurationVersion: z.number().int().positive(),
    invitationStatus: z.literal("QUEUED"),
    eligibleRecipientCount: z.number().int().nonnegative(),
    issuedAt: z.string(),
});

export const revisionService = {
    async getCreatorSigningPreview(
        ownerId: string,
        envelopeIdValue: unknown,
        revisionIdValue: unknown,
        knownVersion?: string | null,
    ): Promise<CreatorSigningPreview> {
        const envelopeId = z.uuid().parse(envelopeIdValue);
        const revisionId = z.uuid().parse(revisionIdValue);
        const revision = await prisma.envelopeRevision.findFirst({
            where: {
                id: revisionId,
                envelopeId,
                envelope: { is: { creatorId: ownerId, deletedAt: null } },
            },
            select: {
                id: true,
                revisionNumber: true,
                ...(!knownVersion && { snapshot: true }),
                envelope: { select: { status: true, currentRevisionId: true } },
                recipients: {
                    select: {
                        id: true,
                        recipientId: true,
                        name: true,
                        role: true,
                        signingOrder: true,
                        status: true,
                        completedAt: true,
                    },
                    orderBy: [{ signingOrder: "asc" }, { id: "asc" }],
                },
            },
        });
        if (!revision) throw envelopeNotFound();
        const isActive = revision.envelope.currentRevisionId === revisionId &&
            ["SENT", "IN_PROGRESS"].includes(revision.envelope.status);
        const sharing = isActive ? await draftSharingByRecipient(prisma, envelopeId, revisionId) : undefined;
        const sharedRecipients = revision.recipients.filter(recipient =>
            sharing?.get(recipient.recipientId)?.enabled === true &&
            ["ELIGIBLE", "INVITED", "VIEWED"].includes(recipient.status),
        ).map(recipient => recipient.id);

        const snapshotSchema = z.object({
            signingMode: z.enum(["SEQUENTIAL", "PARALLEL"]).nullish().catch(null),
            document: z.object({ assetId: z.uuid() }).nullish(),
            fields: z.array(z.object({
                id: z.string(),
                recipientId: z.string(),
                type: z.string(),
                label: z.string().nullable(),
                pageNumber: z.number().int().positive(),
                x: z.number(),
                y: z.number(),
                width: z.number(),
                height: z.number(),
                required: z.boolean(),
                configuration: z.unknown().nullable().optional(),
                radioGroupId: z.string().nullable(),
            })),
        });
        const savedValues = await prisma.fieldValue.findMany({
            where: {
                envelopeRevisionId: revisionId,
                OR: [
                    { status: "SUBMITTED", submittedAt: { not: null } },
                    ...(sharedRecipients.length ? [{
                        status: "DRAFT" as const, revisionRecipientId: { in: sharedRecipients },
                    }] : []),
                ],
            },
            orderBy: { id: "asc" },
            select: {
                fieldId: true,
                recipientId: true,
                revisionRecipientId: true,
                value: true,
                status: true,
                submittedAt: true,
                signatureArtifact: {
                    select: {
                        envelopeRevisionId: true,
                        revisionRecipientId: true,
                        type: true,
                        adoptedText: true,
                        styleId: true,
                        asset: {
                            select: {
                                id: true,
                                ownerId: true,
                                bucket: true,
                                objectKey: true,
                                mimeType: true,
                                purpose: true,
                                status: true,
                                checksum: true,
                                verifiedAt: true,
                                deletedAt: true,
                            },
                        },
                    },
                },
            },
        });
        const sharedRecipientIds = new Set(sharedRecipients);
        const values = savedValues.filter(value => value.status === "SUBMITTED" ?
            value.submittedAt !== null :
            value.status === "DRAFT" && value.revisionRecipientId !== null && sharedRecipientIds.has(value.revisionRecipientId));
        const draftImageIds = new Set(values
            .filter(value => value.status === "DRAFT" && value.signatureArtifact?.asset)
            .map(value => value.signatureArtifact!.asset!.id));
        const draftImageTtl = Math.min(env.STORAGE_DOWNLOAD_URL_TTL_SECONDS, 15);
        const submittedImageTtl = Math.min(env.STORAGE_DOWNLOAD_URL_TTL_SECONDS, 300);
        const previewVersion = createHash("sha256").update(JSON.stringify([
            revisionId, revision.envelope.status, revision.recipients, values,
            // Renew authorized image URLs before their lifetime ends.
            values.some(value => value.signatureArtifact?.asset) ?
                Math.floor(Date.now() / ((draftImageIds.size ? draftImageTtl : submittedImageTtl) * 500)) : null,
        ])).digest("hex");
        const preview = {
            revisionId: revision.id,
            revisionNumber: revision.revisionNumber,
            sourceAssetId: null,
            envelopeStatus: revision.envelope.status,
            signingMode: null,
            previewVersion,
            unchanged: knownVersion === previewVersion,
            live: revision.envelope.currentRevisionId === revisionId &&
                ["SENT", "IN_PROGRESS", "FINALIZING"].includes(revision.envelope.status),
            recipients: revision.recipients.map((recipient) => ({
                recipientId: recipient.recipientId, name: recipient.name, role: recipient.role,
                signingOrder: recipient.signingOrder, status: recipient.status,
                completedAt: recipient.completedAt?.toISOString() ?? null,
            })),
        };
        if (preview.unchanged) return { ...preview, fields: [] };
        const snapshotRow = revision.snapshot !== undefined ? revision : await prisma.envelopeRevision.findFirst({
            where: { id: revisionId, envelopeId, envelope: { is: { creatorId: ownerId, deletedAt: null } } },
            select: { snapshot: true },
        });
        if (!snapshotRow) throw envelopeNotFound();
        const snapshot = snapshotSchema.parse(snapshotRow.snapshot);
        const valueByField = new Map(values.map((value) => [value.fieldId, value]));
        const fieldById = new Map(snapshot.fields.map((field) => [field.id, field]));
        const revisionRecipientIdByRecipient = new Map(
            revision.recipients.map((recipient) => [recipient.recipientId, recipient.id])
        );
        const signatureAssets = new Map<
            string,
            NonNullable<NonNullable<(typeof values)[number]["signatureArtifact"]>["asset"]>
        >();
        for (const value of values) {
            const field = fieldById.get(value.fieldId);
            const artifact = value.signatureArtifact;
            const asset = artifact?.asset;
            const expectedPurpose = field?.type === "INITIALS" ? "INITIALS" : "SIGNATURE";
            if (
                field &&
                ["SIGNATURE", "INITIALS"].includes(field.type) &&
                value.recipientId === field.recipientId &&
                value.revisionRecipientId === revisionRecipientIdByRecipient.get(value.recipientId) &&
                artifact?.envelopeRevisionId === revisionId &&
                artifact.revisionRecipientId === value.revisionRecipientId &&
                asset &&
                value.revisionRecipientId &&
                asset.ownerId === null &&
                asset.status === "READY" &&
                asset.deletedAt === null &&
                asset.verifiedAt &&
                asset.checksum &&
                asset.mimeType === "image/png" &&
                asset.purpose === expectedPurpose &&
                asset.objectKey.startsWith(getRecipientAssetPrefix(value.revisionRecipientId))
            ) {
                signatureAssets.set(asset.id, asset);
            }
        }

        const storage = signatureAssets.size > 0 ? getStorageProvider() : null;
        const signatureUrls = new Map<string, string>();
        if (storage) {
            await Promise.all([...signatureAssets.values()].map(async (asset) => {
                const url = await storage.createPresignedDownloadUrl({
                    bucket: asset.bucket,
                    key: asset.objectKey,
                    filename: "signature.png",
                    mimeType: "image/png",
                    expiresInSeconds: draftImageIds.has(asset.id) ? draftImageTtl : submittedImageTtl,
                });
                signatureUrls.set(asset.id, url);
            }));
        }

        return {
            ...preview,
            sourceAssetId: snapshot.document?.assetId ?? null,
            signingMode: snapshot.signingMode ?? null,
            fields: snapshot.fields.map((field) => {
                const saved = valueByField.get(field.id);
                const value = saved?.recipientId === field.recipientId &&
                    saved.revisionRecipientId === revisionRecipientIdByRecipient.get(field.recipientId) ? saved : undefined;
                const artifact = value?.signatureArtifact ?? null;
                const asset = artifact?.asset;
                const inScope = Boolean(
                    value &&
                    artifact &&
                    value.recipientId === field.recipientId &&
                    value.revisionRecipientId === revisionRecipientIdByRecipient.get(value.recipientId) &&
                    artifact.envelopeRevisionId === revisionId &&
                    artifact.revisionRecipientId === value.revisionRecipientId
                );
                return {
                    fieldId: field.id,
                    recipientId: field.recipientId,
                    type: field.type,
                    label: field.label,
                    pageNumber: field.pageNumber,
                    x: field.x,
                    y: field.y,
                    width: field.width,
                    height: field.height,
                    required: field.required,
                    configuration: field.configuration ?? null,
                    radioGroupId: field.radioGroupId,
                    value: value?.value ?? null,
                    savedDraft: value?.status === "DRAFT",
                    submittedAt: value?.submittedAt?.toISOString() ?? null,
                    signatureMethod: inScope ? artifact?.type ?? null : null,
                    signatureText: inScope ? artifact?.adoptedText ?? null : null,
                    signatureStyleId: inScope ? artifact?.styleId ?? null : null,
                    signaturePreviewUrl: inScope && asset ? signatureUrls.get(asset.id) ?? null : null,
                };
            }),
        };
    },

    async validateEnvelope(
        ownerId: string,
        envelopeIdValue: unknown
    ): Promise<EnvelopeValidationResult> {
        const envelopeId = envelopeIdSchema.parse(envelopeIdValue);
        const envelope = await revisionRepository.findOwnedEnvelope(
            prisma as never,
            ownerId,
            envelopeId
        ).catch(() => null);
        if (!envelope) throw envelopeNotFound();
        return validateEnvelopeConfiguration(
            envelope as never,
            await revisionRepository.findRecipients(prisma as never, envelopeId) as never,
            await revisionRepository.findFields(prisma as never, envelopeId, envelope.document?.id ?? "") as never
        );
    },

    async sendEnvelope(
        ownerId: string,
        input: unknown,
        idempotencyKey: unknown,
        audit: AuditContext = {}
    ): Promise<IssuanceResult> {
        const request = sendEnvelopeSchema.parse(input);
        return executeIdempotentOperation({
            userId: ownerId,
            operation: SEND_OPERATION,
            dispatchEnvelopeId: request.envelopeId,
            key: idempotencyKey,
            request,
            parseResponse: parseIssuanceResult,
            execute: async (tx) => {
                requireDocumentEmailReady();
                if (!await lockOwnedEnvelope(tx, ownerId, request.envelopeId)) {
                    throw envelopeNotFound();
                }
                const envelope = await revisionRepository.findOwnedEnvelope(
                    tx,
                    ownerId,
                    request.envelopeId
                );
                if (!envelope) throw envelopeNotFound();
                if (envelope.status !== "DRAFT") {
                    throw lifecycleConflict("Only draft envelopes can be sent");
                }
                if (envelope.currentRevisionId) {
                    throw lifecycleConflict("Envelope already has an issued revision");
                }
                if (envelope.configurationVersion !== request.expectedConfigurationVersion) {
                    throw staleConflict();
                }

                const recipients = await revisionRepository.findRecipients(tx, envelope.id);
                const fields = envelope.document
                    ? await revisionRepository.findFields(tx, envelope.id, envelope.document.id)
                    : [];
                const validation = validateEnvelopeConfiguration(
                    envelope as never,
                    recipients as never,
                    fields as never
                );
                if (!validation.valid) {
                    throw new AppError(
                        "Envelope configuration is incomplete",
                        422,
                        "BAD_USER_INPUT",
                        validation.errors
                    );
                }

                const aggregate = await revisionRepository.getMaxRevisionNumber(
                    tx,
                    envelope.id
                );
                const revisionNumber = (aggregate._max.revisionNumber ?? 0) + 1;
                const built = buildRevisionSnapshot(
                    envelope as never,
                    recipients as never,
                    fields as never,
                    revisionNumber
                );
                const issuedAt = new Date();
                const revision = await revisionRepository.createRevision(tx, {
                    envelopeId: envelope.id,
                    revisionNumber,
                    createdById: ownerId,
                    configurationVersion: envelope.configurationVersion,
                    contentHash: built.contentHash,
                    issuedAt,
                    snapshot: built.snapshot as never,
                    snapshotChecksum: built.snapshotHash,
                    snapshotSchemaVersion: 1,
                    reason: null,
                });

                const eligible = await initializeRevisionRecipients(
                    tx,
                    envelope,
                    recipients,
                    revision.id,
                    issuedAt
                );
                const changed = await revisionRepository.updateEnvelopeCurrentRevision(
                    tx,
                    envelope.id,
                    ownerId,
                    revision.id,
                    {
                        status: "SENT",
                        sentAt: issuedAt,
                        issuedConfigurationVersion: envelope.configurationVersion,
                    }
                );
                if (changed.count !== 1) throw lifecycleConflict("Envelope changed during issuance");

                await createAudit(tx, ownerId, envelope.id, revision.id, "ENVELOPE_SENT", {
                    revisionNumber,
                    configurationVersion: envelope.configurationVersion,
                    eligibleRecipientCount: eligible,
                }, audit);
                if (isDevelopmentDocumentEmail()) {
                    await createAudit(tx, ownerId, envelope.id, revision.id, localDocumentEmailEvent, {}, audit);
                }
                await createAudit(tx, ownerId, envelope.id, revision.id, "ENVELOPE_REVISION_CREATED", {
                    revisionNumber,
                    snapshotHash: built.snapshotHash,
                }, audit);

                const response: IssuanceResult = {
                    success: true,
                    envelopeId: envelope.id,
                    revisionId: revision.id,
                    revisionNumber,
                    status: "SENT",
                    configurationVersion: envelope.configurationVersion,
                    invitationStatus: "QUEUED",
                    eligibleRecipientCount: eligible,
                    issuedAt: issuedAt.toISOString(),
                };
                return {
                    resourceId: revision.id,
                    responseStatus: 201,
                    responseBody: response,
                };
            },
        });
    },

    async reissueEnvelope(
        ownerId: string,
        input: unknown,
        idempotencyKey: unknown,
        audit: AuditContext = {}
    ): Promise<IssuanceResult> {
        const request = reissueEnvelopeSchema.parse(input);
        return executeIdempotentOperation({
            userId: ownerId,
            operation: REISSUE_OPERATION,
            dispatchEnvelopeId: request.envelopeId,
            key: idempotencyKey,
            request,
            parseResponse: parseIssuanceResult,
            execute: async (tx) => {
                requireDocumentEmailReady();
                if (!await lockOwnedEnvelope(tx, ownerId, request.envelopeId)) {
                    throw envelopeNotFound();
                }
                const envelope = await revisionRepository.findOwnedEnvelope(
                    tx,
                    ownerId,
                    request.envelopeId
                );
                if (!envelope) throw envelopeNotFound();
                assertDraftEnvelope(envelope.status);
                if (!envelope.currentRevisionId) {
                    throw lifecycleConflict("Envelope has no issued revision to reissue");
                }
                if (envelope.currentRevisionId !== request.expectedCurrentRevisionId) {
                    throw staleConflict("The current issued revision changed");
                }
                if (envelope.configurationVersion !== request.expectedConfigurationVersion) {
                    throw staleConflict();
                }

                const recipients = await revisionRepository.findRecipients(tx, envelope.id);
                const fields = envelope.document
                    ? await revisionRepository.findFields(tx, envelope.id, envelope.document.id)
                    : [];
                const validation = validateEnvelopeConfiguration(
                    envelope as never,
                    recipients as never,
                    fields as never
                );
                if (!validation.valid) {
                    throw new AppError(
                        "Envelope configuration is incomplete",
                        422,
                        "BAD_USER_INPUT",
                        validation.errors
                    );
                }

                const aggregate = await revisionRepository.getMaxRevisionNumber(
                    tx,
                    envelope.id
                );
                const revisionNumber = (aggregate._max.revisionNumber ?? 0) + 1;
                const built = buildRevisionSnapshot(
                    envelope as never,
                    recipients as never,
                    fields as never,
                    revisionNumber
                );
                const current = await revisionRepository.findRevision(
                    tx,
                    envelope.id,
                    envelope.currentRevisionId
                );
                if (!current) throw envelopeNotFound();
                if (current.contentHash === built.contentHash) {
                    throw new AppError(
                        "Working agreement content is unchanged; reissue is unnecessary",
                        409,
                        "CONFLICT"
                    );
                }

                const issuedAt = new Date();
                await revisionRepository.revokeActiveSessions(
                    tx,
                    envelope.id,
                    current.id,
                    issuedAt
                );
                await tx.revisionRecipient.updateMany({
                    where: {
                        envelopeRevisionId: current.id,
                        status: { notIn: ["COMPLETED", "DECLINED", "VOIDED", "EXPIRED", "SUPERSEDED"] },
                    },
                    data: { status: "SUPERSEDED", supersededAt: issuedAt },
                });
                await revisionRepository.cancelPendingInvitationEvents(
                    tx,
                    envelope.id,
                    current.id,
                    issuedAt
                );

                const revision = await revisionRepository.createRevision(tx, {
                    envelopeId: envelope.id,
                    revisionNumber,
                    createdById: ownerId,
                    configurationVersion: envelope.configurationVersion,
                    contentHash: built.contentHash,
                    issuedAt,
                    reason: request.reason,
                    snapshot: built.snapshot as never,
                    snapshotChecksum: built.snapshotHash,
                    snapshotSchemaVersion: 1,
                });
                const eligible = await initializeRevisionRecipients(
                    tx,
                    envelope,
                    recipients,
                    revision.id,
                    issuedAt
                );
                const changed = await revisionRepository.updateEnvelopeCurrentRevision(
                    tx,
                    envelope.id,
                    ownerId,
                    revision.id,
                    {
                        status: "SENT",
                        sentAt: issuedAt,
                        issuedConfigurationVersion: envelope.configurationVersion,
                        completedAt: null,
                        voidedAt: null,
                    }
                );
                if (changed.count !== 1) throw lifecycleConflict("Envelope changed during reissue");

                await createAudit(tx, ownerId, envelope.id, revision.id, "ENVELOPE_REISSUED", {
                    previousRevisionId: current.id,
                    reason: request.reason,
                    revisionNumber,
                }, audit);
                if (isDevelopmentDocumentEmail()) {
                    await createAudit(tx, ownerId, envelope.id, revision.id, localDocumentEmailEvent, {}, audit);
                }
                await createAudit(tx, ownerId, envelope.id, revision.id, "ENVELOPE_REVISION_CREATED", {
                    revisionNumber,
                    snapshotHash: built.snapshotHash,
                    reissue: true,
                }, audit);

                const response: IssuanceResult = {
                    success: true,
                    envelopeId: envelope.id,
                    revisionId: revision.id,
                    revisionNumber,
                    status: "SENT",
                    configurationVersion: envelope.configurationVersion,
                    invitationStatus: "QUEUED",
                    eligibleRecipientCount: eligible,
                    issuedAt: issuedAt.toISOString(),
                };
                return {
                    resourceId: revision.id,
                    responseStatus: 201,
                    responseBody: response,
                };
            },
        });
    },

    async resendInvitation(
        ownerId: string,
        envelopeIdValue: unknown,
        recipientIdValue: unknown,
        idempotencyKey: unknown,
        audit: AuditContext = {}
    ): Promise<IssuanceResult> {
        const envelopeId = envelopeIdSchema.parse(envelopeIdValue);
        const recipientId = recipientIdSchema.parse(recipientIdValue);
        return executeIdempotentOperation({
            userId: ownerId,
            operation: RESEND_OPERATION,
            dispatchEnvelopeId: envelopeId,
            key: idempotencyKey,
            request: { envelopeId, recipientId },
            parseResponse: parseIssuanceResult,
            execute: async (tx) => {
                requireDocumentEmailReady();
                if (!await lockOwnedEnvelope(tx, ownerId, envelopeId)) throw envelopeNotFound();
                const envelope = await revisionRepository.findOwnedEnvelope(tx, ownerId, envelopeId);
                if (!envelope?.currentRevisionId) throw lifecycleConflict("Envelope has no active issued revision");
                if (!["SENT", "IN_PROGRESS", "FINALIZING"].includes(envelope.status)) {
                    throw lifecycleConflict("The issued revision is not active");
                }
                if (envelope.expiresAt && envelope.expiresAt <= new Date()) {
                    throw lifecycleConflict("Envelope has expired");
                }
                const rr = await revisionRepository.findRevisionRecipient(
                    tx,
                    envelopeId,
                    envelope.currentRevisionId,
                    recipientId
                );
                if (!rr || rr.role === "CC") throw envelopeNotFound();
                if (!["ELIGIBLE", "INVITED", "VIEWED"].includes(rr.status)) {
                    throw lifecycleConflict("Recipient is not eligible to receive an invitation");
                }
                if (
                    rr.invitedAt &&
                    rr.invitedAt.getTime() + env.INVITATION_RESEND_COOLDOWN_SECONDS * 1000 >
                        Date.now()
                ) {
                    throw new AppError(
                        "Invitation resend cooldown has not elapsed",
                        429,
                        "TOO_MANY_REQUESTS"
                    );
                }
                const since = new Date(Date.now() - 60 * 60 * 1000);
                const recent = await tx.signingSession.count({
                    where: {
                        envelopeRevisionId: envelope.currentRevisionId,
                        recipientId,
                        createdAt: { gte: since },
                    },
                });
                if (recent >= env.INVITATION_RESEND_LIMIT_PER_HOUR) {
                    throw new AppError(
                        "Invitation resend limit exceeded",
                        429,
                        "TOO_MANY_REQUESTS"
                    );
                }

                const now = new Date();
                await tx.signingSession.updateMany({
                    where: {
                        envelopeId,
                        envelopeRevisionId: envelope.currentRevisionId,
                        recipientId,
                        revokedAt: null,
                        completedAt: null,
                    },
                    data: { revokedAt: now },
                });
                const expiration = invitationExpiration(envelope.expiresAt, now);
                const session = await createInvitationSession(
                    tx,
                    envelope.id,
                    envelope.currentRevisionId,
                    rr.id,
                    recipientId,
                    expiration,
                    now,
                    "reminder"
                );
                await revisionRepository.updateRevisionRecipient(
                    tx,
                    { id: rr.id },
                    { status: "INVITED", invitedAt: now }
                );
                const revision = await revisionRepository.findRevision(
                    tx,
                    envelope.id,
                    envelope.currentRevisionId
                );
                await createAudit(tx, ownerId, envelope.id, envelope.currentRevisionId, "SIGNING_INVITATION_RESENT", {
                    recipientId,
                    sessionId: session.id,
                }, audit);
                if (isDevelopmentDocumentEmail()) {
                    await createAudit(tx, ownerId, envelope.id, envelope.currentRevisionId, localDocumentEmailEvent, {}, audit);
                }

                const response: IssuanceResult = {
                    success: true,
                    envelopeId,
                    revisionId: envelope.currentRevisionId,
                    revisionNumber: revision?.revisionNumber ?? 0,
                    status: "SENT",
                    configurationVersion: envelope.configurationVersion,
                    invitationStatus: "QUEUED",
                    eligibleRecipientCount: 1,
                    issuedAt: now.toISOString(),
                };
                return {
                    resourceId: session.id,
                    responseStatus: 200,
                    responseBody: response,
                };
            },
        });
    },

    async voidEnvelope(
        ownerId: string,
        input: unknown,
        idempotencyKey: unknown,
        audit: AuditContext = {}
    ): Promise<IssuanceResult> {
        const request = voidEnvelopeSchema.parse(input);
        return executeIdempotentOperation({
            userId: ownerId,
            operation: VOID_OPERATION,
            key: idempotencyKey,
            request,
            parseResponse: parseIssuanceResult,
            execute: async (tx) => {
                if (!await lockOwnedEnvelope(tx, ownerId, request.envelopeId)) throw envelopeNotFound();
                const envelope = await revisionRepository.findOwnedEnvelope(tx, ownerId, request.envelopeId);
                if (!envelope?.currentRevisionId) throw lifecycleConflict("Envelope has no active issued revision");
                if (envelope.currentRevisionId !== request.expectedCurrentRevisionId) throw staleConflict();
                if (envelope.status === "COMPLETED") {
                    throw lifecycleConflict("A completed agreement cannot be voided");
                }
                if (envelope.status === "VOIDED") {
                    throw lifecycleConflict("Envelope is already voided");
                }
                const now = new Date();
                await revisionRepository.revokeActiveSessions(
                    tx,
                    envelope.id,
                    envelope.currentRevisionId,
                    now
                );
                await tx.revisionRecipient.updateMany({
                    where: {
                        envelopeRevisionId: envelope.currentRevisionId,
                        status: { notIn: ["COMPLETED", "DECLINED"] },
                    },
                    data: { status: "VOIDED", voidedAt: now },
                });
                await revisionRepository.cancelPendingInvitationEvents(
                    tx,
                    envelope.id,
                    envelope.currentRevisionId,
                    now
                );
                const changed = await revisionRepository.updateEnvelopeCurrentRevision(
                    tx,
                    envelope.id,
                    ownerId,
                    envelope.currentRevisionId,
                    { status: "VOIDED", voidedAt: now }
                );
                if (changed.count !== 1) throw lifecycleConflict("Envelope changed during void");
                await createAudit(tx, ownerId, envelope.id, envelope.currentRevisionId, "ENVELOPE_VOIDED", {
                    reason: request.reason,
                }, audit);
                const revision = await revisionRepository.findRevision(
                    tx,
                    envelope.id,
                    envelope.currentRevisionId
                );
                const response: IssuanceResult = {
                    success: true,
                    envelopeId: envelope.id,
                    revisionId: envelope.currentRevisionId,
                    revisionNumber: revision?.revisionNumber ?? 0,
                    status: "VOIDED",
                    configurationVersion: envelope.configurationVersion,
                    invitationStatus: "QUEUED",
                    eligibleRecipientCount: 0,
                    issuedAt: now.toISOString(),
                };
                return {
                    resourceId: envelope.currentRevisionId,
                    responseStatus: 200,
                    responseBody: response,
                };
            },
        });
    },

    async listRevisions(ownerId: string, envelopeIdValue: unknown, input: unknown) {
        const envelopeId = envelopeIdSchema.parse(envelopeIdValue);
        const query = z.strictObject({
            first: z.coerce.number().int().min(1).max(100).default(20),
            after: z.string().max(2048).optional(),
        }).parse(input);
        const envelope = await revisionRepository.findOwnedEnvelopeOutsideTransaction(ownerId, envelopeId);
        if (!envelope) throw envelopeNotFound();
        const cursor = decodeRevisionCursor(query.after);
        const records = await revisionRepository.listRevisions(ownerId, envelopeId, query.first, cursor);
        const hasNextPage = records.length > query.first;
        const items = records.slice(0, query.first).map((record) => {
            const statuses = record.recipients.map(({ status }) => status);
            let workflowStatus: RevisionSummary["workflowStatus"] = "PENDING";
            if (statuses.includes("DECLINED")) workflowStatus = "DECLINED";
            else if (statuses.length > 0 && statuses.every((status) => status === "COMPLETED")) workflowStatus = "COMPLETED";
            else if (statuses.includes("SUPERSEDED")) workflowStatus = "SUPERSEDED";
            else workflowStatus = record.envelope.currentRevisionId === record.id ? "IN_PROGRESS" : "PENDING";
            return {
                id: record.id,
                revisionNumber: record.revisionNumber,
                configurationVersion: record.configurationVersion,
                issuedAt: record.issuedAt.toISOString(),
                contentHash: record.contentHash,
                snapshotHash: record.snapshotChecksum,
                createdById: record.createdById,
                workflowStatus,
                isCurrent: record.envelope.currentRevisionId === record.id,
            } satisfies RevisionSummary;
        });
        const last = items.at(-1);
        return {
            items,
            pageInfo: {
                hasNextPage,
                endCursor: hasNextPage && last
                    ? encodeRevisionCursor(records[query.first - 1])
                    : null,
            },
        };
    },

    async getRevision(ownerId: string, envelopeIdValue: unknown, revisionIdValue: unknown): Promise<RevisionDetail> {
        const envelopeId = envelopeIdSchema.parse(envelopeIdValue);
        const revisionId = z.uuid().parse(revisionIdValue);
        const revision = await revisionRepository.findOwnedRevision(ownerId, envelopeId, revisionId);
        if (!revision) throw envelopeNotFound();
        const statuses = revision.recipients.map(({ status }) => status);
        let workflowStatus: RevisionSummary["workflowStatus"] = "PENDING";
        if (statuses.includes("DECLINED")) workflowStatus = "DECLINED";
        else if (statuses.length > 0 && statuses.every((status) => status === "COMPLETED")) workflowStatus = "COMPLETED";
        else if (statuses.includes("SUPERSEDED")) workflowStatus = "SUPERSEDED";
        else workflowStatus = "IN_PROGRESS";
        const invitationEvents = await revisionRepository.listLatestInvitationEvents(revisionId);
        const invitationByRecipient = new Map(invitationEvents.map((event) => [event.revisionRecipientId, event]));
        const recipients: RevisionRecipientView[] = revision.recipients
            .sort((a, b) => a.signingOrder - b.signingOrder || a.id.localeCompare(b.id))
            .map((recipient) => {
                const event = invitationByRecipient.get(recipient.id);
                let invitationEmailStatus: RevisionRecipientView["invitationEmailStatus"] =
                    recipient.status === "WAITING" ? "WAITING" : "NOT_SENT";
                if (event) {
                    if (event.revoked || ["SUPERSEDED", "VOIDED", "EXPIRED"].includes(recipient.status)) invitationEmailStatus = "REVOKED";
                    else if (event.status === "PENDING") invitationEmailStatus = event.retrying ? "RETRY_SCHEDULED" : "QUEUED";
                    else if (event.status === "PROCESSING") invitationEmailStatus = "SENDING";
                    else if (event.status === "FAILED") invitationEmailStatus = "FAILED";
                    else invitationEmailStatus = event.providerAccepted ? "ACCEPTED" : "SUPPRESSED";
                }
                return {
                    id: recipient.id,
                    recipientId: recipient.recipientId,
                    name: recipient.name,
                    email: recipient.email,
                    role: recipient.role,
                    signingOrder: recipient.signingOrder,
                    status: recipient.status,
                    invitationEmailStatus,
                    invitationEmailRetryAt: invitationEmailStatus === "RETRY_SCHEDULED"
                        ? event?.availableAt.toISOString() ?? null
                        : null,
                    invitationEmailAcceptedAt: event?.providerAccepted
                        ? event?.processedAt?.toISOString() ?? null
                        : null,
                    invitationEmailSuppressionReason: invitationEmailStatus === "SUPPRESSED"
                        ? event?.suppressionReason ?? "The invitation was suppressed."
                        : null,
                    invitedAt: recipient.invitedAt?.toISOString() ?? null,
                    viewedAt: recipient.viewedAt?.toISOString() ?? null,
                    completedAt: recipient.completedAt?.toISOString() ?? null,
                    declinedAt: recipient.declinedAt?.toISOString() ?? null,
                };
            });
        return {
            id: revision.id,
            envelopeId: revision.envelopeId,
            revisionNumber: revision.revisionNumber,
            configurationVersion: revision.configurationVersion,
            issuedAt: revision.issuedAt.toISOString(),
            reason: revision.reason,
            contentHash: revision.contentHash,
            snapshotHash: revision.snapshotChecksum,
            snapshot: revision.snapshot,
            workflowStatus,
            recipients,
        };
    },

    async expireDueEnvelopes(limit = env.OUTBOX_WORKER_BATCH_SIZE): Promise<number> {
        const now = new Date();
        let expired = 0;
        await prisma.$transaction(async (tx) => {
            const envelopes = await revisionRepository.expireDueEnvelopes(tx, limit, now);
            for (const envelope of envelopes) {
                if (!envelope.currentRevisionId) continue;
                if (!await lockOwnedEnvelope(tx, envelope.creatorId, envelope.id)) continue;
                const changed = await tx.envelope.updateMany({
                    where: {
                        id: envelope.id, currentRevisionId: envelope.currentRevisionId,
                        expiresAt: { lte: now }, status: { in: ["SENT", "IN_PROGRESS"] },
                    },
                    data: { status: "EXPIRED" },
                });
                if (changed.count !== 1) continue;
                await revisionRepository.revokeActiveSessions(
                    tx,
                    envelope.id,
                    envelope.currentRevisionId,
                    now
                );
                await tx.revisionRecipient.updateMany({
                    where: {
                        envelopeRevisionId: envelope.currentRevisionId,
                        status: { notIn: ["COMPLETED", "DECLINED", "VOIDED", "SUPERSEDED"] },
                    },
                    data: { status: "EXPIRED", expiredAt: now },
                });
                await revisionRepository.createAuditEvent(tx, {
                    envelopeId: envelope.id,
                    envelopeRevisionId: envelope.currentRevisionId,
                    actorType: "SYSTEM",
                    eventType: "ENVELOPE_EXPIRED",
                    entityType: "Envelope",
                    entityId: envelope.id,
                    metadata: { expiresAt: now.toISOString() },
                });
                expired++;
            }
        });
        return expired;
    },
};

interface AuditContext {
    ipAddress?: string;
    userAgent?: string;
    requestId?: string;
}

const initializeRevisionRecipients = async (
    tx: Parameters<typeof revisionRepository.createRevisionRecipients>[0],
    envelope: {
        id: string;
        signingMode: "SEQUENTIAL" | "PARALLEL";
        expiresAt: Date | null;
        title: string;
        subject: string;
        message: string | null;
        creator: { firstName: string; lastName: string | null };
    },
    recipients: readonly {
        id: string;
        name: string;
        email: string;
        role: "SIGNER" | "APPROVER" | "CC";
        signingOrder: number;
    }[],
    revisionId: string,
    now: Date
): Promise<number> => {
    const required = recipients
        .filter(({ role }) => role !== "CC")
        .sort((a, b) => a.signingOrder - b.signingOrder || a.id.localeCompare(b.id));
    const eligibleIds = envelope.signingMode === "PARALLEL"
        ? new Set(required.map(({ id }) => id))
        : new Set(required.length > 0 ? [required[0].id] : []);

    const sessions: Prisma.SigningSessionUncheckedCreateInput[] = [];
    const events: Prisma.OutboxEventUncheckedCreateInput[] = [];
    const expiresAt = invitationExpiration(envelope.expiresAt, now);
    const frontend = env.SIGNING_FRONTEND_URL ?? env.CLIENT_URL;
    const revisionRecipients = recipients.map((recipient): Prisma.RevisionRecipientUncheckedCreateInput => {
        const id = randomUUID();
        const invited = eligibleIds.has(recipient.id);
        if (invited) {
            const invitation = prepareInvitation({
                envelopeId: envelope.id, revisionId, revisionRecipientId: id, recipientId: recipient.id,
                recipient, snapshot: envelope, creator: envelope.creator, expiresAt, now, frontend, variant: "initial",
            });
            sessions.push(invitation.session);
            events.push(invitation.event);
        }
        return {
            id,
            envelopeId: envelope.id,
            envelopeRevisionId: revisionId,
            recipientId: recipient.id,
            name: recipient.name,
            email: recipient.email,
            role: recipient.role,
            signingOrder: recipient.signingOrder,
            status: invited ? "INVITED" : "WAITING",
            ...(invited && { invitedAt: now }),
        };
    });
    await revisionRepository.createRevisionRecipients(tx, revisionRecipients);
    if (sessions.length > 0) {
        await revisionRepository.createSigningSessions(tx, sessions);
        await revisionRepository.createOutboxEvents(tx, events);
    }
    return sessions.length;
};

export const createInvitationSession = async (
    tx: Parameters<typeof revisionRepository.createSigningSessions>[0],
    envelopeId: string,
    revisionId: string,
    revisionRecipientId: string,
    recipientId: string,
    expiresAt: Date,
    now: Date,
    variant: SigningInvitationVariant = "initial"
) => {
    requireDocumentEmailReady();
    const recipient = await tx.revisionRecipient.findFirst({
        where: { id: revisionRecipientId, envelopeRevisionId: revisionId, recipientId },
        select: { name: true, email: true, role: true },
    });
    const revision = await tx.envelopeRevision.findFirst({
        where: { id: revisionId, envelopeId },
        select: { snapshot: true, envelope: { select: { creator: { select: { firstName: true, lastName: true } } } } },
    });
    if (!recipient || !revision) throw envelopeNotFound();
    if (variant === "sequential" && env.NODE_ENV === "production" &&
        await hasLocalDocumentEmailAuthorization(tx, envelopeId, revisionId)) {
        throw new AppError("Document email is temporarily unavailable.", 503, "SERVICE_UNAVAILABLE");
    }
    const frontend = env.SIGNING_FRONTEND_URL ?? env.CLIENT_URL;
    const invitation = prepareInvitation({
        envelopeId, revisionId, revisionRecipientId, recipientId, recipient,
        snapshot: revision.snapshot as { title?: string; subject?: string; message?: string | null },
        creator: revision.envelope.creator, expiresAt, now, frontend, variant,
    });
    const session = await tx.signingSession.create({ data: invitation.session, select: { id: true } });
    await revisionRepository.createOutboxEvents(tx, [invitation.event]);
    return session;
};

function prepareInvitation({
    envelopeId, revisionId, revisionRecipientId, recipientId, recipient, snapshot,
    creator, expiresAt, now, frontend, variant,
}: {
    envelopeId: string;
    revisionId: string;
    revisionRecipientId: string;
    recipientId: string;
    recipient: { name: string; email: string; role: string };
    snapshot: { title?: string; subject?: string; message?: string | null };
    creator: { firstName: string; lastName: string | null };
    expiresAt: Date;
    now: Date;
    frontend: string;
    variant: SigningInvitationVariant;
}) {
    const id = randomUUID();
    const rawToken = createInvitationToken();
    const session: Prisma.SigningSessionUncheckedCreateInput = {
        id, envelopeId, envelopeRevisionId: revisionId, revisionRecipientId, recipientId,
        purpose: "SIGNING", tokenHash: hashInvitationToken(rawToken), expiresAt, createdAt: now,
    };
    const link = new URL(`/sign/${rawToken}`, frontend).toString();
    const encryptedPayload = encryptInvitationPayload({
        revisionId,
        sessionId: id,
        recipientId,
        recipientName: recipient.name,
        recipientEmail: recipient.email,
        envelopeTitle: snapshot.title ?? "Envelope",
        envelopeSubject: snapshot.subject ?? "",
        creatorMessage: snapshot.message ?? null,
        creatorName: [creator.firstName, creator.lastName].filter(Boolean).join(" ") || null,
        signingLink: link,
        expiresAt: expiresAt.toISOString(),
        variant,
        approver: recipient.role === "APPROVER",
    });
    const delivery = documentEmailTarget();
    const event: Prisma.OutboxEventUncheckedCreateInput = {
        envelopeId,
        eventType: "SIGNING_INVITATION_REQUESTED",
        aggregateType: delivery.aggregateType,
        aggregateId: revisionId,
        payload: {
            ...delivery.payload,
            encrypted: encryptedPayload,
            revisionId,
            revisionRecipientId,
            sessionId: id,
            recipientId,
        },
        status: "PENDING",
        attempts: 0,
        availableAt: now,
    };
    return { session, event };
}

export const invitationExpiration = (agreementExpiration: Date | null, now: Date): Date => {
    const ttl = new Date(
        now.getTime() + env.SIGNING_INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000
    );
    return agreementExpiration && agreementExpiration < ttl
        ? agreementExpiration
        : ttl;
};

const createAudit = (
    tx: Parameters<typeof revisionRepository.createAuditEvent>[0],
    ownerId: string,
    envelopeId: string,
    revisionId: string,
    eventType: string,
    metadata: Record<string, unknown>,
    audit: AuditContext
) => revisionRepository.createAuditEvent(tx, {
    envelopeId,
    envelopeRevisionId: revisionId,
    actorType: "USER",
    actorUserId: ownerId,
    eventType,
    entityType: "EnvelopeRevision",
    entityId: revisionId,
    metadata: metadata as never,
    ...(audit.ipAddress && { ipAddress: audit.ipAddress.slice(0, 45) }),
    ...(audit.userAgent && { userAgent: audit.userAgent.slice(0, 1024) }),
    ...(audit.requestId && { requestId: audit.requestId.slice(0, 128) }),
});

const parseIssuanceResult = (value: unknown): IssuanceResult => {
    const parsed = issuanceResultSchema.safeParse(value);
    if (!parsed.success) throw new AppError("Stored idempotency result is invalid", 500, "INTERNAL_SERVER_ERROR");
    return parsed.data;
};

const envelopeNotFound = () => new AppError("Envelope or revision not found", 404, "NOT_FOUND");
const staleConflict = (message = "Envelope configuration changed; reload before retrying") =>
    new AppError(message, 409, "CONFLICT");
const lifecycleConflict = (message: string) => new AppError(message, 409, "CONFLICT");

const encodeRevisionCursor = (record: { createdAt: Date; id: string }): string =>
    Buffer.from(JSON.stringify({
        version: 1,
        createdAt: record.createdAt.toISOString(),
        id: record.id,
    })).toString("base64url");

const decodeRevisionCursor = (value?: string): { createdAt: Date; id: string } | undefined => {
    if (!value) return undefined;
    try {
        const parsed = z.strictObject({
            version: z.literal(1),
            createdAt: z.iso.datetime(),
            id: z.uuid(),
        }).parse(JSON.parse(Buffer.from(value, "base64url").toString("utf8")));
        return { createdAt: new Date(parsed.createdAt), id: parsed.id };
    } catch {
        throw new AppError("Invalid or incompatible revision cursor", 400, "BAD_USER_INPUT");
    }
};
