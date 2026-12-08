import { z } from "zod";

import { AppError } from "../../common/errors/app.error.js";
import { lockOwnedEnvelope } from "../../common/envelopes/envelope-lock.js";
import { executeIdempotentOperation } from "../../common/idempotency/idempotency.service.js";
import { env } from "../../config/env.js";
import { prisma } from "../../infrastructure/database/prisma.js";
import { getStorageProvider } from "../../infrastructure/storage/storage.service.js";
import { verifyCompletionAccessToken } from "./completion-link.js";
import { getFinalizationStatus, getPdfProcessingProgress, type PdfProcessingStage } from "./pdf-job-policy.js";
import type {
    CompletionLinkInfoView,
    FinalizationArtifactView,
    FinalizationStatusView,
} from "./finalization.types.js";

const RETRY_OPERATION = "RETRY_FINALIZATION";

export const finalizationService = {
    async getStatus(
        ownerId: string,
        envelopeIdValue: unknown,
        revisionIdValue: unknown
    ): Promise<FinalizationStatusView> {
        const envelopeId = z.uuid().parse(envelopeIdValue);
        const revisionId = z.uuid().parse(revisionIdValue);
        const revision = await prisma.envelopeRevision.findFirst({
            where: {
                id: revisionId,
                envelopeId,
                envelope: { creatorId: ownerId, deletedAt: null },
            },
            select: {
                id: true,
                recipients: { select: { role: true, status: true } },
                pdfGenerationJob: {
                    select: {
                        status: true,
                        processingStage: true,
                        attempts: true,
                        startedAt: true,
                        updatedAt: true,
                    },
                },
                finalizationArtifacts: {
                    where: { artifactType: { in: ["SIGNED_PDF", "AUDIT_CERTIFICATE"] } },
                    select: {
                        artifactType: true,
                        mimeType: true,
                        sizeBytes: true,
                        checksumSha256: true,
                        asset: {
                            select: {
                                status: true,
                                purpose: true,
                                deletedAt: true,
                                mimeType: true,
                                sizeBytes: true,
                                checksum: true,
                            },
                        },
                    },
                },
            },
        });
        if (!revision) throw notFound();
        const required = revision.recipients.filter((recipient) => recipient.role !== "CC");
        const completedRecipientCount = required.filter((recipient) => recipient.status === "COMPLETED").length;
        const signingComplete = required.length > 0 && completedRecipientCount === required.length;
        const job = revision.pdfGenerationJob;
        const jobStatus = job?.status;
        const isAvailable = (artifactType: "SIGNED_PDF" | "AUDIT_CERTIFICATE") =>
            revision.finalizationArtifacts.some(({ artifactType: type, mimeType, sizeBytes, checksumSha256, asset }) =>
                type === artifactType &&
                asset.status === "READY" &&
                asset.purpose === artifactType &&
                asset.deletedAt === null &&
                asset.mimeType === mimeType &&
                asset.sizeBytes === sizeBytes &&
                asset.checksum === checksumSha256
            );
        const signedDocumentAvailable = isAvailable("SIGNED_PDF");
        const auditCertificateAvailable = isAvailable("AUDIT_CERTIFICATE");
        const finalizationStatus = getFinalizationStatus({
            signingComplete,
            jobStatus: jobStatus ?? null,
            hasSignedArtifact: signedDocumentAvailable,
            hasCertificateArtifact: auditCertificateAvailable,
        });
        const progress = getProgressView({
            status: finalizationStatus,
            signingComplete,
            job: job ?? null,
            artifactsAvailable: signedDocumentAvailable && auditCertificateAvailable,
        });
        return {
            revisionId,
            signingStatus: signingComplete ? "COMPLETED" : "IN_PROGRESS",
            finalizationStatus,
            requiredRecipientCount: required.length,
            completedRecipientCount,
            signedDocumentAvailable,
            auditCertificateAvailable,
            ...progress,
            canRetry: signingComplete && finalizationStatus === "FAILED" &&
                !revision.finalizationArtifacts.some((artifact) =>
                    artifact.artifactType === "SIGNED_PDF" || artifact.artifactType === "AUDIT_CERTIFICATE",
                ),
            errorCode: signingComplete && !job
                ? "PDF_JOB_MISSING"
                : signingComplete && finalizationStatus === "FAILED"
                    ? jobStatus === "COMPLETED" ? "ARTIFACTS_UNAVAILABLE" : "FINALIZATION_FAILED"
                    : null,
        };
    },

    async listArtifacts(
        ownerId: string,
        envelopeIdValue: unknown,
        revisionIdValue: unknown
    ): Promise<FinalizationArtifactView[]> {
        const envelopeId = z.uuid().parse(envelopeIdValue);
        const revisionId = z.uuid().parse(revisionIdValue);
        const rows = await prisma.finalizationArtifact.findMany({
            where: {
                envelopeId,
                envelopeRevisionId: revisionId,
                envelopeRevision: {
                    envelope: { creatorId: ownerId, deletedAt: null },
                },
            },
            include: { asset: true },
            orderBy: [{ artifactType: "asc" }],
        });
        return rows.filter((row) =>
            row.asset.status === "READY" &&
            row.asset.deletedAt === null &&
            row.asset.purpose === row.artifactType &&
            row.asset.mimeType === row.mimeType &&
            row.asset.sizeBytes === row.sizeBytes &&
            row.asset.checksum === row.checksumSha256
        ).map((row) => ({
            artifactType: row.artifactType,
            filename: row.filename,
            mimeType: row.mimeType,
            sizeBytes: row.sizeBytes.toString(),
            pageCount: row.pageCount,
            checksumSha256: row.checksumSha256,
            renderingVersion: row.renderingVersion,
            publishedAt: row.publishedAt.toISOString(),
        }));
    },

    async getDownloadUrl(
        ownerId: string,
        envelopeIdValue: unknown,
        revisionIdValue: unknown,
        artifactType: "SIGNED_PDF" | "AUDIT_CERTIFICATE",
        attachment = false,
    ): Promise<{ url: string; filename: string; mimeType: string; expiresAt: string }> {
        const envelopeId = z.uuid().parse(envelopeIdValue);
        const revisionId = z.uuid().parse(revisionIdValue);
        const artifact = await prisma.finalizationArtifact.findFirst({
            where: {
                envelopeId,
                envelopeRevisionId: revisionId,
                artifactType,
                envelopeRevision: {
                    envelope: { creatorId: ownerId, deletedAt: null },
                },
            },
            include: { asset: true },
        });
        if (!artifact || artifact.asset.purpose !== artifactType) throw notFound();
        const storage = getStorageProvider();
        await verifyStoredArtifact(storage, artifact);
        const expiresInSeconds = env.STORAGE_DOWNLOAD_URL_TTL_SECONDS;
        const url = await storage.createPresignedDownloadUrl({
            bucket: artifact.asset.bucket,
            key: artifact.asset.objectKey,
            filename: artifact.filename,
            expiresInSeconds,
            disposition: attachment ? "attachment" : "inline",
        });
        return {
            url,
            filename: artifact.filename,
            mimeType: artifact.mimeType,
            expiresAt: new Date(Date.now() + expiresInSeconds * 1000).toISOString(),
        };
    },

    async getCompletionLinkInfo(accessToken: unknown): Promise<CompletionLinkInfoView> {
        const { revision, isCreator } = await authorizeCompletionLink(accessToken);
        const signedDocumentAvailable = revision.finalizationArtifacts.some((artifact) =>
            artifact.asset.status === "READY" && artifact.asset.deletedAt === null &&
            artifact.asset.purpose === "SIGNED_PDF" && artifact.asset.mimeType === artifact.mimeType &&
            artifact.asset.sizeBytes === artifact.sizeBytes && artifact.asset.checksum === artifact.checksumSha256
        );
        const required = revision.recipients.filter((recipient) => recipient.role !== "CC");
        const completedRecipientCount = required.filter((recipient) => recipient.status === "COMPLETED").length;
        const signingComplete = required.length > 0 && completedRecipientCount === required.length;
        const finalizationStatus = getFinalizationStatus({
            signingComplete,
            jobStatus: revision.pdfGenerationJob?.status ?? null,
            hasSignedArtifact: signedDocumentAvailable,
            hasCertificateArtifact: revision.finalizationArtifacts.some((artifact) =>
                artifact.artifactType === "AUDIT_CERTIFICATE" &&
                artifact.asset.status === "READY" && artifact.asset.deletedAt === null &&
                artifact.asset.purpose === "AUDIT_CERTIFICATE" && artifact.asset.mimeType === artifact.mimeType &&
                artifact.asset.sizeBytes === artifact.sizeBytes && artifact.asset.checksum === artifact.checksumSha256,
            ),
        });
        const progress = getProgressView({
            status: finalizationStatus,
            signingComplete,
            job: revision.pdfGenerationJob ?? null,
            artifactsAvailable: finalizationStatus === "COMPLETED",
        });
        return {
            title: (revision.snapshot as { title?: string }).title ?? revision.envelope.title,
            revisionNumber: revision.revisionNumber,
            canDownloadAuditCertificate: isCreator,
            signedDocumentAvailable,
            finalizationStatus,
            requiredRecipientCount: required.length,
            completedRecipientCount,
            auditCertificateAvailable: isCreator && finalizationStatus === "COMPLETED",
            ...progress,
        };
    },

    async getCompletionArtifactDownloadUrl(
        accessToken: unknown,
        artifactTypeValue: unknown,
        attachment = true,
    ): Promise<{ url: string; filename: string; mimeType: string; expiresAt: string }> {
        const artifactType = z.enum(["SIGNED_PDF", "AUDIT_CERTIFICATE"]).parse(artifactTypeValue);
        const access = await authorizeCompletionLink(accessToken);
        if (artifactType === "AUDIT_CERTIFICATE" && !access.isCreator) {
            throw new AppError("This completed-document link does not include audit-certificate access", 403, "FORBIDDEN");
        }
        const artifact = await prisma.finalizationArtifact.findFirst({
            where: {
                envelopeId: access.revision.envelopeId,
                envelopeRevisionId: access.revision.id,
                artifactType,
            },
            include: { asset: true },
        });
        if (!artifact || artifact.asset.purpose !== artifactType) {
            throw notFound();
        }
        await verifyStoredArtifact(getStorageProvider(), artifact);
        const expiresInSeconds = Math.min(env.STORAGE_DOWNLOAD_URL_TTL_SECONDS, 300);
        const url = await getStorageProvider().createPresignedDownloadUrl({
            bucket: artifact.asset.bucket,
            key: artifact.asset.objectKey,
            filename: artifact.filename,
            mimeType: artifact.mimeType,
            disposition: attachment ? "attachment" : "inline",
            expiresInSeconds,
        });
        return {
            url,
            filename: artifact.filename,
            mimeType: artifact.mimeType,
            expiresAt: new Date(Date.now() + expiresInSeconds * 1000).toISOString(),
        };
    },

    async retry(
        ownerId: string,
        envelopeIdValue: unknown,
        revisionIdValue: unknown,
        idempotencyKey: unknown
    ) {
        const envelopeId = z.uuid().parse(envelopeIdValue);
        const revisionId = z.uuid().parse(revisionIdValue);
        return executeIdempotentOperation({
            userId: ownerId,
            operation: RETRY_OPERATION,
            dispatchEnvelopeId: envelopeId,
            key: idempotencyKey,
            request: { envelopeId, revisionId },
            parseResponse: (value) => z.object({
                revisionId: z.uuid(),
                status: z.enum(["PENDING", "PROCESSING", "COMPLETED", "FAILED"]),
            }).parse(value),
            execute: async (tx) => {
                if (!await lockOwnedEnvelope(tx, ownerId, envelopeId)) throw notFound();
                const revision = await tx.envelopeRevision.findFirst({
                    where: {
                        id: revisionId,
                        envelopeId,
                        envelope: {
                            creatorId: ownerId,
                            deletedAt: null,
                            currentRevisionId: revisionId,
                            status: { in: ["FINALIZING", "COMPLETED"] },
                        },
                    },
                    include: {
                        pdfGenerationJob: true,
                        recipients: { select: { role: true, status: true } },
                    },
                });
                if (!revision) throw notFound();
                const requiredRecipients = revision.recipients.filter((recipient) => recipient.role !== "CC");
                if (
                    requiredRecipients.length === 0 ||
                    requiredRecipients.some((recipient) => recipient.status !== "COMPLETED")
                ) {
                    throw new AppError("All required recipients must complete signing before finalization can be retried", 409, "CONFLICT");
                }
                const artifacts = await tx.finalizationArtifact.findMany({
                    where: {
                        envelopeRevisionId: revisionId,
                        artifactType: { in: ["SIGNED_PDF", "AUDIT_CERTIFICATE"] },
                    },
                    select: { id: true },
                });
                if (artifacts.length > 0) {
                    throw new AppError(
                        "A document was already published for this revision",
                        409,
                        "CONFLICT"
                    );
                }
                if (revision.pdfGenerationJob?.status === "PROCESSING") {
                    throw new AppError(
                        "Finalization is already processing",
                        409,
                        "CONFLICT"
                    );
                }
                const priorStatus = revision.pdfGenerationJob?.status ?? "MISSING";
                const updated = await tx.pdfGenerationJob.upsert({
                    where: { envelopeRevisionId: revisionId },
                    create: {
                        envelopeRevisionId: revisionId,
                        envelopeId,
                        status: "PENDING",
                    },
                    update: revision.pdfGenerationJob?.status === "PENDING"
                        ? {}
                        : {
                            status: "PENDING",
                            attempts: 0,
                            availableAt: new Date(),
                            lockedAt: null,
                            lockExpiresAt: null,
                            lockToken: null,
                            startedAt: null,
                            completedAt: null,
                            lastError: null,
                            lastErrorCode: null,
                        },
                });
                if (priorStatus !== "PENDING") {
                    await tx.auditEvent.create({
                        data: {
                            envelopeId,
                            envelopeRevisionId: revisionId,
                            actorType: "USER",
                            actorUserId: ownerId,
                            eventType: "PDF_GENERATION_RETRIED",
                            entityType: "PdfGenerationJob",
                            entityId: updated.id,
                            metadata: { priorStatus },
                        },
                    });
                }
                return {
                    resourceId: updated.id,
                    responseStatus: 200,
                    responseBody: {
                        revisionId,
                        status: "PENDING" as const,
                    },
                };
            },
        });
    },

    async verifyIntegrity(
        ownerId: string,
        envelopeIdValue: unknown,
        revisionIdValue: unknown,
        artifactType: "SIGNED_PDF" | "AUDIT_CERTIFICATE",
        suppliedHash: unknown
    ) {
        const envelopeId = z.uuid().parse(envelopeIdValue);
        const revisionId = z.uuid().parse(revisionIdValue);
        const hash = z.string().trim().regex(/^[0-9a-f]{64}$/).parse(suppliedHash);
        const artifact = await prisma.finalizationArtifact.findFirst({
            where: {
                envelopeId,
                envelopeRevisionId: revisionId,
                artifactType,
                envelopeRevision: {
                    envelope: { creatorId: ownerId, deletedAt: null },
                },
            },
            select: { checksumSha256: true },
        });
        if (!artifact) throw notFound();
        return {
            matches: artifact.checksumSha256 === hash.toLowerCase(),
            algorithm: "SHA-256",
            artifactType,
            revisionNumber: (
                await prisma.envelopeRevision.findUnique({
                    where: { id: revisionId },
                    select: { revisionNumber: true },
                })
            )?.revisionNumber ?? 0,
        };
    },
};

