import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    prisma: {
        envelopeRevision: { findFirst: vi.fn() },
        finalizationArtifact: { findFirst: vi.fn() },
    },
    envelopeLock: { lockOwnedEnvelope: vi.fn() },
    tx: {
        envelopeRevision: { findFirst: vi.fn() },
        finalizationArtifact: { findMany: vi.fn() },
        pdfGenerationJob: { upsert: vi.fn() },
        auditEvent: { create: vi.fn() },
    },
    storage: { headObject: vi.fn(), createPresignedDownloadUrl: vi.fn() },
}));

vi.mock("../../common/envelopes/envelope-lock.js", () => ({
    lockOwnedEnvelope: mocks.envelopeLock.lockOwnedEnvelope,
}));
vi.mock("../../common/idempotency/idempotency.service.js", () => ({
    executeIdempotentOperation: vi.fn(async ({ execute }: { execute: (tx: typeof mocks.tx) => Promise<unknown> }) => {
        const result = await execute(mocks.tx) as { responseBody: unknown };
        return result.responseBody;
    }),
}));
vi.mock("../../config/env.js", () => ({
    env: { STORAGE_DOWNLOAD_URL_TTL_SECONDS: 600, INVITATION_ENCRYPTION_KEY: "a".repeat(64) },
}));
vi.mock("../../config/logger.js", () => ({ logger: { info: vi.fn() } }));
vi.mock("../../infrastructure/database/prisma.js", () => ({ prisma: mocks.prisma }));
vi.mock("../../infrastructure/storage/storage.service.js", () => ({ getStorageProvider: () => mocks.storage }));

import { createCompletionAccessToken } from "./completion-link.js";
import { finalizationService } from "./finalization.service.js";

const envelopeId = "15bd59b8-e132-4636-9558-1fa893b14044";
const revisionId = "82c3d20e-f51f-4565-8529-6da4c145bc47";
const creatorId = "d27f61a5-9091-4596-9d02-f7dd7728a9e3";
const signerId = "54c1a21a-fb4b-499f-88c7-cbfe79cf3135";
const ccId = "e9fa2140-64c1-4519-b84a-77c1fe1421f9";
const checksum = "b".repeat(64);
const artifact = {
    artifactType: "SIGNED_PDF", filename: "Agreement.pdf", sizeBytes: 413n, mimeType: "application/pdf",
    checksumSha256: checksum,
    asset: {
        status: "READY", deletedAt: null, purpose: "SIGNED_PDF", mimeType: "application/pdf",
        checksum, sizeBytes: 413n, bucket: "private-bucket", objectKey: "revisions/2/final/agreement.pdf",
    },
};
const certificateArtifact = {
    artifactType: "AUDIT_CERTIFICATE", filename: "Agreement-audit-certificate.pdf", sizeBytes: 297n,
    mimeType: "application/pdf", checksumSha256: "c".repeat(64),
    asset: {
        status: "READY", deletedAt: null, purpose: "AUDIT_CERTIFICATE", mimeType: "application/pdf",
        checksum: "c".repeat(64), sizeBytes: 297n, bucket: "private-bucket",
        objectKey: "revisions/2/final/audit-certificate.pdf",
    },
};
const issuedRevision = {
    id: revisionId, envelopeId, revisionNumber: 2,
    snapshot: { title: "Issued service agreement" },
    envelope: { title: "Service agreement", creatorId },
    recipients: [{ id: signerId, role: "SIGNER", status: "COMPLETED" }, { id: ccId, role: "CC", status: "INVITED" }],
    pdfGenerationJob: {
        status: "PROCESSING", processingStage: "REVISION_VALIDATED", attempts: 1,
        startedAt: new Date("2026-11-02T10:00:00.000Z"), updatedAt: new Date("2026-11-02T10:01:00.000Z"),
    }, finalizationArtifacts: [],
};

const tokenFor = (targetId = signerId) => createCompletionAccessToken({
    envelopeId, revisionId, targetType: "RECIPIENT", targetId, completedAt: new Date(),
}).token;

