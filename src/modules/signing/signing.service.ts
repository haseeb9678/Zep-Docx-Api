import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { draftSharingByRecipient, draftSharingGranted, draftSharingWithdrawn } from "./draft-sharing.js";

import { AppError } from "../../common/errors/app.error.js";
import { executeIdempotentOperation } from "../../common/idempotency/idempotency.service.js";
import { env } from "../../config/env.js";
import { prisma } from "../../infrastructure/database/prisma.js";
import { Prisma } from "../../generated/prisma/client.js";
import { getStorageProvider } from "../../infrastructure/storage/storage.service.js";
import { getRecipientAssetPrefix, signingAssetService } from "./signing-asset.service.js";
import { SIGNATURE_IMAGE_RENDERING_VERSION, signatureImageChecksum } from "./signature-image-checksum.js";
import { createCompletionAccessToken } from "../finalization/completion-link.js";
import { createInvitationSession, invitationExpiration } from "../revisions/revision.service.js";
import { documentEmailTarget } from "../revisions/local-document-email.js";
import { fieldConfig, isSignatureField, requiresRecipientValue, validOrdinaryValue, validateRecipientValues } from "./signing-field-values.js";
import type { SigningAssetScope } from "./signing-asset.service.js";
import { signingRepository } from "./signing.repository.js";
import type {
    SigningAssetUploadView,
    SigningContextView,
    SigningDocumentDownloadView,
    SigningFieldView,
    SigningPrincipal,
} from "./signing.types.js";
import {
    acceptConsentSchema,
    approveSigningSchema,
    confirmSigningAssetUploadSchema,
    createSignatureSchema,
    declineSigningSchema,
    exchangeSigningInvitationSchema,
    requestSigningAssetUploadSchema,
    saveSigningFieldsSchema,
    signingCredentialSchema,
    submitSigningSchema,
} from "./signing.validation.js";

const CONSENT = "SIGNING_CONSENT";
const SIGNATURE = "SIGNING_SIGNATURE";
const SAVE_FIELDS = "SIGNING_SAVE_FIELDS";
const SUBMIT = "SIGNING_SUBMIT";
const APPROVE = "SIGNING_APPROVE";
const DECLINE = "SIGNING_DECLINE";

const hash = (value: string): string =>
    createHash("sha256").update(value).digest("hex");

const signingError = (code: AppErrorCode, message: string, status = 400) =>
    new AppError(message, status, code);

type AppErrorCode =
    | "BAD_USER_INPUT"
    | "UNAUTHENTICATED"
    | "FORBIDDEN"
    | "NOT_FOUND"
    | "CONFLICT"
    | "TOO_MANY_REQUESTS"
    | "SERVICE_UNAVAILABLE"
    | "INTERNAL_SERVER_ERROR";

const resolvePrincipal = async (
    credential: unknown,
    allowCompletionReplay = false,
): Promise<SigningPrincipal> => {
    const value = signingCredentialSchema.parse(credential);
    const credentialHash = hash(value);
    const now = new Date();
    const session = await prisma.signingSession.findFirst({
        where: {
            credentialHash,
            OR: [
                { revokedAt: null, completedAt: null },
                ...(allowCompletionReplay ? [{ completedAt: { not: null } }] : []),
            ],
            credentialExpiresAt: { gt: now },
        },
        select: {
            id: true, envelopeId: true, envelopeRevisionId: true, revisionRecipientId: true, recipientId: true,
            revisionRecipient: { select: { id: true } },
        },
    });
    if (!session) throw signingError("UNAUTHENTICATED", "Signing session is invalid or expired", 401);
    if (!session.revisionRecipient || !session.recipientId) {
        throw signingError("FORBIDDEN", "Signing session is not bound to a revision recipient", 403);
    }
    return {
        signingSessionId: session.id,
        envelopeId: session.envelopeId,
        revisionId: session.envelopeRevisionId,
        revisionRecipientId: session.revisionRecipientId ?? session.revisionRecipient.id,
        recipientId: session.recipientId,
    };
};