async function verifyStoredArtifact(
    storage: ReturnType<typeof getStorageProvider>,
    artifact: {
        artifactType: string;
        sizeBytes: bigint;
        checksumSha256: string;
        mimeType: string;
        asset: {
            status: string;
            purpose: string;
            mimeType: string;
            sizeBytes: bigint;
            checksum: string | null;
            bucket: string;
            objectKey: string;
            deletedAt: Date | null;
        };
    },
): Promise<void> {
    const asset = artifact.asset;
    if (
        asset.status !== "READY" ||
        asset.purpose !== artifact.artifactType ||
        asset.deletedAt !== null ||
        asset.mimeType !== artifact.mimeType ||
        asset.sizeBytes !== artifact.sizeBytes ||
        asset.checksum !== artifact.checksumSha256
    ) {
        throw artifactUnavailable();
    }

    try {
        const stored = await storage.headObject({ bucket: asset.bucket, key: asset.objectKey });
        const storedChecksum = stored.metadata.checksumsha256
            ?? stored.metadata.checksumSha256
            ?? stored.metadata["checksum-sha256"];
        if (
            stored.contentLength !== Number(artifact.sizeBytes) ||
            stored.contentType !== artifact.mimeType ||
            storedChecksum?.toLowerCase() !== artifact.checksumSha256.toLowerCase()
        ) {
            throw artifactUnavailable();
        }
    } catch (error) {
        if (error instanceof AppError) throw error;
        throw artifactUnavailable();
    }
}

