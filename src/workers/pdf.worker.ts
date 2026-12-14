import { randomUUID, createHash } from "node:crypto";
import { Readable } from "node:stream";
import { dispatchCommittedJobs } from "../common/jobs/job-dispatch.js";

import { prisma, disconnectDatabase } from "../infrastructure/database/prisma.js";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { getStorageProvider } from "../infrastructure/storage/storage.service.js";
import { renderSignedPdf, sha256Buffer } from "../modules/pdf/pdf-renderer.service.js";
import { renderAuditCertificate } from "../modules/audit-certificate/audit-certificate.service.js";
import { getRecipientAssetPrefix } from "../modules/signing/signing-asset.service.js";
import { SIGNATURE_IMAGE_RENDERING_VERSION, signatureImageChecksum } from "../modules/signing/signature-image-checksum.js";
import { fieldConfig, requiresRecipientValue } from "../modules/signing/signing-field-values.js";
import { pdfRetryDelayMs, shouldRetryPdfJob } from "../modules/finalization/pdf-job-policy.js";
import { recordAudit } from "../modules/activity/audit-events.js";

interface PdfJob {
    id: string;
    envelopeId: string;
    envelopeRevisionId: string;
    claimVersion: number;
    lockToken: string;
    attempts: number;
    maxAttempts: number;
}

interface SignedPdfCheckpoint {
    revisionId: string;
    bucket: string;
    objectKey: string;
    checksumSha256: string;
    sizeBytes: number;
    pageCount: number;
    signedDocumentId: string;
    generatedAt: string;
}

interface CertificateCheckpoint {
    revisionId: string;
    bucket: string;
    objectKey: string;
    checksumSha256: string;
    sizeBytes: number;
    pageCount: number;
    certificateId: string;
    generatedAt: string;
    signedPdfChecksum: string;
}

export const claimPdfJobBatch = async (limit = env.PDF_WORKER_CONCURRENT, jobId?: string) =>
    prisma.$transaction(async (tx) => {
        const lockToken = randomUUID();
        await tx.$executeRaw`
            UPDATE "pdf_generation_jobs"
            SET "status" = 'FAILED',
                "completed_at" = COALESCE("completed_at", CURRENT_TIMESTAMP),
                "last_error_code" = COALESCE("last_error_code", 'RETRY_LIMIT_EXCEEDED'),
                "last_error" = COALESCE("last_error", 'PDF generation exhausted its retry limit'),
                "lock_token" = NULL,
                "lock_expires_at" = NULL,
                "updated_at" = CURRENT_TIMESTAMP
            WHERE "attempts" >= "max_attempts"
              AND (${jobId ?? null}::UUID IS NULL OR "id" = ${jobId ?? null}::UUID)
              AND (
                  "status" = 'PENDING'
                  OR (
                      "status" = 'PROCESSING'
                      AND ("lock_expires_at" IS NULL OR "lock_expires_at" <= CURRENT_TIMESTAMP)
                  )
              )
        `;
        return tx.$queryRaw<PdfJob[]>`
            WITH candidates AS (
                SELECT "id"
                FROM "pdf_generation_jobs"
                WHERE (${jobId ?? null}::UUID IS NULL OR "id" = ${jobId ?? null}::UUID)
                  AND (("status" = 'PENDING'
                    AND "available_at" <= CURRENT_TIMESTAMP
                    AND "attempts" < "max_attempts")
                   OR ("status" = 'PROCESSING'
                    AND ("lock_expires_at" IS NULL
                    OR "lock_expires_at" <= CURRENT_TIMESTAMP)
                    AND "attempts" < "max_attempts"))
                ORDER BY "available_at", "created_at", "id"
                FOR UPDATE SKIP LOCKED
                LIMIT ${limit}
            )
            UPDATE "pdf_generation_jobs" job
            SET "status" = 'PROCESSING',
                "locked_at" = CURRENT_TIMESTAMP,
                "lock_expires_at" = CURRENT_TIMESTAMP + (${env.PDF_CLAIM_LEASE_SECONDS}::TEXT || ' seconds')::INTERVAL,
                "lock_token" = ${lockToken}::UUID,
                "claim_version" = "claim_version" + 1,
                "attempts" = "attempts" + 1,
                "processing_stage" = 'QUEUED',
                "started_at" = CURRENT_TIMESTAMP,
                "completed_at" = NULL,
                "updated_at" = CURRENT_TIMESTAMP
            FROM candidates
            WHERE job."id" = candidates."id"
            RETURNING job."id", job."envelope_id" AS "envelopeId",
                      job."envelope_revision_id" AS "envelopeRevisionId",
                      job."claim_version" AS "claimVersion",
                      job."lock_token" AS "lockToken",
                      job."attempts",
                      job."max_attempts" AS "maxAttempts"
        `;
    }, { maxWait: 5_000, timeout: 10_000 });