export const signingService = {
    async exchangeInvitation(input: unknown, audit: AuditContext = {}) {
        const request = exchangeSigningInvitationSchema.parse(input);
        const tokenHash = hash(request.invitationToken);
        return prisma.$transaction(async (tx) => {
            const session = await tx.signingSession.findUnique({
                where: { tokenHash },
                include: {
                    revisionRecipient: true,
                    revision: {
                        include: { envelope: true },
                    },
                    recipient: true,
                },
            });
            if (!session) throw signingError("NOT_FOUND", "Signing invitation is invalid", 404);
            if (session.completedAt) throw signingError("CONFLICT", "Signing invitation was already completed", 409);
            if (session.revokedAt) throw signingError("CONFLICT", "Signing invitation was revoked", 409);
            if (session.expiresAt <= new Date()) throw signingError("CONFLICT", "Signing invitation has expired", 410);
            if (!session.revisionRecipient) throw signingError("FORBIDDEN", "Invitation recipient binding is missing", 403);
            const envelope = session.revision.envelope;
            if (envelope.currentRevisionId !== session.envelopeRevisionId) {
                throw signingError("CONFLICT", "Signing invitation belongs to a superseded revision", 409);
            }
            assertAgreementOpen(envelope);
            if (envelope.expiresAt && envelope.expiresAt <= new Date()) {
                throw signingError("CONFLICT", "The agreement has expired", 410);
            }
            if (session.revisionRecipient.status === "WAITING") {
                throw signingError("CONFLICT", "Waiting for signing order", 409);
            }
            if (!["ELIGIBLE", "INVITED", "VIEWED"].includes(session.revisionRecipient.status) || session.revisionRecipient.role === "CC") {
                throw signingError("CONFLICT", "Recipient is not eligible to sign", 409);
            }
            const credential = randomBytes(32).toString("base64url");
            const credentialHash = hash(credential);
            const ttl = new Date(Date.now() + env.SIGNING_SESSION_TTL_HOURS * 60 * 60 * 1000);
            const credentialExpiresAt = envelope.expiresAt && envelope.expiresAt < ttl
                ? envelope.expiresAt
                : ttl;
            const updated = await tx.signingSession.update({
                where: { id: session.id },
                data: {
                    credentialHash,
                    credentialExpiresAt,
                    lastAccessedAt: new Date(),
                },
            });
            await tx.revisionRecipient.update({
                where: { id: session.revisionRecipient.id },
                data: {
                    status: "VIEWED",
                    viewedAt: session.revisionRecipient.viewedAt ?? new Date(),
                },
            });
            await signingRepository.createAudit(tx, {
                envelopeId: session.envelopeId,
                envelopeRevisionId: session.envelopeRevisionId,
                actorRecipientId: session.recipientId,
                actorType: "RECIPIENT",
                eventType: "SIGNING_INVITATION_EXCHANGED",
                entityType: "SigningSession",
                entityId: session.id,
                metadata: { signingSessionId: session.id },
                ...(audit.ipAddress && { ipAddress: audit.ipAddress.slice(0, 45) }),
                ...(audit.userAgent && { userAgent: audit.userAgent.slice(0, 1024) }),
                ...(audit.requestId && { requestId: audit.requestId.slice(0, 128) }),
            });
            return {
                signingCredential: credential,
                credentialExpiresAt: updated.credentialExpiresAt?.toISOString(),
                revisionId: session.envelopeRevisionId,
                revisionRecipientId: session.revisionRecipient.id,
            };
        }, { maxWait: 5_000, timeout: 10_000 });
    },

    async getContext(credential: unknown): Promise<SigningContextView> {
        const principal = await resolvePrincipal(credential);
        return prisma.$transaction(async (tx) => {
            const session = await signingRepository.findSessionByCredential(tx, hash(signingCredentialSchema.parse(credential)));
            if (!session) throw signingError("UNAUTHENTICATED", "Signing session is invalid", 401);
            assertActiveSession(session, principal);
            const rr = session.revisionRecipient;
            if (!rr) throw signingError("FORBIDDEN", "Signing recipient binding is missing", 403);
            const snapshot = session.revision.snapshot as {
                title: string;
                document: { name: string; pageCount: number };
                fields: Array<Record<string, unknown>>;
            };
            const consent = await signingRepository.findConsent(
                tx,
                rr.id,
                session.envelopeRevisionId,
                env.SIGNING_CONSENT_POLICY_VERSION
            );
            const values = await signingRepository.findFieldValues(
                tx,
                session.envelopeRevisionId,
                session.recipientId,
                rr.id
            );
            const assignedFields = snapshot.fields.filter(
                (field) => field.recipientId === rr.recipientId
            );
            const progress = validateRecipientValues(assignedFields, values);
            const sender = session.revision.envelope.creator;
            const shareSavedDrafts = rr.role !== "CC" &&
                (await draftSharingByRecipient(tx, principal.envelopeId, principal.revisionId, principal.recipientId))
                    .get(principal.recipientId)?.enabled === true;
            return {
                revisionId: session.envelopeRevisionId,
                revisionNumber: session.revision.revisionNumber,
                title: snapshot.title,
                senderName: [sender?.firstName, sender?.lastName].filter(Boolean).join(" ") || null,
                recipient: {
                    name: rr.name,
                    email: rr.email,
                    role: rr.role,
                    status: rr.status,
                },
                document: {
                    name: snapshot.document.name,
                    pageCount: snapshot.document.pageCount,
                },
                consentRequired: true,
                consentAccepted: Boolean(consent),
                consentPolicyVersion: env.SIGNING_CONSENT_POLICY_VERSION,
                consentText: env.SIGNING_CONSENT_TEXT,
                shareSavedDrafts,
                permissions: {
                    canView: true,
                    canEditDraftFields: assignedFields.some(requiresRecipientValue),
                    canSubmit: rr.role === "SIGNER",
                    canDecline: rr.role !== "CC",
                    canApprove: rr.role === "APPROVER",
                },
                progress: {
                    requiredFields: progress.requiredFieldCount,
                    completedRequiredFields: progress.completedRequiredFieldCount,
                },
            };
        });
    },

    async getFields(credential: unknown): Promise<SigningFieldView[]> {
        const principal = await resolvePrincipal(credential);
        const fields = await prisma.$transaction(async (tx) => {
            const session = await signingRepository.findSessionByCredential(
                tx,
                hash(signingCredentialSchema.parse(credential))
            );
            if (!session?.revisionRecipient) throw signingError("UNAUTHENTICATED", "Signing session is invalid", 401);
            assertActiveSession(session, principal);
            const snapshot = session.revision.snapshot as { fields: Array<Record<string, unknown>> };
            const values = await signingRepository.findFieldValues(
                tx,
                principal.revisionId,
                principal.recipientId,
                principal.revisionRecipientId
            );
            const valueByField = new Map(values.map((value) => [value.fieldId, value]));
            const canShare = session.revision.envelope.shareSubmittedFields && await signingRepository.findConsent(
                tx, principal.revisionRecipientId, principal.revisionId, env.SIGNING_CONSENT_POLICY_VERSION
            );
            const submittedValues = canShare
                ? await signingRepository.findSharedSubmittedValues(tx, principal.revisionId, principal.recipientId)
                : [];
            const submittedByField = new Map(submittedValues.map((value) => [value.fieldId, value]));
            return snapshot.fields.flatMap((field) => {
                    const own = field.recipientId === principal.recipientId;
                    const submitted = submittedByField.get(String(field.id));
                    const shareBound = !own && !!submitted?.revisionRecipientId &&
                        submitted.recipientId === field.recipientId &&
                        submitted.revisionRecipient?.recipientId === field.recipientId;
                    const signature = isSignatureField(field);
                    const shared = shareBound && !signature && field.type !== "ATTACHMENT" &&
                        !submitted?.assetId && !submitted?.signatureArtifact &&
                        (typeof submitted?.value === "string" || typeof submitted?.value === "number" || typeof submitted?.value === "boolean");
                    const config = fieldConfig(field);
                    const selectedOption = shared && field.type === "DROPDOWN" && Array.isArray(config.options)
                        ? config.options.find((option) => isRecord(option) && option.value === submitted?.value)
                        : null;
                    const sharedValue = shared && field.type === "DROPDOWN"
                        ? isRecord(selectedOption) && typeof selectedOption.label === "string" ? selectedOption.label : null
                        : submitted?.value;
                    const prefilled = own && field.valueSource === "PREFILLED" ? fieldConfig(field).prefilledValue : null;
                    const value = own ? valueByField.get(String(field.id)) : undefined;
                    const candidate = own ? value?.signatureArtifact : shareBound && signature ? submitted?.signatureArtifact : null;
                    const actorRevisionRecipientId = own ? principal.revisionRecipientId : submitted?.revisionRecipientId;
                    const artifact = actorRevisionRecipientId && candidate?.envelopeRevisionId === principal.revisionId &&
                        candidate?.revisionRecipientId === actorRevisionRecipientId ? candidate : null;
                    const asset = artifact?.asset ?? null;
                    const expectedPurpose = field.type === "INITIALS" ? "INITIALS" : "SIGNATURE";
                    const hasVerifiedAsset = Boolean(
                        asset &&
                        asset.ownerId === null &&
                        asset.status === "READY" &&
                        asset.deletedAt === null &&
                        asset.verifiedAt &&
                        asset.checksum &&
                        asset.mimeType === "image/png" &&
                        asset.purpose === expectedPurpose &&
                        actorRevisionRecipientId &&
                        asset.objectKey.startsWith(getRecipientAssetPrefix(actorRevisionRecipientId))
                    );
                    const typedMark = artifact?.type === "TYPED" && !asset ? artifact.adoptedText : null;
                    if (!own && !hasVerifiedAsset && !typedMark && (!shared || sharedValue === null)) return [];
                    return [{
                        fieldId: String(field.id),
                        recipientId: String(field.recipientId),
                        assignedToViewer: own,
                        type: String(field.type),
                        label: typeof field.label === "string" ? field.label : null,
                        placeholder: own && typeof field.placeholder === "string" ? field.placeholder : null,
                        pageNumber: Number(field.pageNumber),
                        x: Number(field.x),
                        y: Number(field.y),
                        width: Number(field.width),
                        height: Number(field.height),
                        required: Boolean(field.required),
                        readOnly: !own || Boolean(field.readOnly),
                        valueSource: String(field.valueSource),
                        configuration: own ? field.configuration : null,
                        radioGroupId: typeof field.radioGroupId === "string" ? field.radioGroupId : null,
                        value: shared ? sharedValue : value?.value ?? prefilled ?? null,
                        status: !own || value?.status === "SUBMITTED" ? "SUBMITTED" as const : "DRAFT" as const,
                        signatureArtifactId: own ? artifact?.id ?? null : null,
                        signatureMethod: own ? artifact?.type ?? null : null,
                        signatureText: own ? artifact?.adoptedText ?? null : typedMark,
                        signatureStyleId: own ? artifact?.styleId ?? null : null,
                        signatureAsset: hasVerifiedAsset ? asset : null,
                    }];
                });
        });
        const assetUrls = new Map<string, string>();
        const storage = fields.some((field) => field.signatureAsset)
            ? getStorageProvider()
            : null;
        if (storage) {
            const uniqueAssets = new Map(
                fields.flatMap((field) => field.signatureAsset
                    ? [[field.signatureAsset.id, field.signatureAsset] as const]
                    : [])
            );
            await Promise.all([...uniqueAssets.values()].map(async (asset) => {
                const url = await storage.createPresignedDownloadUrl({
                    bucket: asset.bucket,
                    key: asset.objectKey,
                    filename: "signature.png",
                    mimeType: "image/png",
                    expiresInSeconds: Math.min(env.STORAGE_DOWNLOAD_URL_TTL_SECONDS, 300),
                });
                assetUrls.set(asset.id, url);
            }));
        }
        return fields.map(({ signatureAsset, ...field }) => ({
            ...field,
            signaturePreviewUrl: signatureAsset ? assetUrls.get(signatureAsset.id) ?? null : null,
        }));
    },

    async getDocumentDownloadUrl(
        credential: unknown,
        audit: AuditContext = {},
    ): Promise<SigningDocumentDownloadView> {
        const principal = await resolvePrincipal(credential);
        const session = await prisma.$transaction((tx) =>
            signingRepository.findSessionByCredential(tx, hash(signingCredentialSchema.parse(credential)))
        );
        if (!session?.revisionRecipient) {
            throw signingError("UNAUTHENTICATED", "Signing session is invalid", 401);
        }
        assertActiveSession(session, principal);

        const snapshot = session.revision.snapshot as {
            document?: {
                id: string;
                assetId: string;
                storageKey: string;
                checksum: string | null;
            } | null;
        };
        const document = snapshot.document;
        if (!document) throw signingError("NOT_FOUND", "Signing document is unavailable", 404);
        const asset = await signingRepository.findRevisionSourceAsset(document.assetId);
        if (
            !asset ||
            asset.mimeType !== "application/pdf" ||
            !asset.verifiedAt ||
            !asset.checksum ||
            asset.objectKey !== document.storageKey ||
            asset.checksum !== document.checksum
        ) {
            throw signingError("CONFLICT", "The issued document is no longer available", 409);
        }

        const expiresInSeconds = Math.min(env.STORAGE_DOWNLOAD_URL_TTL_SECONDS, 300);
        const downloadUrl = await getStorageProvider().createPresignedDownloadUrl({
            bucket: asset.bucket,
            key: asset.objectKey,
            filename: "agreement.pdf",
            mimeType: "application/pdf",
            expiresInSeconds,
        });
        await recordDocumentAccessAuthorizationOnce(principal, document.id, audit);
        return {
            downloadUrl,
            expiresAt: new Date(Date.now() + expiresInSeconds * 1000).toISOString(),
        };
    },

    async requestAssetUpload(
        input: unknown,
        audit: AuditContext = {},
    ): Promise<SigningAssetUploadView> {
        const request = requestSigningAssetUploadSchema.parse(input);
        const { principal, scope } = await getSigningAssetScope(
            request.signingCredential,
            request.fieldId,
        );
        return signingAssetService.requestUpload(scope, request.sizeBytes, audit);
    },

    async confirmAssetUpload(
        input: unknown,
        audit: AuditContext = {},
    ) {
        const request = confirmSigningAssetUploadSchema.parse(input);
        const { scope } = await getSigningAssetScope(
            request.signingCredential,
            request.fieldId,
        );
        return signingAssetService.confirmUpload(
            scope,
            request.assetId,
            request.fieldId,
            audit,
        );
    },

    async setDraftSharing(credential: unknown, share: unknown, audit: AuditContext = {}) {
        const value = signingCredentialSchema.parse(credential);
        const enabled = z.boolean().parse(share);
        const principal = await resolvePrincipal(value);
        return prisma.$transaction(async (tx) => {
            await lockSigningEnvelope(tx, principal.envelopeId);
            const session = await signingRepository.findSessionByCredential(tx, hash(value));
            if (!session?.revisionRecipient) throw signingError("UNAUTHENTICATED", "Signing session is invalid", 401);
            assertActiveSession(session, principal);
            if (session.revisionRecipient.role === "CC") {
                throw signingError("FORBIDDEN", "This recipient cannot share signing drafts", 403);
            }
            const sharing = await draftSharingByRecipient(tx, principal.envelopeId, principal.revisionId, principal.recipientId);
            const previous = sharing.get(principal.recipientId);
            if ((previous?.enabled === true) !== enabled) {
                // Keep serialized choices ordered even when transactions start in a different order.
                const createdAt = new Date(Math.max(Date.now(), (previous?.recordedAt.getTime() ?? 0) + 1));
                await signingRepository.createAudit(tx, {
                    envelopeId: principal.envelopeId,
                    envelopeRevisionId: principal.revisionId,
                    actorRecipientId: principal.recipientId,
                    actorType: "RECIPIENT",
                    eventType: enabled ? draftSharingGranted : draftSharingWithdrawn,
                    entityType: "RevisionRecipient",
                    entityId: principal.revisionRecipientId,
                    createdAt,
                    ipAddress: audit.ipAddress?.slice(0, 45),
                    userAgent: audit.userAgent?.slice(0, 1024),
                    requestId: audit.requestId?.slice(0, 128),
                });
            }
            return { shareSavedDrafts: enabled };
        });
    },

    async acceptConsent(input: unknown, audit: AuditContext = {}) {
        const request = acceptConsentSchema.parse(input);
        const principal = await resolvePrincipal(request.signingCredential);
        return prisma.$transaction(async (tx) => {
            await lockSigningEnvelope(tx, principal.envelopeId);
            const session = await signingRepository.findSessionByCredential(
                tx,
                hash(request.signingCredential)
            );
            if (!session?.revisionRecipient) throw signingError("UNAUTHENTICATED", "Signing session is invalid", 401);
            assertActiveSession(session, principal);
            const consentTextHash = hash(env.SIGNING_CONSENT_TEXT);
            const existing = await signingRepository.findConsent(
                tx,
                principal.revisionRecipientId,
                principal.revisionId,
                env.SIGNING_CONSENT_POLICY_VERSION
            );
            if (existing) {
                return {
                    accepted: true,
                    policyVersion: existing.policyVersion,
                    acceptedAt: existing.acceptedAt.toISOString(),
                    idempotentReplay: true,
                };
            }
            const consent = await tx.electronicConsent.create({
                data: {
                    envelopeId: principal.envelopeId,
                    envelopeRevisionId: principal.revisionId,
                    revisionRecipientId: principal.revisionRecipientId,
                    signingSessionId: principal.signingSessionId,
                    policyVersion: env.SIGNING_CONSENT_POLICY_VERSION,
                    consentTextHash,
                    ipAddress: audit.ipAddress?.slice(0, 45),
                    userAgent: audit.userAgent?.slice(0, 1024),
                },
            });
            await signingRepository.createAudit(tx, {
                envelopeId: principal.envelopeId,
                envelopeRevisionId: principal.revisionId,
                actorRecipientId: principal.recipientId,
                actorType: "RECIPIENT",
                eventType: "ELECTRONIC_CONSENT_ACCEPTED",
                entityType: "RevisionRecipient",
                entityId: principal.revisionRecipientId,
                metadata: {
                    consentPolicyVersion: env.SIGNING_CONSENT_POLICY_VERSION,
                    consentTextHash,
                    signingSessionId: principal.signingSessionId,
                },
            });
            return {
                accepted: true,
                policyVersion: consent.policyVersion,
                acceptedAt: consent.acceptedAt.toISOString(),
                idempotentReplay: false,
            };
        });
    },

    async createSignature(input: unknown, idempotencyKey: unknown, audit: AuditContext = {}) {
        const request = createSignatureSchema.parse(input);
        const principal = await resolvePrincipal(request.signingCredential);
        return executeIdempotentOperation({
            recipientActorId: principal.revisionRecipientId,
            operation: SIGNATURE,
            key: idempotencyKey,
            request: { ...request, signingCredential: "[restricted]" },
            parseResponse: (value) => z.object({
                artifactId: z.uuid(),
                checksum: z.string(),
                method: z.enum(["TYPED", "DRAWN", "UPLOADED"]),
            }).parse(value),
            execute: async (tx) => {
                const session = await signingRepository.findSessionByCredential(
                    tx,
                    hash(request.signingCredential)
                );
                if (!session?.revisionRecipient) throw signingError("UNAUTHENTICATED", "Signing session is invalid", 401);
                assertActiveSession(session, principal);
                await requireSigningConsent(tx, principal);
                const targetField = request.fieldId
                    ? await getWritableSignatureField(tx, session, principal, request.fieldId)
                    : null;
                let assetId: string | null = null;
                let checksum: string;
                const appearance = {
                    type: request.method,
                    adoptedText: request.adoptedText ?? null,
                    styleId: request.styleId ?? null,
                    renderingVersion: request.assetId ? SIGNATURE_IMAGE_RENDERING_VERSION : 1,
                };
                if (request.assetId) {
                    if (!targetField) {
                        throw signingError("BAD_USER_INPUT", "Signature image must be bound to a field", 400);
                    }
                    const asset = await signingRepository.findAsset(tx, request.assetId);
                    const expectedPurpose = targetField.type === "INITIALS" ? "INITIALS" : "SIGNATURE";
                    if (
                        !asset ||
                        asset.status !== "READY" ||
                        asset.deletedAt !== null ||
                        asset.ownerId !== null ||
                        asset.purpose !== expectedPurpose ||
                        !asset.checksum ||
                        !asset.verifiedAt ||
                        asset.mimeType !== "image/png" ||
                        !asset.objectKey.startsWith(getSigningSessionAssetPrefix(principal))
                    ) {
                        throw signingError("BAD_USER_INPUT", "Signature asset is invalid or unverified", 400);
                    }
                    assetId = asset.id;
                    checksum = signatureImageChecksum(appearance, { purpose: asset.purpose, checksum: asset.checksum });
                } else {
                    if (request.method !== "TYPED") {
                        throw signingError("BAD_USER_INPUT", "Drawn and uploaded signatures require a verified image", 400);
                    }
                    checksum = hash(JSON.stringify({
                        type: "TYPED",
                        text: request.adoptedText,
                        styleId: request.styleId,
                        renderingVersion: 1,
                    }));
                }
                const requestedArtifactId = randomUUID();
                const artifact = await tx.signatureArtifact.upsert({
                    where: {
                        revisionRecipientId_envelopeRevisionId_checksum: {
                            revisionRecipientId: principal.revisionRecipientId,
                            envelopeRevisionId: principal.revisionId,
                            checksum,
                        },
                    },
                    create: {
                        id: requestedArtifactId,
                        envelopeId: principal.envelopeId,
                        envelopeRevisionId: principal.revisionId,
                        revisionRecipientId: principal.revisionRecipientId,
                        ...appearance,
                        assetId,
                        checksum,
                    },
                    update: {},
                });
                if (artifact.type !== request.method) {
                    throw signingError("CONFLICT", "This signature image was already adopted using a different method", 409);
                }
                const created = artifact.id === requestedArtifactId;
                if (!created && request.assetId) {
                    if (!targetField || !artifact.assetId) {
                        throw signingError("CONFLICT", "The existing signature image is unavailable for this field", 409);
                    }
                    const existingAsset = await signingRepository.findAsset(tx, artifact.assetId);
                    const expectedPurpose = targetField.type === "INITIALS" ? "INITIALS" : "SIGNATURE";
                    if (
                        !existingAsset ||
                        existingAsset.status !== "READY" ||
                        existingAsset.ownerId !== null ||
                        existingAsset.purpose !== expectedPurpose ||
                        !existingAsset.checksum ||
                        signatureImageChecksum(artifact, { purpose: existingAsset.purpose, checksum: existingAsset.checksum }) !== artifact.checksum ||
                        !existingAsset.verifiedAt ||
                        existingAsset.deletedAt !== null ||
                        existingAsset.mimeType !== "image/png" ||
                        !existingAsset.objectKey.startsWith(getRecipientAssetPrefix(principal.revisionRecipientId))
                    ) {
                        throw signingError("CONFLICT", "The existing signature image is unavailable for this field", 409);
                    }
                }
                if (created) {
                    await signingRepository.createAudit(tx, {
                        envelopeId: principal.envelopeId,
                        envelopeRevisionId: principal.revisionId,
                        actorRecipientId: principal.recipientId,
                        actorType: "RECIPIENT",
                        eventType: "SIGNATURE_ADOPTED",
                        entityType: "SignatureArtifact",
                        entityId: artifact.id,
                        metadata: {
                            method: request.method,
                            checksum,
                            signingSessionId: principal.signingSessionId,
                        },
                    });
                }
                const response = {
                    artifactId: artifact.id,
                    checksum: artifact.checksum,
                    method: artifact.type,
                };
                return {
                    resourceId: artifact.id,
                    responseStatus: created ? 201 : 200,
                    responseBody: response,
                };
            },
        });
    },

    async saveFields(input: unknown, idempotencyKey: unknown) {
        const request = saveSigningFieldsSchema.parse(input);
        const principal = await resolvePrincipal(request.signingCredential);
        return executeIdempotentOperation({
            recipientActorId: principal.revisionRecipientId,
            operation: SAVE_FIELDS,
            key: idempotencyKey,
            request: { ...request, signingCredential: "[restricted]" },
            parseResponse: (value) => z.array(z.object({
                fieldId: z.uuid(),
                value: z.unknown().nullable(),
                status: z.enum(["DRAFT", "SUBMITTED"]),
            })).parse(value),
            execute: async (tx) => {
                await lockSigningEnvelope(tx, principal.envelopeId);
                const session = await signingRepository.findSessionByCredential(
                    tx,
                    hash(request.signingCredential)
                );
                if (!session?.revisionRecipient) throw signingError("UNAUTHENTICATED", "Signing session is invalid", 401);
                assertActiveSession(session, principal);
                const snapshot = session.revision.snapshot as { fields: Array<Record<string, unknown>> };
                const fieldMap = new Map(
                    snapshot.fields.map((field) => [String(field.id), field])
                );
                const consent = await signingRepository.findConsent(
                    tx,
                    principal.revisionRecipientId,
                    principal.revisionId,
                    env.SIGNING_CONSENT_POLICY_VERSION
                );
                if (!consent) throw signingError("BAD_USER_INPUT", "Electronic consent is required", 403);
                const touched = request.updates.map(({ fieldId }) => fieldId);
                const existingByField = new Map((await signingRepository.findFieldValueIdentities(tx, principal, touched))
                    .map((value) => [value.fieldId, value]));
                const artifactIds = [...new Set(request.updates.flatMap(({ signatureArtifactId }) => signatureArtifactId ? [signatureArtifactId] : []))];
                const artifacts = artifactIds.length
                    ? await signingRepository.findArtifacts(tx, artifactIds, principal.revisionId, principal.revisionRecipientId) : [];
                const artifactsById = new Map(artifacts.map((artifact) => [artifact.id, artifact]));
                const results: Array<{ fieldId: string; value: unknown | null; status: "DRAFT" | "SUBMITTED" }> = [];
                for (const update of request.updates) {
                    const field = fieldMap.get(update.fieldId);
                    if (!field) throw signingError("NOT_FOUND", "Issued field not found", 404);
                    if (field.recipientId !== principal.recipientId) {
                        throw signingError("FORBIDDEN", "Field is assigned to another recipient", 403);
                    }
                    if (!requiresRecipientValue(field)) {
                        throw signingError("BAD_USER_INPUT", "Read-only and system fields cannot be edited", 400);
                    }
                    let artifactId: string | null = null;
                    if (update.signatureArtifactId) {
                        if (!["SIGNATURE", "INITIALS"].includes(String(field.type))) {
                            throw signingError("BAD_USER_INPUT", "Signature artifact cannot be assigned to this field", 400);
                        }
                        const artifact = artifactsById.get(update.signatureArtifactId);
                        if (!artifact) throw signingError("NOT_FOUND", "Signature artifact is invalid or unauthorized", 404);
                        if (
                            artifact.assetId &&
                            (
                                !artifact.asset ||
                                artifact.asset.ownerId !== null ||
                                artifact.asset.status !== "READY" ||
                                artifact.asset.deletedAt !== null ||
                                !artifact.asset.verifiedAt ||
                                !artifact.asset.checksum ||
                                signatureImageChecksum(artifact, { purpose: artifact.asset.purpose, checksum: artifact.asset.checksum }) !== artifact.checksum ||
                                artifact.asset.purpose !== (field.type === "INITIALS" ? "INITIALS" : "SIGNATURE") ||
                                !artifact.asset.objectKey.startsWith(getRecipientAssetPrefix(principal.revisionRecipientId))
                            )
                        ) {
                            throw signingError("BAD_USER_INPUT", "Signature artifact does not match this field", 400);
                        }
                        artifactId = artifact.id;
                    }
                    if (update.value != null && (isSignatureField(field) || !validOrdinaryValue(field, update.value))) {
                        throw signingError("BAD_USER_INPUT", "A field value does not match the issued configuration", 400);
                    }
                    const existing = existingByField.get(update.fieldId);
                    if (existing?.status === "SUBMITTED") {
                        throw signingError("CONFLICT", "Submitted field value is immutable", 409);
                    }
                    const value = artifactId
                        ? null
                        : update.value ?? null;
                    const saved = existing
                        ? await tx.fieldValue.update({
                            where: { id: existing.id },
                            data: {
                                ...(value === null ? { value: Prisma.DbNull } : { value }),
                                signatureArtifactId: artifactId,
                                revisionRecipientId: principal.revisionRecipientId,
                            },
                        })
                        : await tx.fieldValue.create({
                            data: {
                                envelopeId: principal.envelopeId,
                                envelopeRevisionId: principal.revisionId,
                                revisionRecipientId: principal.revisionRecipientId,
                                fieldId: update.fieldId,
                                recipientId: principal.recipientId,
                                ...(value === null ? {} : { value }),
                                signatureArtifactId: artifactId,
                                status: "DRAFT",
                            },
                        });
                    results.push({
                        fieldId: update.fieldId,
                        value: saved.value,
                        status: "DRAFT",
                    });
                }
                return {
                    resourceId: principal.revisionRecipientId,
                    responseStatus: 200,
                    responseBody: results,
                };
            },
        });
    },

    async validateSubmission(credential: unknown) {
        const principal = await resolvePrincipal(credential);
        return prisma.$transaction(async (tx) => {
            const session = await signingRepository.findSessionByCredential(tx, hash(signingCredentialSchema.parse(credential)));
            if (!session?.revisionRecipient) throw signingError("UNAUTHENTICATED", "Signing session is invalid", 401);
            assertActiveSession(session, principal);
            const consent = await signingRepository.findConsent(tx, principal.revisionRecipientId, principal.revisionId, env.SIGNING_CONSENT_POLICY_VERSION);
            const snapshot = session.revision.snapshot as { fields: Array<Record<string, unknown>> };
            const fields = snapshot.fields.filter((field) => field.recipientId === principal.recipientId);
            const values = await signingRepository.findFieldValues(tx, principal.revisionId, principal.recipientId, principal.revisionRecipientId);
            const result = validateRecipientValues(fields, values);
            return consent ? result : {
                ...result,
                valid: false,
                errors: [{ code: "CONSENT_REQUIRED", message: "Electronic consent is required" }, ...result.errors],
            };
        });
    },

    submitSignature(input: unknown, idempotencyKey: unknown, audit: AuditContext = {}) {
        return completeRecipient(submitSigningSchema.parse(input), idempotencyKey, false, audit);
    },

    async approve(input: unknown, idempotencyKey: unknown, audit: AuditContext = {}) {
        const result = await completeRecipient(approveSigningSchema.parse(input), idempotencyKey, true, audit);
        return { ...result, approvedAt: result.completedAt };
    },

    async decline(input: unknown, idempotencyKey: unknown, audit: AuditContext = {}) {
        const request = declineSigningSchema.parse(input);
        const principal = await resolvePrincipal(request.signingCredential);
        return executeIdempotentOperation({
            recipientActorId: principal.revisionRecipientId,
            operation: DECLINE,
            key: idempotencyKey,
            request: { revisionId: request.revisionId, confirmDecline: true, reason: request.reason ?? null, signingCredential: "[restricted]" },
            parseResponse: (value) => z.object({
                envelopeId: z.uuid(),
                revisionId: z.uuid(),
                declinedAt: z.string(),
            }).parse(value),
            execute: async (tx) => {
                await lockSigningEnvelope(tx, principal.envelopeId);
                const session = await signingRepository.findSessionByCredential(tx, hash(request.signingCredential));
                if (!session || request.revisionId !== principal.revisionId) {
                    throw signingError("UNAUTHENTICATED", "Signing session is invalid", 401);
                }
                assertActiveSession(session, principal);
                const rr = session.revisionRecipient;
                if (!rr || rr.role === "CC") throw signingError("FORBIDDEN", "Recipient cannot decline this agreement", 403);
                const now = new Date();
                await tx.revisionRecipient.update({
                    where: { id: rr.id },
                    data: { status: "DECLINED", declinedAt: now },
                });
                await tx.revisionRecipient.updateMany({
                    where: {
                        envelopeRevisionId: principal.revisionId,
                        status: { notIn: ["COMPLETED", "DECLINED"] },
                    },
                    data: { status: "VOIDED", voidedAt: now },
                });
                await tx.envelope.update({
                    where: { id: principal.envelopeId },
                    data: { status: "DECLINED", voidedAt: null },
                });
                await tx.signingSession.updateMany({
                    where: { envelopeRevisionId: principal.revisionId, revokedAt: null },
                    data: { revokedAt: now },
                });
                await signingRepository.createAudit(tx, {
                    envelopeId: principal.envelopeId,
                    envelopeRevisionId: principal.revisionId,
                    actorRecipientId: principal.recipientId,
                    actorType: "RECIPIENT",
                    eventType: "RECIPIENT_DECLINED",
                    entityType: "RevisionRecipient",
                    entityId: rr.id,
                    metadata: { reason: request.reason ?? null, declinedAt: now.toISOString() },
                    ...(audit.ipAddress && { ipAddress: audit.ipAddress.slice(0, 45) }),
                    ...(audit.userAgent && { userAgent: audit.userAgent.slice(0, 1024) }),
                });
                const response = {
                    envelopeId: principal.envelopeId,
                    revisionId: principal.revisionId,
                    declinedAt: now.toISOString(),
                };
                return { resourceId: rr.id, responseStatus: 200, responseBody: response };
            },
        });
    },

    async endSession(credential: unknown) {
        const principal = await resolvePrincipal(credential);
        await prisma.signingSession.updateMany({
            where: { id: principal.signingSessionId, completedAt: null, revokedAt: null },
            data: { revokedAt: new Date() },
        });
        return { ended: true };
    },
};