describe("issued revision PDF access", () => {
    beforeEach(() => {
        vi.resetAllMocks();
        mocks.envelopeLock.lockOwnedEnvelope.mockResolvedValue(true);
        mocks.prisma.envelopeRevision.findFirst.mockResolvedValue({
            ...issuedRevision,
            pdfGenerationJob: {
                status: "COMPLETED", processingStage: "PUBLISHED", attempts: 1,
                startedAt: new Date("2026-11-02T10:00:00.000Z"),
                updatedAt: new Date("2026-11-02T10:01:00.000Z"),
            },
            finalizationArtifacts: [artifact, certificateArtifact],
        });
        mocks.prisma.finalizationArtifact.findFirst.mockResolvedValue(artifact);
        mocks.tx.envelopeRevision.findFirst.mockResolvedValue(null);
        mocks.tx.finalizationArtifact.findMany.mockResolvedValue([]);
        mocks.tx.pdfGenerationJob.upsert.mockResolvedValue({ id: "pdf-job" });
        mocks.tx.auditEvent.create.mockResolvedValue({});
        mocks.storage.headObject.mockResolvedValue({
            contentLength: 413, contentType: "application/pdf", metadata: { checksumsha256: checksum },
        });
        mocks.storage.createPresignedDownloadUrl.mockResolvedValue("https://private.example.test/presigned");
    });

    it("allows the last signer to check processing before the PDF exists", async () => {
        mocks.prisma.envelopeRevision.findFirst.mockResolvedValue(issuedRevision);
        mocks.prisma.finalizationArtifact.findFirst.mockResolvedValue(null);
        await expect(finalizationService.getCompletionLinkInfo(tokenFor())).resolves.toMatchObject({
            finalizationStatus: "PROCESSING", signedDocumentAvailable: false,
        });
        await expect(finalizationService.getCompletionArtifactDownloadUrl(tokenFor(), "SIGNED_PDF"))
            .rejects.toMatchObject({ statusCode: 404 });
        expect(mocks.storage.headObject).not.toHaveBeenCalled();
    });

    it("returns the same published object to concurrent authorized downloads of the issued revision", async () => {
        const token = tokenFor();
        await expect(finalizationService.getCompletionLinkInfo(token)).resolves.toMatchObject({
            finalizationStatus: "COMPLETED", signedDocumentAvailable: true,
        });
        await expect(Promise.all([
            finalizationService.getCompletionArtifactDownloadUrl(token, "SIGNED_PDF"),
            finalizationService.getCompletionArtifactDownloadUrl(token, "SIGNED_PDF"),
        ])).resolves.toEqual(Array.from({ length: 2 }, () =>
            expect.objectContaining({ filename: artifact.filename, url: "https://private.example.test/presigned" }),
        ));
        expect(mocks.prisma.envelopeRevision.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: revisionId, envelopeId, envelope: { deletedAt: null } },
        }));
        expect(mocks.storage.createPresignedDownloadUrl.mock.calls).toEqual(Array.from({ length: 2 }, () => [{
            bucket: artifact.asset.bucket, key: artifact.asset.objectKey,
            filename: artifact.filename, mimeType: artifact.mimeType, expiresInSeconds: 300, disposition: "attachment",
        }]));
    });

    it("rejects unknown actors, recipient certificate access, and objects with mismatched checksums", async () => {
        await expect(finalizationService.getCompletionArtifactDownloadUrl(tokenFor(creatorId), "SIGNED_PDF"))
            .rejects.toMatchObject({ statusCode: 404 });
        await expect(finalizationService.getCompletionArtifactDownloadUrl(tokenFor(ccId), "AUDIT_CERTIFICATE"))
            .rejects.toMatchObject({ statusCode: 403 });
        mocks.storage.headObject.mockResolvedValue({
            contentType: "application/pdf", contentLength: 413, metadata: { checksumsha256: "unexpected" },
        });
        await expect(finalizationService.getCompletionArtifactDownloadUrl(tokenFor(), "SIGNED_PDF"))
            .rejects.toMatchObject({ statusCode: 503 });
        expect(mocks.storage.createPresignedDownloadUrl).not.toHaveBeenCalled();
    });

    it("retries failed finalization for already-completed recipients without changing signing evidence or checkpoints", async () => {
        const signedCheckpoint = { objectKey: "artifacts/envelopes/checkpoint/signed.pdf" };
        mocks.tx.envelopeRevision.findFirst.mockResolvedValue({
            ...issuedRevision,
            envelope: { creatorId },
            recipients: [{ id: signerId, role: "SIGNER", status: "COMPLETED" }],
            pdfGenerationJob: { status: "FAILED", attempts: 3, signedCheckpoint },
        });

        await expect(finalizationService.retry(creatorId, envelopeId, revisionId, "retry-key"))
            .resolves.toMatchObject({ status: "PENDING", revisionId });

        expect(mocks.tx.pdfGenerationJob.upsert).toHaveBeenCalledWith(expect.objectContaining({
            where: { envelopeRevisionId: revisionId },
            update: expect.objectContaining({ status: "PENDING", attempts: 0 }),
        }));
        const update = mocks.tx.pdfGenerationJob.upsert.mock.calls[0][0].update;
        expect(update).not.toHaveProperty("signedCheckpoint");
        expect(mocks.tx.envelopeRevision.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            include: expect.objectContaining({
                recipients: { select: { role: true, status: true } },
            }),
        }));
        expect(mocks.tx.auditEvent.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ eventType: "PDF_GENERATION_RETRIED" }),
        }));
    });
});