export const processPdfJob = async (job: PdfJob, budgetMs = Infinity): Promise<void> => {
    const stagedKeys: string[] = [];
    const signal = AbortSignal.timeout(Math.min(budgetMs, env.PDF_CLAIM_LEASE_SECONDS * 1000 - 1_000));
    const claim = {
        id: job.id,
        status: "PROCESSING" as const,
        lockToken: job.lockToken,
        claimVersion: job.claimVersion,
    };
    try {
        if (!env.STORAGE_ENABLED || !env.STORAGE_BUCKET) {
            throw classifiedError("STORAGE_NOT_CONFIGURED", "Object storage is not configured");
        }
        const owned = await prisma.pdfGenerationJob.findFirst({
            where: { ...claim, lockExpiresAt: { gt: new Date() } },
            select: { id: true, signedCheckpoint: true },
        });
        if (!owned) return;
        const signedCheckpoint = decodeSignedCheckpoint(owned.signedCheckpoint, job);
        const storage = getStorageProvider();
        const [existingSigned, existingCertificate] = await Promise.all([
            prisma.finalizationArtifact.findFirst({
                where: { envelopeId: job.envelopeId, envelopeRevisionId: job.envelopeRevisionId, artifactType: "SIGNED_PDF" },
                include: { asset: true },
            }),
            prisma.finalizationArtifact.findFirst({
                where: { envelopeId: job.envelopeId, envelopeRevisionId: job.envelopeRevisionId, artifactType: "AUDIT_CERTIFICATE" },
                include: { asset: true },
            }),
        ]);
        if (existingSigned || existingCertificate) {
            if (!existingSigned || !existingCertificate) {
                throw classifiedError(
                    "PUBLISHED_ARTIFACT_SET_INCOMPLETE",
                    "A published artifact set is incomplete and requires reconciliation",
                );
            }
            for (const [artifact, type] of [
                [existingSigned, "SIGNED_PDF"],
                [existingCertificate, "AUDIT_CERTIFICATE"],
            ] as const) {
                const { asset } = artifact;
                if (asset.status !== "READY" || asset.deletedAt || asset.purpose !== type ||
                    asset.mimeType !== artifact.mimeType || asset.sizeBytes !== artifact.sizeBytes ||
                    asset.checksum !== artifact.checksumSha256) {
                    throw classifiedError("PUBLISHED_ARTIFACT_INTEGRITY", "Published documents require storage reconciliation");
                }
                await verifyUploadedArtifact(
                    storage, asset.bucket, asset.objectKey, Number(artifact.sizeBytes), artifact.checksumSha256, signal,
                );
            }
            await prisma.$transaction(async (tx) => {
                const publishedAt = existingSigned.publishedAt;
                const completed = await tx.pdfGenerationJob.updateMany({
                    where: { ...claim, lockExpiresAt: { gt: new Date() } },
                    data: {
                        status: "COMPLETED",
                        processingStage: "PUBLISHED",
                        completedAt: publishedAt,
                        lockedAt: null,
                        lockExpiresAt: null,
                        lockToken: null,
                        lastError: null,
                        lastErrorCode: null,
                    },
                });
                if (completed.count !== 1) throw classifiedError("STALE_WORKER", "Stale worker fencing token");
                await tx.envelope.update({
                    where: { id: job.envelopeId },
                    data: { status: "COMPLETED", completedAt: publishedAt },
                });
            });
            return;
        }
        const data = await prisma.envelopeRevision.findFirst({
            where: { id: job.envelopeRevisionId, envelopeId: job.envelopeId },
            include: {
                envelope: {
                    select: {
                        creatorId: true,
                        currentRevisionId: true,
                        createdAt: true,
                        sentAt: true,
                        creator: { select: { firstName: true, lastName: true, email: true } },
                    },
                },
                recipients: true,
                fieldValues: {
                    where: { status: "SUBMITTED", submittedAt: { not: null } },
                    include: { signatureArtifact: { include: { asset: true } } },
                },
            },
        });
        if (!data) throw classifiedError("REVISION_NOT_FOUND", "Issued revision was not found");
        if (data.envelope.currentRevisionId !== data.id) {
            throw classifiedError("REVISION_SUPERSEDED", "Issued revision is no longer the current revision");
        }
        const requiredRecipients = data.recipients.filter(
            (recipient) => recipient.role !== "CC"
        );
        if (
            requiredRecipients.length === 0 ||
            requiredRecipients.some((recipient) => recipient.status !== "COMPLETED")
        ) {
            throw classifiedError("SIGNING_INCOMPLETE", "Required signing evidence is incomplete");
        }
        await updatePdfStage(job, "REVISION_VALIDATED", signal);

        const snapshot = data.snapshot as {
            document: {
                id: string;
                assetId: string;
                name: string;
                storageKey: string;
                checksum: string;
                pageCount: number;
            };
            fields: Array<{
                id: string;
                recipientId: string;
                type: string;
                pageNumber: number;
                x: number;
                y: number;
                width: number;
                height: number;
                required: boolean;
                readOnly: boolean;
                valueSource: string;
                configuration: unknown;
                radioGroupId: string | null;
                label: string | null;
            }>;
            title: string;
            signingMode: "SEQUENTIAL" | "PARALLEL";
        };
        if (!snapshot.document) throw classifiedError("SOURCE_ASSET_MISSING", "Revision source document is missing");
        const sourceAsset = await prisma.fileAsset.findFirst({
            where: {
                id: snapshot.document.assetId,
                status: "READY",
                purpose: "SOURCE_PDF",
                deletedAt: null,
            },
        });
        if (!sourceAsset || !sourceAsset.checksum) {
            throw classifiedError("SOURCE_ASSET_MISSING", "Verified source asset is unavailable");
        }
        if (sourceAsset.objectKey !== snapshot.document.storageKey) {
            throw classifiedError("SOURCE_INTEGRITY_FAILED", "Source storage key changed");
        }
        if (snapshot.document.checksum && snapshot.document.checksum !== sourceAsset.checksum) {
            throw classifiedError("SOURCE_INTEGRITY_FAILED", "Source checksum changed");
        }

        const source = await storage.getObjectStream({
            bucket: sourceAsset.bucket,
            key: sourceAsset.objectKey,
            signal,
        });
        if (source.contentLength > env.PDF_MAX_SOURCE_BYTES) {
            source.stream.destroy();
            throw classifiedError("SOURCE_TOO_LARGE", "Source PDF exceeds the configured limit");
        }
        const sourceBytes = await readStreamBounded(source.stream, env.PDF_MAX_SOURCE_BYTES);
        if (sourceBytes.length !== source.contentLength) {
            throw classifiedError("SOURCE_INTEGRITY_FAILED", "Source PDF size mismatch");
        }
        const sourceChecksum = sha256Buffer(sourceBytes);
        if (sourceAsset.checksum !== sourceChecksum) {
            throw classifiedError("SOURCE_INTEGRITY_FAILED", "Source PDF checksum mismatch");
        }

        const valueMap = new Map(data.fieldValues.map((value) => [value.fieldId, value]));
        const renderValues = [];
        const recipientById = new Map(requiredRecipients.map((recipient) => [recipient.recipientId, recipient.id]));
        const signatureImages = new Map<string, Buffer>();
        let signatureBytes = 0;
        for (const field of snapshot.fields) {
            const candidate = valueMap.get(field.id);
            const recipientScope = recipientById.get(field.recipientId);
            const submitted = candidate && recipientScope && candidate.recipientId === field.recipientId &&
                candidate.revisionRecipientId === recipientScope ? candidate : undefined;
            if (field.valueSource === "PREFILLED") {
                renderValues.push({ fieldId: field.id, value: fieldConfig(field).prefilledValue, status: "SUBMITTED" as const });
                continue;
            }
            if (field.required && requiresRecipientValue(field) && field.type !== "RADIO" && (!submitted || submitted.status !== "SUBMITTED")) {
                throw classifiedError("SIGNING_EVIDENCE_MISSING", "A required submitted field value is missing");
            }
            if (!submitted || submitted.status !== "SUBMITTED") continue;
            let signatureArtifact:
                | {
                    id: string;
                    type: "TYPED" | "DRAWN" | "UPLOADED";
                    adoptedText: string | null;
                    styleId: string | null;
                    renderingVersion: number;
                    assetBytes: Buffer | null;
                    mimeType: string | null;
                }
                | undefined;
            if (field.type === "SIGNATURE" || field.type === "INITIALS") {
                if (!submitted.signatureArtifactId) {
                    if (!field.required) continue;
                    throw classifiedError("SIGNATURE_ARTIFACT_MISSING", "Signature artifact is missing");
                }
                const artifact = submitted.signatureArtifact;
                if (!artifact || artifact.envelopeRevisionId !== data.id || artifact.revisionRecipientId !== recipientScope) throw classifiedError("SIGNATURE_ARTIFACT_INVALID", "Signature artifact is unauthorized");
                if (!artifact.assetId && artifact.renderingVersion >= SIGNATURE_IMAGE_RENDERING_VERSION) {
                    throw classifiedError("SIGNATURE_ARTIFACT_INVALID", "Signature appearance image is missing");
                }
                let assetBytes: Buffer | null = null;
                let mimeType: string | null = null;
                if (artifact.assetId) {
                    const asset = artifact.asset;
                    if (
                        !asset ||
                        asset.ownerId !== null ||
                        asset.status !== "READY" ||
                        asset.deletedAt !== null ||
                        !recipientScope ||
                        !asset.objectKey.startsWith(getRecipientAssetPrefix(recipientScope)) ||
                        !asset.verifiedAt ||
                        asset.purpose !== (field.type === "INITIALS" ? "INITIALS" : "SIGNATURE") ||
                        asset.mimeType !== "image/png"
                    ) {
                        throw classifiedError("SIGNATURE_ARTIFACT_INVALID", "Signature artifact failed integrity validation");
                    }
                    if (!asset.checksum || signatureImageChecksum(artifact, { purpose: asset.purpose, checksum: asset.checksum }) !== artifact.checksum) {
                        throw classifiedError("SIGNATURE_ARTIFACT_INVALID", "Signature artifact metadata checksum mismatch");
                    }
                    assetBytes = signatureImages.get(asset.id) ?? null;
                    if (!assetBytes) {
                        if (asset.sizeBytes > 5n * 1024n * 1024n || BigInt(signatureBytes) + asset.sizeBytes > BigInt(env.PDF_MAX_OUTPUT_BYTES)) {
                            throw classifiedError("SIGNATURE_IMAGES_TOO_LARGE", "Signature images exceed the rendering memory budget");
                        }
                        const downloaded = await storage.getObjectStream({ bucket: asset.bucket, key: asset.objectKey, signal });
                        assetBytes = await readStreamBounded(downloaded.stream, 5 * 1024 * 1024);
                        if (BigInt(assetBytes.length) !== asset.sizeBytes || sha256Buffer(assetBytes) !== asset.checksum) {
                            throw classifiedError("SIGNATURE_ARTIFACT_INVALID", "Stored signature image size or checksum mismatch");
                        }
                        signatureImages.set(asset.id, assetBytes);
                        signatureBytes += assetBytes.length;
                    }
                    mimeType = asset.mimeType;
                }
                signatureArtifact = {
                    id: artifact.id,
                    type: artifact.type,
                    adoptedText: artifact.adoptedText,
                    styleId: artifact.styleId,
                    renderingVersion: artifact.renderingVersion,
                    assetBytes,
                    mimeType,
                };
            }
            renderValues.push({
                fieldId: field.id,
                value: submitted.value,
                status: "SUBMITTED" as const,
                ...(signatureArtifact && { signatureArtifact }),
            });
        }

        const consents = await prisma.electronicConsent.findMany({
            where: { envelopeRevisionId: data.id },
            include: { revisionRecipient: true },
        });
        const consentRecipients = new Set(consents.map((consent) => consent.revisionRecipientId));
        if (requiredRecipients.some(({ id }) => !consentRecipients.has(id))) {
            throw classifiedError("CONSENT_EVIDENCE_MISSING", "Required consent evidence is missing");
        }
        await updatePdfStage(job, "ASSETS_LOADED", signal);

        const attemptId = randomUUID();
        const baseKey = `artifacts/envelopes/${data.envelopeId}/revisions/${data.id}/attempts/${attemptId}`;
        let currentCheckpoint = signedCheckpoint;
        let signed: { bytes: Uint8Array; checksumSha256: string; pageCount: number } | null = null;
        let signedKey: string | null = null;
        if (currentCheckpoint) {
            const restored = await loadSignedCheckpoint(storage, currentCheckpoint, signal);
            if (restored) {
                signed = restored;
                signedKey = currentCheckpoint.objectKey;
                await updatePdfStage(job, "SIGNED_PDF_RENDERED", signal, currentCheckpoint);
            } else {
                currentCheckpoint = null;
            }
        }
        if (!currentCheckpoint) {
            signed = await renderSignedPdf(
                sourceBytes,
                snapshot.fields,
                renderValues,
                env.PDF_MAX_PAGES,
            );
            if (signed.bytes.length > env.PDF_MAX_OUTPUT_BYTES) {
                throw classifiedError("OUTPUT_TOO_LARGE", "Generated signed PDF exceeds the configured limit");
            }
            signedKey = `${baseKey}/signed.pdf`;
            const checkpoint: SignedPdfCheckpoint = {
                revisionId: data.id,
                bucket: env.STORAGE_BUCKET,
                objectKey: signedKey,
                checksumSha256: signed.checksumSha256,
                sizeBytes: signed.bytes.length,
                pageCount: signed.pageCount,
                signedDocumentId: randomUUID(),
                generatedAt: new Date().toISOString(),
            };
            await updatePdfStage(job, "SIGNED_PDF_RENDERED", signal, checkpoint);
            stagedKeys.push(signedKey);
            await storage.uploadStream({
                bucket: checkpoint.bucket,
                signal,
                key: signedKey,
                body: Readable.from([signed.bytes], { objectMode: false }),
                contentLength: signed.bytes.length,
                contentType: "application/pdf",
                metadata: {
                    envelopeId: data.envelopeId,
                    revisionId: data.id,
                    artifactType: "SIGNED_PDF",
                    checksumSha256: signed.checksumSha256,
                },
            });
            await verifyUploadedArtifact(
                storage, checkpoint.bucket, signedKey, signed.bytes.length, signed.checksumSha256, signal,
            );
            currentCheckpoint = checkpoint;
        }
        if (!signed || !signedKey || !currentCheckpoint) {
            throw classifiedError("SIGNED_CHECKPOINT_INVALID", "Signed document could not be verified");
        }

        const completedAt = requiredRecipients
            .map((recipient) => recipient.completedAt)
            .filter((value): value is Date => value !== null)
            .sort((a, b) => b.getTime() - a.getTime())[0]
            ?? new Date();
        const signedDocumentId = currentCheckpoint.signedDocumentId;
        const relevantAuditEvents = [
            "ENVELOPE_CREATED",
            "ENVELOPE_CREATED_FROM_TEMPLATE",
            "FILE_UPLOAD_CONFIRMED",
            "DOCUMENT_ADDED",
            "ENVELOPE_SENT",
            "ENVELOPE_REISSUED",
            "SIGNING_INVITATION_ACCEPTED",
            "SIGNING_INVITATION_EXCHANGED",
            "SIGNING_DOCUMENT_ACCESS_AUTHORIZED",
            "ELECTRONIC_CONSENT_ACCEPTED",
            "RECIPIENT_SIGNED",
            "RECIPIENT_APPROVED",
            "RECIPIENT_DECLINED",
            "NEXT_RECIPIENT_ACTIVATED",
            "SIGNING_COMPLETED",
            "ENVELOPE_VOIDED",
            "ENVELOPE_EXPIRED",
        ] as const;
        const auditEvents = await prisma.auditEvent.findMany({
            where: {
                envelopeId: data.envelopeId,
                eventType: { in: [...relevantAuditEvents] },
                OR: [
                    { envelopeRevisionId: data.id },
                    {
                        envelopeRevisionId: null,
                        eventType: { in: ["ENVELOPE_CREATED", "ENVELOPE_CREATED_FROM_TEMPLATE", "FILE_UPLOAD_CONFIRMED", "DOCUMENT_ADDED"] },
                    },
                ],
            },
            select: {
                eventType: true,
                createdAt: true,
                actorType: true,
                actorUser: { select: { firstName: true, lastName: true } },
                actorRecipient: { select: { name: true } },
                actorRecipientId: true,
                ipAddress: true,
            },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            take: env.PDF_MAX_PAGES * 18 + 1,
        });
        if (auditEvents.length > env.PDF_MAX_PAGES * 18) {
            throw classifiedError("AUDIT_HISTORY_TOO_LARGE", "Audit history exceeds the configured certificate page limit");
        }
        const signingEventsByRecipient = new Map<string, typeof auditEvents>();
        for (const event of auditEvents) {
            if (!event.actorRecipientId) continue;
            const existingEvents = signingEventsByRecipient.get(event.actorRecipientId) ?? [];
            existingEvents.push(event);
            signingEventsByRecipient.set(event.actorRecipientId, existingEvents);
        }
        const savedCertificateCheckpoint = decodeCertificateCheckpoint(
            owned.signedCheckpoint, job, currentCheckpoint,
        );
        let currentCertificateCheckpoint: CertificateCheckpoint | null = null;
        let audit: { bytes: Uint8Array; checksumSha256: string; pageCount: number } | null = null;
        if (savedCertificateCheckpoint) {
            const restored = await loadArtifactCheckpoint(storage, savedCertificateCheckpoint, signal);
            if (restored) {
                audit = {
                    bytes: restored,
                    checksumSha256: savedCertificateCheckpoint.checksumSha256,
                    pageCount: savedCertificateCheckpoint.pageCount,
                };
                currentCertificateCheckpoint = savedCertificateCheckpoint;
                await updatePdfStage(
                    job, "CERTIFICATE_RENDERED", signal, currentCheckpoint, currentCertificateCheckpoint,
                );
            }
        }
        if (!currentCertificateCheckpoint) {
            const certificateId = randomUUID();
            const generatedAt = new Date();
            audit = await renderAuditCertificate({
                envelopeId: data.envelopeId,
                revisionId: data.id,
                revisionNumber: data.revisionNumber,
                title: snapshot.title,
                documentName: snapshot.document.name,
                sourceChecksum,
                signedPdfChecksum: signed.checksumSha256,
                signingMode: snapshot.signingMode,
                issuedAt: data.issuedAt.toISOString(),
                completedAt: completedAt.toISOString(),
                renderingVersion: 1,
                generatedAt: generatedAt.toISOString(),
                signedPdfGeneratedAt: currentCheckpoint.generatedAt,
                certificateId,
                signedDocumentId,
                creatorName: [data.envelope.creator.firstName, data.envelope.creator.lastName].filter(Boolean).join(" "),
                creatorEmail: data.envelope.creator.email,
                createdAt: data.envelope.createdAt.toISOString(),
                sentAt: data.envelope.sentAt?.toISOString() ?? null,
                originalChecksum: sourceAsset.checksum,
                recipients: data.recipients.map((recipient) => ({
                    name: recipient.name,
                    email: recipient.email,
                    role: recipient.role,
                    signingOrder: recipient.signingOrder,
                    status: recipient.status,
                    viewedAt: recipient.viewedAt?.toISOString() ?? null,
                    completedAt: recipient.completedAt?.toISOString() ?? null,
                    ipAddress: signingEventsByRecipient.get(recipient.recipientId)
                        ?.find((event) => event.eventType === "RECIPIENT_SIGNED" || event.eventType === "RECIPIENT_APPROVED")
                        ?.ipAddress ?? null,
                    authenticationMethod: signingEventsByRecipient.get(recipient.recipientId)
                        ?.some((event) => event.eventType === "SIGNING_INVITATION_EXCHANGED")
                        ? "Invitation link (service event recorded)"
                        : null,
                    signatureMethods: [...new Set(data.fieldValues
                        .filter((value) => value.revisionRecipientId === recipient.id && value.signatureArtifact)
                        .flatMap((value): string[] => {
                            switch (value.signatureArtifact?.type) {
                                case "TYPED": return ["Typed signature"];
                                case "DRAWN": return ["Drawn signature"];
                                case "UPLOADED": return ["Uploaded signature"];
                                default: return [];
                            }
                        }))],
                })),
                consents: consents.map((consent) => ({
                    recipientName: consent.revisionRecipient.name,
                    policyVersion: consent.policyVersion,
                    consentTextHash: consent.consentTextHash,
                    acceptedAt: consent.acceptedAt.toISOString(),
                })),
                auditTimeline: auditEvents.map((event) => ({
                    eventType: event.eventType,
                    createdAt: event.createdAt.toISOString(),
                    actorName: event.actorRecipient?.name ?? (
                        [event.actorUser?.firstName, event.actorUser?.lastName].filter(Boolean).join(" ") ||
                        (event.actorType === "SYSTEM" ? "Signing service" : null)
                    ),
                    actorType: event.actorType,
                    ipAddress: event.ipAddress,
                })),
            });
            if (audit.bytes.length > env.PDF_MAX_OUTPUT_BYTES) {
                throw classifiedError("OUTPUT_TOO_LARGE", "Generated certificate exceeds the configured limit");
            }
            if (audit.pageCount > env.PDF_MAX_PAGES) {
                throw classifiedError("AUDIT_HISTORY_TOO_LARGE", "Certificate exceeds the configured page limit");
            }
            const certificateKey = `${baseKey}/audit-certificate.pdf`;
            currentCertificateCheckpoint = {
                revisionId: data.id,
                bucket: env.STORAGE_BUCKET,
                objectKey: certificateKey,
                checksumSha256: audit.checksumSha256,
                sizeBytes: audit.bytes.length,
                pageCount: audit.pageCount,
                certificateId,
                generatedAt: generatedAt.toISOString(),
                signedPdfChecksum: signed.checksumSha256,
            };
            await updatePdfStage(
                job, "CERTIFICATE_RENDERED", signal, currentCheckpoint, currentCertificateCheckpoint,
            );
            stagedKeys.push(certificateKey);
            await storage.uploadStream({
                bucket: currentCertificateCheckpoint.bucket,
                signal,
                key: certificateKey,
                body: Readable.from([audit.bytes], { objectMode: false }),
                contentLength: audit.bytes.length,
                contentType: "application/pdf",
                metadata: {
                    envelopeId: data.envelopeId,
                    revisionId: data.id,
                    artifactType: "AUDIT_CERTIFICATE",
                    checksumSha256: audit.checksumSha256,
                },
            });
            await verifyUploadedArtifact(
                storage, currentCertificateCheckpoint.bucket, certificateKey,
                audit.bytes.length, audit.checksumSha256, signal,
            );
        }
        if (!audit || !currentCertificateCheckpoint) {
            throw classifiedError("CERTIFICATE_CHECKPOINT_INVALID", "Audit certificate could not be verified");
        }
        const certificateId = currentCertificateCheckpoint.certificateId;
        const certificateKey = currentCertificateCheckpoint.objectKey;
        await updatePdfStage(job, "ARTIFACTS_UPLOADED", signal);
        await verifyUploadedArtifact(storage, currentCheckpoint.bucket, signedKey, signed.bytes.length, signed.checksumSha256, signal);
        await verifyUploadedArtifact(storage, currentCertificateCheckpoint.bucket, certificateKey, audit.bytes.length, audit.checksumSha256, signal);
        await updatePdfStage(job, "ARTIFACTS_VERIFIED", signal);

        await prisma.$transaction(async (tx) => {
            const locked = await tx.$queryRaw<Array<{ id: string }>>`
                SELECT "id" FROM "envelopes" WHERE "id" = ${data.envelopeId}::UUID
                    AND "current_revision_id" = ${data.id}::UUID AND "deleted_at" IS NULL
                    AND "status" IN ('FINALIZING', 'COMPLETED') FOR UPDATE
            `;
            if (locked.length !== 1) throw classifiedError("REVISION_SUPERSEDED", "Revision changed before publication");
            const publishedAt = new Date();
            const winner = await tx.pdfGenerationJob.updateMany({
                where: { ...claim, lockExpiresAt: { gt: publishedAt } },
                data: { status: "COMPLETED", processingStage: "PUBLISHED", completedAt: publishedAt, lockedAt: null, lockExpiresAt: null,
                    lockToken: null, lastError: null, lastErrorCode: null },
            });
            if (winner.count !== 1) throw classifiedError("STALE_WORKER", "Stale worker fencing token");

            const signedAsset = await tx.fileAsset.create({
                data: {
                    id: signedDocumentId,
                    ownerId: data.envelope.creatorId,
                    provider: env.STORAGE_PROVIDER,
                    bucket: currentCheckpoint.bucket,
                    objectKey: signedKey,
                    originalFilename: `${snapshot.document.name.replace(/\.pdf$/i, "").slice(0, 232)}-signed.pdf`,
                    mimeType: "application/pdf",
                    sizeBytes: BigInt(signed.bytes.length),
                    purpose: "SIGNED_PDF",
                    status: "READY",
                    checksum: signed.checksumSha256,
                    verifiedAt: new Date(),
                    pdfPageCount: signed.pageCount,
                },
            });
            const certificateAsset = await tx.fileAsset.create({
                data: {
                    id: certificateId,
                    ownerId: data.envelope.creatorId,
                    provider: env.STORAGE_PROVIDER,
                    bucket: currentCertificateCheckpoint.bucket,
                    objectKey: certificateKey,
                    originalFilename: `${snapshot.document.name.replace(/\.pdf$/i, "").slice(0, 232)}-audit-certificate.pdf`,
                    mimeType: "application/pdf",
                    sizeBytes: BigInt(audit.bytes.length),
                    purpose: "AUDIT_CERTIFICATE",
                    status: "READY",
                    checksum: audit.checksumSha256,
                    verifiedAt: new Date(),
                    pdfPageCount: audit.pageCount,
                },
            });
            await tx.signedDocument.create({
                data: { envelopeId: data.envelopeId, jobId: job.id, documentId: snapshot.document.id, assetId: signedAsset.id },
            });
            await tx.finalizationArtifact.createMany({
                data: [signedAsset, certificateAsset].map((asset, index) => ({
                    envelopeId: data.envelopeId,
                    envelopeRevisionId: data.id,
                    jobId: job.id,
                    assetId: asset.id,
                    artifactType: index === 0 ? "SIGNED_PDF" as const : "AUDIT_CERTIFICATE" as const,
                    filename: asset.originalFilename,
                    mimeType: asset.mimeType,
                    sizeBytes: asset.sizeBytes,
                    pageCount: asset.pdfPageCount,
                    checksumSha256: index === 0 ? signed.checksumSha256 : audit.checksumSha256,
                    renderingVersion: 1,
                    publishedAt,
                })),
            });
            await tx.envelope.update({
                where: { id: data.envelopeId },
                data: { status: "COMPLETED", completedAt: publishedAt },
            });
            await tx.auditEvent.create({
                data: {
                    envelopeId: data.envelopeId,
                    envelopeRevisionId: data.id,
                    actorType: "SYSTEM",
                    eventType: "SIGNED_DOCUMENT_PUBLISHED",
                    entityType: "FinalizationArtifact",
                    entityId: signedAsset.id,
                    metadata: {
                        checksumSha256: signed.checksumSha256,
                        pageCount: signed.pageCount,
                    },
                },
            });
            await tx.auditEvent.create({
                data: {
                    envelopeId: data.envelopeId,
                    envelopeRevisionId: data.id,
                    actorType: "SYSTEM",
                    eventType: "AUDIT_CERTIFICATE_PUBLISHED",
                    entityType: "FinalizationArtifact",
                    entityId: certificateAsset.id,
                    metadata: {
                        checksumSha256: audit.checksumSha256,
                        pageCount: audit.pageCount,
                    },
                },
            });
            await tx.outboxEvent.create({
                data: {
                    envelopeId: data.envelopeId,
                    eventType: "ENVELOPE_FINALIZED",
                    aggregateType: "EnvelopeRevision",
                    aggregateId: data.id,
                    payload: {
                        revisionId: data.id,
                        envelopeId: data.envelopeId,
                    },
                    status: "PENDING",
                    attempts: 0,
                    availableAt: publishedAt,
                },
            });
        }, { maxWait: 5_000, timeout: 20_000 });
        await dispatchCommittedJobs({ envelopeId: job.envelopeId });
    } catch (error) {
        if (stagedKeys.length && env.STORAGE_BUCKET) {
            try {
                // A lost commit acknowledgement is possible. Delete only objects this attempt owns with no DB reference.
                const bucket = env.STORAGE_BUCKET;
                const checkpointOwner = await prisma.pdfGenerationJob.findFirst({
                    where: { id: job.id },
                    select: { signedCheckpoint: true },
                });
                const signedCheckpoint = decodeSignedCheckpoint(checkpointOwner?.signedCheckpoint, job);
                const certificateCheckpoint = decodeCertificateCheckpoint(
                    checkpointOwner?.signedCheckpoint, job, signedCheckpoint,
                );
                const preservedKeys = new Set(
                    [signedCheckpoint?.objectKey, certificateCheckpoint?.objectKey]
                        .filter((key): key is string => key !== undefined),
                );
                const referenced = await prisma.fileAsset.findMany({ where: { bucket, objectKey: { in: stagedKeys } }, select: { objectKey: true } });
                const publishedKeys = new Set(referenced.map(({ objectKey }) => objectKey));
                await Promise.allSettled(stagedKeys.filter((key) =>
                    !publishedKeys.has(key) && !preservedKeys.has(key)
                ).map((key) =>
                    getStorageProvider().deleteObject({ bucket, key, signal: AbortSignal.timeout(5_000) })
                ));
            } catch {
                logger.warn({ jobId: job.id }, "Could not verify PDF attempt cleanup");
            }
        }
        await failPdfJob(job, error);
    }
};