function artifactUnavailable(): AppError {
    return new AppError("The finalized document is temporarily unavailable", 503, "SERVICE_UNAVAILABLE");
}

const authorizeCompletionLink = async (accessToken: unknown) => {
    const claims = verifyCompletionAccessToken(accessToken);
    const revision = await prisma.envelopeRevision.findFirst({
        where: {
            id: claims.revisionId,
            envelopeId: claims.envelopeId,
            envelope: { deletedAt: null },
        },
        select: {
            id: true,
            envelopeId: true,
            revisionNumber: true,
            snapshot: true,
            envelope: { select: { title: true, creatorId: true } },
            recipients: { select: { id: true, role: true, status: true } },
            pdfGenerationJob: {
                select: {
                    status: true,
                    processingStage: true,
                    attempts: true,
                    startedAt: true,
                    updatedAt: true,
                },
            },
            finalizationArtifacts: {
                where: { artifactType: { in: ["SIGNED_PDF", "AUDIT_CERTIFICATE"] } },
                include: { asset: true },
            },
        },
    });
    if (!revision) throw notFound();

    const isCreator = claims.targetType === "CREATOR" && revision.envelope.creatorId === claims.targetId;
    if (!isCreator) {
        if (claims.targetType !== "RECIPIENT") throw notFound();
        const recipient = revision.recipients.find(({ id }) => id === claims.targetId);
        if (!recipient || (recipient.role === "CC"
            ? revision.finalizationArtifacts.length === 0
            : recipient.status !== "COMPLETED")) {
            throw notFound();
        }
    }

    return { revision, isCreator };
};