function assertAgreementOpen(envelope: { status: string; expiresAt: Date | null }) {
    if (envelope.status === "VOIDED") throw signingError("CONFLICT", "The agreement was voided", 409);
    if (envelope.status === "DECLINED") throw signingError("CONFLICT", "The agreement was declined", 409);
    if (envelope.status === "COMPLETED" || envelope.status === "FINALIZING") {
        throw signingError("CONFLICT", "The agreement is already completed", 409);
    }
    if (envelope.status === "EXPIRED" || (envelope.expiresAt && envelope.expiresAt <= new Date())) {
        throw signingError("CONFLICT", "The agreement has expired", 410);
    }
}

async function lockSigningEnvelope(tx: Prisma.TransactionClient, envelopeId: string) {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "envelopes" WHERE "id" = ${envelopeId}::UUID AND "deleted_at" IS NULL FOR UPDATE
    `;
    if (locked.length !== 1) throw signingError("NOT_FOUND", "Envelope not found", 404);
}

async function completeRecipient(
    request: { signingCredential: string; revisionId: string },
    idempotencyKey: unknown,
    approval: boolean,
    audit: AuditContext = {},
) {
    const principal = await resolvePrincipal(request.signingCredential, true);
    const result = await executeIdempotentOperation({
        recipientActorId: principal.revisionRecipientId,
        operation: approval ? APPROVE : SUBMIT,
        dispatchEnvelopeId: principal.envelopeId,
        key: idempotencyKey,
        request: { revisionId: request.revisionId, ...(approval ? { confirmApproval: true } : { confirmSigningIntent: true }), signingCredential: "[restricted]" },
        parseResponse: (value) => z.object({
            envelopeId: z.uuid(),
            revisionId: z.uuid(),
            status: z.enum(["AWAITING_OTHER_RECIPIENTS", "FINALIZATION_READY"]).nullable().optional(),
            completedAt: z.string().optional(),
            approvedAt: z.string().optional(),
        }).transform((stored) => ({
            envelopeId: stored.envelopeId,
            revisionId: stored.revisionId,
            status: stored.status ?? null,
            completedAt: stored.completedAt ?? z.string().parse(stored.approvedAt),
        })).parse(value),
        execute: async (tx) => {
            await lockSigningEnvelope(tx, principal.envelopeId);
            const envelope = await tx.envelope.findUnique({
                where: { id: principal.envelopeId },
            });
            if (!envelope) throw signingError("NOT_FOUND", "Envelope not found", 404);
            if (envelope.currentRevisionId !== principal.revisionId || request.revisionId !== principal.revisionId) {
                throw signingError("CONFLICT", "Revision has been superseded", 409);
            }
            const session = await signingRepository.findSessionByCredential(tx, hash(request.signingCredential));
            if (!session?.revisionRecipient) throw signingError("UNAUTHENTICATED", "Signing session is invalid", 401);
            assertActiveSession(session, principal);
            const rr = session.revisionRecipient;
            if (rr.role !== (approval ? "APPROVER" : "SIGNER")) {
                throw signingError("FORBIDDEN", "This recipient cannot complete the requested action", 403);
            }
            const consent = await signingRepository.findConsent(
                tx,
                principal.revisionRecipientId,
                principal.revisionId,
                env.SIGNING_CONSENT_POLICY_VERSION
            );
            if (!consent) throw signingError("BAD_USER_INPUT", "Electronic consent is required", 403);
            const snapshot = session.revision.snapshot as { fields: Array<Record<string, unknown>> };
            const fields = snapshot.fields.filter((field) =>
                field.recipientId === principal.recipientId
            );
            const values = await signingRepository.findFieldValues(
                tx,
                principal.revisionId,
                principal.recipientId,
                principal.revisionRecipientId
            );
            const validation = validateRecipientValues(fields, values);
            if (!validation.valid) throw signingError("BAD_USER_INPUT", "Complete all invalid or missing fields before submitting", 400);
            const now = new Date();
            const dateSignedFields = fields.filter((field) =>
                field.type === "DATE_SIGNED"
            );
            for (const field of dateSignedFields) {
                await tx.fieldValue.upsert({
                    where: {
                        fieldId_recipientId_envelopeRevisionId: {
                            fieldId: String(field.id),
                            recipientId: principal.recipientId,
                            envelopeRevisionId: principal.revisionId,
                        },
                    },
                    create: {
                        envelopeId: principal.envelopeId,
                        fieldId: String(field.id),
                        recipientId: principal.recipientId,
                        revisionRecipientId: principal.revisionRecipientId,
                        envelopeRevisionId: principal.revisionId,
                        value: now.toISOString(),
                        status: "SUBMITTED",
                        submittedAt: now,
                    },
                    update: {},
                });
            }
            await tx.fieldValue.updateMany({
                where: {
                    envelopeRevisionId: principal.revisionId,
                    recipientId: principal.recipientId,
                    revisionRecipientId: principal.revisionRecipientId,
                    status: "DRAFT",
                },
                data: {
                    status: "SUBMITTED",
                    submittedAt: now,
                },
            });
            await tx.revisionRecipient.update({
                where: { id: principal.revisionRecipientId },
                data: {
                    status: "COMPLETED",
                    completedAt: now,
                },
            });
            await tx.signingSession.updateMany({
                where: {
                    envelopeRevisionId: principal.revisionId,
                    recipientId: principal.recipientId,
                    completedAt: null,
                    revokedAt: null,
                },
                data: { completedAt: now, revokedAt: now },
            });
            await signingRepository.createAudit(tx, {
                envelopeId: principal.envelopeId,
                envelopeRevisionId: principal.revisionId,
                actorRecipientId: principal.recipientId,
                actorType: "RECIPIENT",
                eventType: approval ? "RECIPIENT_APPROVED" : "RECIPIENT_SIGNED",
                entityType: "RevisionRecipient",
                entityId: principal.revisionRecipientId,
                metadata: { [approval ? "approvedAt" : "signedAt"]: now.toISOString() },
                ...auditData(audit),
            });

            const recipients = await signingRepository.findRevisionRecipients(
                tx,
                principal.revisionId
            );
            const requiredRecipients = recipients.filter((recipient) => recipient.role !== "CC");
            const allComplete = requiredRecipients.every((recipient) => recipient.status === "COMPLETED");
            const delivery = documentEmailTarget();
            await tx.outboxEvent.create({
                data: {
                    envelopeId: principal.envelopeId,
                    aggregateType: delivery.aggregateType,
                    aggregateId: principal.revisionId,
                    eventType: "RECIPIENT_ACTION_COMPLETED",
                    payload: { ...delivery.payload, revisionRecipientId: principal.revisionRecipientId },
                },
            });
            const status: "AWAITING_OTHER_RECIPIENTS" | "FINALIZATION_READY" = allComplete
                ? "FINALIZATION_READY"
                : "AWAITING_OTHER_RECIPIENTS";
            if (session.revision.envelope.signingMode === "SEQUENTIAL" && !allComplete) {
                const next = requiredRecipients
                    .filter((recipient) => recipient.status === "WAITING")
                    .sort((a, b) => a.signingOrder - b.signingOrder || a.id.localeCompare(b.id))[0];
                if (next) {
                    await createInvitationSession(tx, principal.envelopeId, principal.revisionId,
                        next.id, next.recipientId, invitationExpiration(envelope.expiresAt, now), now, "sequential");
                    await tx.revisionRecipient.update({
                        where: { id: next.id },
                        data: { status: "INVITED", invitedAt: now },
                    });
                    await signingRepository.createAudit(tx, {
                        envelopeId: principal.envelopeId,
                        envelopeRevisionId: principal.revisionId,
                        actorType: "SYSTEM",
                        eventType: "NEXT_RECIPIENT_ACTIVATED",
                        entityType: "RevisionRecipient",
                        entityId: next.id,
                        metadata: { signingOrder: next.signingOrder },
                    });
                }
            }
            const envelopeStatus = allComplete ? "FINALIZING" : "IN_PROGRESS";
            if (envelope.status !== envelopeStatus) {
                await tx.envelope.update({
                    where: { id: principal.envelopeId },
                    data: { status: envelopeStatus },
                });
            }
            if (allComplete) {
                await tx.pdfGenerationJob.upsert({
                    where: { envelopeRevisionId: principal.revisionId },
                    create: {
                        envelopeRevisionId: principal.revisionId,
                        envelopeId: principal.envelopeId,
                        status: "PENDING",
                        attempts: 0,
                    },
                    update: {},
                });
                await signingRepository.createAudit(tx, {
                    envelopeId: principal.envelopeId,
                    envelopeRevisionId: principal.revisionId,
                    actorType: "SYSTEM",
                    eventType: "SIGNING_COMPLETED",
                    entityType: "EnvelopeRevision",
                    entityId: principal.revisionId,
                    metadata: { finalizationRequested: true },
                });
            }
            const response = {
                envelopeId: principal.envelopeId,
                revisionId: principal.revisionId,
                status,
                completedAt: now.toISOString(),
            };
            return {
                resourceId: principal.revisionRecipientId,
                responseStatus: 200,
                responseBody: response,
            };
        },
    });
    const completionAccessToken = env.INVITATION_ENCRYPTION_KEY ? createCompletionAccessToken({
        envelopeId: result.envelopeId,
        revisionId: result.revisionId,
        targetType: "RECIPIENT",
        targetId: principal.revisionRecipientId,
        completedAt: new Date(result.completedAt),
    }).token : null;
    return { ...result, completionAccessToken };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

interface AuditContext {
    ipAddress?: string;
    userAgent?: string;
    requestId?: string;
}

type SigningSessionRecord = NonNullable<
    Awaited<ReturnType<typeof signingRepository.findSessionByCredential>>
>;

const assertActiveSession = (
    session: SigningSessionRecord,
    principal: SigningPrincipal,
): void => {
    const revisionRecipient = session.revisionRecipient;
    if (!revisionRecipient) {
        throw signingError("FORBIDDEN", "Signing recipient binding is missing", 403);
    }
    if (session.revision.envelope.currentRevisionId !== principal.revisionId) {
        throw signingError("CONFLICT", "Signing invitation belongs to a superseded revision", 409);
    }
    assertAgreementOpen(session.revision.envelope);
    if (revisionRecipient.status === "WAITING") throw signingError("CONFLICT", "Waiting for signing order", 409);
    if (!["ELIGIBLE", "INVITED", "VIEWED"].includes(revisionRecipient.status) || revisionRecipient.role === "CC") {
        throw signingError("CONFLICT", "Recipient is not eligible to sign", 409);
    }
};

const getWritableSignatureField = async (
    tx: Prisma.TransactionClient,
    session: SigningSessionRecord,
    principal: SigningPrincipal,
    fieldId: string,
): Promise<Record<string, unknown>> => {
    const snapshot = session.revision.snapshot as { fields: Array<Record<string, unknown>> };
    const field = snapshot.fields.find((item) => item.id === fieldId);
    if (!field) throw signingError("NOT_FOUND", "Issued field not found", 404);
    if (field.recipientId !== principal.recipientId) {
        throw signingError("FORBIDDEN", "Field is assigned to another recipient", 403);
    }
    if (!["SIGNATURE", "INITIALS"].includes(String(field.type))) {
        throw signingError("BAD_USER_INPUT", "The selected field does not accept a signature", 400);
    }
    if (field.readOnly || field.valueSource === "SYSTEM") {
        throw signingError("BAD_USER_INPUT", "Read-only fields cannot be signed", 400);
    }
    const existing = await tx.fieldValue.findFirst({
        where: {
            fieldId,
            recipientId: principal.recipientId,
            envelopeRevisionId: principal.revisionId,
        },
        select: { status: true },
    });
    if (existing?.status === "SUBMITTED") {
        throw signingError("CONFLICT", "Submitted signature fields are immutable", 409);
    }
    return field;
};

const requireSigningConsent = async (
    tx: Prisma.TransactionClient,
    principal: SigningPrincipal,
): Promise<void> => {
    const consent = await signingRepository.findConsent(
        tx,
        principal.revisionRecipientId,
        principal.revisionId,
        env.SIGNING_CONSENT_POLICY_VERSION,
    );
    if (!consent) throw signingError("BAD_USER_INPUT", "Electronic consent is required", 403);
};

const getSigningAssetScope = async (
    credential: unknown,
    fieldId: string,
): Promise<{ principal: SigningPrincipal; scope: SigningAssetScope }> => {
    const principal = await resolvePrincipal(credential);
    const session = await prisma.$transaction(async (tx) => {
        const active = await signingRepository.findSessionByCredential(
            tx,
            hash(signingCredentialSchema.parse(credential)),
        );
        if (!active?.revisionRecipient) {
            throw signingError("UNAUTHENTICATED", "Signing session is invalid", 401);
        }
        assertActiveSession(active, principal);
        await requireSigningConsent(tx, principal);
        const field = await getWritableSignatureField(tx, active, principal, fieldId);
        const purpose: SigningAssetScope["purpose"] =
            field.type === "INITIALS" ? "INITIALS" : "SIGNATURE";
        return { signingSessionId: active.id, purpose };
    });
    return {
        principal,
        scope: {
            envelopeId: principal.envelopeId,
            revisionId: principal.revisionId,
            revisionRecipientId: principal.revisionRecipientId,
            signingSessionId: session.signingSessionId,
            recipientId: principal.recipientId,
            purpose: session.purpose,
        },
    };
};

const getSigningSessionAssetPrefix = (principal: SigningPrincipal): string =>
    `${getRecipientAssetPrefix(principal.revisionRecipientId)}${principal.signingSessionId}/`;

const auditData = (audit: AuditContext) => ({
    ...(audit.ipAddress && { ipAddress: audit.ipAddress.slice(0, 45) }),
    ...(audit.userAgent && { userAgent: audit.userAgent.slice(0, 1024) }),
    ...(audit.requestId && { requestId: audit.requestId.slice(0, 128) }),
});

const recordDocumentAccessAuthorizationOnce = async (
    principal: SigningPrincipal,
    documentId: string,
    audit: AuditContext,
): Promise<void> => {
    await prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT "id"
            FROM "revision_recipients"
            WHERE "id" = ${principal.revisionRecipientId}::uuid
            FOR UPDATE
        `;
        if (locked.length !== 1) {
            throw signingError("FORBIDDEN", "Signing recipient binding is unavailable", 403);
        }
        const existing = await tx.auditEvent.findFirst({
            where: {
                envelopeRevisionId: principal.revisionId,
                actorRecipientId: principal.recipientId,
                eventType: "SIGNING_DOCUMENT_ACCESS_AUTHORIZED",
                entityType: "Document",
                entityId: documentId,
            },
            select: { id: true },
        });
        if (existing) return;
        await tx.auditEvent.create({
            data: {
                envelopeId: principal.envelopeId,
                envelopeRevisionId: principal.revisionId,
                actorRecipientId: principal.recipientId,
                actorType: "RECIPIENT",
                eventType: "SIGNING_DOCUMENT_ACCESS_AUTHORIZED",
                entityType: "Document",
                entityId: documentId,
                metadata: { revisionId: principal.revisionId },
                ...auditData(audit),
            },
        });
    });
};