const failPdfJob = async (job: PdfJob, error: unknown): Promise<void> => {
    const classified = error instanceof ClassifiedFinalizationError
        ? error
        : classifiedError("PDF_GENERATION_FAILED", "PDF finalization temporarily failed", false);
    const shouldRetry = shouldRetryPdfJob({
        permanent: classified.permanent,
        attempts: job.attempts,
        maxAttempts: job.maxAttempts,
    });
    logger.warn({
        jobId: job.id,
        errorCode: classified.code,
        failureReason: classified.message,
        errorName: error instanceof Error ? error.name : "UnknownError",
        retrying: shouldRetry,
    }, "PDF generation attempt failed");
    const where = {
        id: job.id, status: "PROCESSING" as const, lockToken: job.lockToken,
        claimVersion: job.claimVersion, lockExpiresAt: { gt: new Date() },
    };
    const failure = { lastErrorCode: classified.code, lastError: classified.message, lockToken: null, lockExpiresAt: null };
    if (shouldRetry) {
        await prisma.pdfGenerationJob.updateMany({
            where, data: { ...failure, status: "PENDING", lockedAt: null, availableAt: new Date(Date.now() + pdfRetryDelayMs(job.attempts)) },
        });
        return;
    }
    await prisma.$transaction(async (tx) => {
        const changed = await tx.pdfGenerationJob.updateMany({
            where, data: { ...failure, status: "FAILED", completedAt: new Date() },
        });
        if (changed.count === 1) await recordAudit(tx, "PDF_GENERATION_FAILED", {
            entityType: "PdfGenerationJob", entityId: job.id, envelopeRevisionId: job.envelopeRevisionId,
        });
    });
};