const notFound = (): AppError =>
    new AppError("Revision artifact not found", 404, "NOT_FOUND");

function getProgressView(input: {
    status: FinalizationStatusView["finalizationStatus"];
    signingComplete: boolean;
    job: {
        status: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED";
        processingStage: PdfProcessingStage;
        attempts: number;
        startedAt: Date | null;
        updatedAt: Date;
    } | null;
    artifactsAvailable: boolean;
}) {
    const stage = input.job?.processingStage ?? "QUEUED";
    const progress = getPdfProcessingProgress(stage);
    if (!input.signingComplete) {
        return {
            progressPercent: 0,
            processingStage: stage,
            processingMessage: "Your submission is saved and waiting for the remaining recipients.",
            attemptCount: input.job?.attempts ?? 0,
            startedAt: input.job?.startedAt?.toISOString() ?? null,
            updatedAt: input.job?.updatedAt?.toISOString() ?? null,
        };
    }
    if (input.status === "COMPLETED" && input.artifactsAvailable) {
        return {
            progressPercent: 100,
            processingStage: "PUBLISHED" as const,
            processingMessage: "Both completed documents are ready.",
            attemptCount: input.job?.attempts ?? 0,
            startedAt: input.job?.startedAt?.toISOString() ?? null,
            updatedAt: input.job?.updatedAt?.toISOString() ?? null,
        };
    }
    return {
        progressPercent: Math.min(95, input.job ? progress.progressPercent : 0),
        processingStage: stage,
        processingMessage: input.status === "FAILED"
            ? "Document preparation needs attention."
            : input.job ? progress.processingMessage : "Finalization is not available yet.",
        attemptCount: input.job?.attempts ?? 0,
        startedAt: input.job?.startedAt?.toISOString() ?? null,
        updatedAt: input.job?.updatedAt.toISOString() ?? null,
    };
}