async function updatePdfStage(
    job: PdfJob,
    processingStage:
        | "REVISION_VALIDATED"
        | "ASSETS_LOADED"
        | "SIGNED_PDF_RENDERED"
        | "CERTIFICATE_RENDERED"
        | "ARTIFACTS_UPLOADED"
        | "ARTIFACTS_VERIFIED",
    signal: AbortSignal,
    signedCheckpoint?: SignedPdfCheckpoint,
    certificateCheckpoint?: CertificateCheckpoint,
): Promise<void> {
    signal.throwIfAborted();
    const updated = await prisma.pdfGenerationJob.updateMany({
        where: {
            id: job.id,
            status: "PROCESSING",
            lockToken: job.lockToken,
            claimVersion: job.claimVersion,
            lockExpiresAt: { gt: new Date() },
        },
        data: {
            processingStage,
            ...(signedCheckpoint && {
                signedCheckpoint: {
                    revisionId: signedCheckpoint.revisionId,
                    bucket: signedCheckpoint.bucket,
                    objectKey: signedCheckpoint.objectKey,
                    checksumSha256: signedCheckpoint.checksumSha256,
                    sizeBytes: signedCheckpoint.sizeBytes,
                    pageCount: signedCheckpoint.pageCount,
                    signedDocumentId: signedCheckpoint.signedDocumentId,
                    generatedAt: signedCheckpoint.generatedAt,
                    ...(certificateCheckpoint && {
                        certificateCheckpoint: {
                            revisionId: certificateCheckpoint.revisionId,
                            bucket: certificateCheckpoint.bucket,
                            objectKey: certificateCheckpoint.objectKey,
                            checksumSha256: certificateCheckpoint.checksumSha256,
                            sizeBytes: certificateCheckpoint.sizeBytes,
                            pageCount: certificateCheckpoint.pageCount,
                            certificateId: certificateCheckpoint.certificateId,
                            generatedAt: certificateCheckpoint.generatedAt,
                            signedPdfChecksum: certificateCheckpoint.signedPdfChecksum,
                        },
                    }),
                },
            }),
        },
    });
    if (updated.count !== 1) {
        throw classifiedError("STALE_WORKER", "Worker no longer owns this finalization job");
    }
}

function decodeSignedCheckpoint(value: unknown, job: PdfJob): SignedPdfCheckpoint | null {
    if (value === null || value === undefined) return null;
    if (typeof value !== "object" || Array.isArray(value)) {
        throw classifiedError("SIGNED_CHECKPOINT_INVALID", "Stored signed-document checkpoint is invalid");
    }
    const data = value as Record<string, unknown>;
    const expectedPrefix = `artifacts/envelopes/${job.envelopeId}/revisions/${job.envelopeRevisionId}/attempts/`;
    if (!isSignedPdfCheckpoint(data, job, expectedPrefix)) {
        throw classifiedError("SIGNED_CHECKPOINT_INVALID", "Stored signed-document checkpoint is invalid");
    }
    return data;
}

function isSignedPdfCheckpoint(
    data: Record<string, unknown>,
    job: PdfJob,
    expectedPrefix: string,
): data is Record<string, unknown> & SignedPdfCheckpoint {
    return data.revisionId === job.envelopeRevisionId &&
        data.bucket === env.STORAGE_BUCKET &&
        typeof data.objectKey === "string" &&
        data.objectKey.startsWith(expectedPrefix) &&
        /^[0-9a-f-]{36}\/signed\.pdf$/i.test(data.objectKey.slice(expectedPrefix.length)) &&
        typeof data.checksumSha256 === "string" &&
        /^[0-9a-f]{64}$/i.test(data.checksumSha256) &&
        typeof data.sizeBytes === "number" &&
        Number.isSafeInteger(data.sizeBytes) &&
        data.sizeBytes > 0 &&
        data.sizeBytes <= env.PDF_MAX_OUTPUT_BYTES &&
        typeof data.pageCount === "number" &&
        Number.isSafeInteger(data.pageCount) &&
        data.pageCount > 0 &&
        data.pageCount <= env.PDF_MAX_PAGES &&
        typeof data.signedDocumentId === "string" &&
        /^[0-9a-f-]{36}$/i.test(data.signedDocumentId) &&
        typeof data.generatedAt === "string" &&
        !Number.isNaN(new Date(data.generatedAt).getTime());
}

async function loadSignedCheckpoint(
    storage: ReturnType<typeof getStorageProvider>,
    checkpoint: SignedPdfCheckpoint,
    signal: AbortSignal,
): Promise<{ bytes: Uint8Array; checksumSha256: string; pageCount: number } | null> {
    let stored: Awaited<ReturnType<typeof storage.getObjectStream>>;
    try {
        stored = await storage.getObjectStream({
            bucket: checkpoint.bucket,
            key: checkpoint.objectKey,
            signal,
        });
    } catch (error) {
        if (isStorageObjectNotFound(error)) return null;
        throw error;
    }
    if (stored.contentLength !== checkpoint.sizeBytes) {
        stored.stream.destroy();
        throw classifiedError("SIGNED_CHECKPOINT_INTEGRITY", "Stored signed-document checkpoint failed integrity validation");
    }
    const bytes = await readStreamBounded(stored.stream, env.PDF_MAX_OUTPUT_BYTES);
    if (bytes.length !== checkpoint.sizeBytes || sha256Buffer(bytes) !== checkpoint.checksumSha256) {
        throw classifiedError("SIGNED_CHECKPOINT_INTEGRITY", "Stored signed-document checkpoint failed integrity validation");
    }
    return { bytes, checksumSha256: checkpoint.checksumSha256, pageCount: checkpoint.pageCount };
}

function isStorageObjectNotFound(error: unknown): boolean {
    if (error instanceof Error && ["NoSuchKey", "NotFound"].includes(error.name)) return true;
    if (!error || typeof error !== "object") return false;
    const details = error as { Code?: unknown; code?: unknown; $metadata?: { httpStatusCode?: unknown } };
    return details.Code === "NoSuchKey" || details.code === "NotFound" ||
        details.$metadata?.httpStatusCode === 404;
}

function decodeCertificateCheckpoint(
    value: unknown,
    job: PdfJob,
    signedCheckpoint: SignedPdfCheckpoint | null,
): CertificateCheckpoint | null {
    if (value === null || value === undefined || !signedCheckpoint) return null;
    if (typeof value !== "object" || Array.isArray(value)) {
        throw classifiedError("CERTIFICATE_CHECKPOINT_INVALID", "Stored certificate checkpoint is invalid");
    }
    const root = value as Record<string, unknown>;
    const candidate = root.certificateCheckpoint;
    if (candidate === null || candidate === undefined) return null;
    if (typeof candidate !== "object" || Array.isArray(candidate)) {
        throw classifiedError("CERTIFICATE_CHECKPOINT_INVALID", "Stored certificate checkpoint is invalid");
    }
    const data = candidate as Record<string, unknown>;
    const expectedPrefix = `artifacts/envelopes/${job.envelopeId}/revisions/${job.envelopeRevisionId}/attempts/`;
    if (
        data.revisionId !== job.envelopeRevisionId ||
        data.bucket !== env.STORAGE_BUCKET ||
        typeof data.objectKey !== "string" ||
        !data.objectKey.startsWith(expectedPrefix) ||
        !/^[0-9a-f-]{36}\/audit-certificate\.pdf$/i.test(data.objectKey.slice(expectedPrefix.length)) ||
        typeof data.checksumSha256 !== "string" ||
        !/^[0-9a-f]{64}$/i.test(data.checksumSha256) ||
        typeof data.sizeBytes !== "number" ||
        !Number.isSafeInteger(data.sizeBytes) ||
        data.sizeBytes <= 0 ||
        data.sizeBytes > env.PDF_MAX_OUTPUT_BYTES ||
        typeof data.pageCount !== "number" ||
        !Number.isSafeInteger(data.pageCount) ||
        data.pageCount <= 0 ||
        data.pageCount > env.PDF_MAX_PAGES ||
        typeof data.certificateId !== "string" ||
        !/^[0-9a-f-]{36}$/i.test(data.certificateId) ||
        typeof data.generatedAt !== "string" ||
        Number.isNaN(new Date(data.generatedAt).getTime()) ||
        data.signedPdfChecksum !== signedCheckpoint.checksumSha256
    ) {
        throw classifiedError("CERTIFICATE_CHECKPOINT_INVALID", "Stored certificate checkpoint is invalid");
    }
    return {
        revisionId: data.revisionId as string,
        bucket: data.bucket as string,
        objectKey: data.objectKey,
        checksumSha256: data.checksumSha256,
        sizeBytes: data.sizeBytes,
        pageCount: data.pageCount,
        certificateId: data.certificateId,
        generatedAt: data.generatedAt,
        signedPdfChecksum: data.signedPdfChecksum,
    };
}

async function loadArtifactCheckpoint(
    storage: ReturnType<typeof getStorageProvider>,
    checkpoint: { bucket: string; objectKey: string; sizeBytes: number; checksumSha256: string },
    signal: AbortSignal,
): Promise<Uint8Array | null> {
    let stored: Awaited<ReturnType<typeof storage.getObjectStream>>;
    try {
        stored = await storage.getObjectStream({
            bucket: checkpoint.bucket,
            key: checkpoint.objectKey,
            signal,
        });
    } catch (error) {
        if (isStorageObjectNotFound(error)) return null;
        throw error;
    }
    if (stored.contentLength !== checkpoint.sizeBytes) {
        stored.stream.destroy();
        throw classifiedError("CHECKPOINT_INTEGRITY_FAILED", "Stored finalization checkpoint failed integrity validation");
    }
    const bytes = await readStreamBounded(stored.stream, env.PDF_MAX_OUTPUT_BYTES);
    if (bytes.length !== checkpoint.sizeBytes || sha256Buffer(bytes) !== checkpoint.checksumSha256) {
        throw classifiedError("CHECKPOINT_INTEGRITY_FAILED", "Stored finalization checkpoint failed integrity validation");
    }
    return bytes;
}

class ClassifiedFinalizationError extends Error {
    constructor(
        public readonly code: string,
        message: string,
        public readonly permanent = true
    ) {
        super(message);
    }
}

const classifiedError = (
    code: string,
    message: string,
    permanent = true
) => new ClassifiedFinalizationError(code, message, permanent);

const readStreamBounded = async (
    stream: Readable,
    maxBytes: number
): Promise<Buffer> => {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of stream) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buffer.length;
        if (size > maxBytes) {
            stream.destroy();
            throw classifiedError("BUFFER_LIMIT_EXCEEDED", "Downloaded file exceeds the configured memory limit");
        }
        chunks.push(buffer);
    }
    return Buffer.concat(chunks);
};

const verifyUploadedArtifact = async (
    storage: ReturnType<typeof getStorageProvider>,
    bucket: string,
    key: string,
    expectedSize: number,
    expectedChecksum: string,
    signal: AbortSignal,
): Promise<void> => {
    const stored = await storage.headObject({ bucket, key, signal });
    const storedChecksum = stored.metadata.checksumsha256
        ?? stored.metadata.checksumSha256
        ?? stored.metadata["checksum-sha256"];
    if (
        stored.contentLength !== expectedSize ||
        stored.contentType !== "application/pdf" ||
        storedChecksum?.toLowerCase() !== expectedChecksum.toLowerCase()
    ) {
        throw classifiedError(
            "STORAGE_VERIFICATION_FAILED",
            "Uploaded PDF failed storage verification",
            false,
        );
    }
};

export const runPdfWorkerOnce = async (): Promise<number> => {
    const jobs = await claimPdfJobBatch();
    await Promise.all(
        jobs.slice(0, env.PDF_WORKER_CONCURRENT).map((job) =>
            processPdfJob(job)
        )
    );
    return jobs.length;
};

const workerMain = async (): Promise<void> => {
    const watch = process.argv.includes("--watch");
    let shouldStopWatching = false;
    process.once("SIGINT", () => { shouldStopWatching = true; });
    process.once("SIGTERM", () => { shouldStopWatching = true; });
    try {
        do {
            const processed = await runPdfWorkerOnce();
            logger.info({ processed }, "PDF finalization worker batch completed");
            if (watch && !shouldStopWatching) {
                await new Promise((resolve) => setTimeout(resolve, env.PDF_WORKER_POLL_INTERVAL_MS));
            }
        } while (watch && !shouldStopWatching);
    } finally {
        await disconnectDatabase();
    }
};

if (process.argv[1]?.replaceAll("\\", "/").endsWith("/src/workers/pdf.worker.ts")) {
    workerMain().catch((error) => {
        logger.error(
            { errorName: error instanceof Error ? error.name : "UnknownError" },
            "PDF finalization worker failed"
        );
        process.exitCode = 1;
    });
}
