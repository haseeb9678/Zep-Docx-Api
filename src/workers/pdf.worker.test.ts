import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { PDFDict, PDFDocument, PDFName } from "pdf-lib";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    logger: { warn: vi.fn() },
    prisma: {
        $transaction: vi.fn(),
        pdfGenerationJob: { findFirst: vi.fn(), updateMany: vi.fn() },
        finalizationArtifact: { findFirst: vi.fn() },
        envelopeRevision: { findFirst: vi.fn() },
        fileAsset: { findFirst: vi.fn(), findMany: vi.fn() },
        electronicConsent: { findMany: vi.fn() },
        auditEvent: { findMany: vi.fn() },
        jobState: { signedCheckpoint: null as unknown },
    },
    tx: {
        $queryRaw: vi.fn(),
        pdfGenerationJob: { updateMany: vi.fn() },
        fileAsset: { create: vi.fn() },
        signedDocument: { create: vi.fn() },
        finalizationArtifact: { createMany: vi.fn() },
        envelope: { update: vi.fn() },
        auditEvent: { create: vi.fn() },
        outboxEvent: { create: vi.fn() },
    },
    storage: { getObjectStream: vi.fn(), uploadStream: vi.fn(), headObject: vi.fn(), deleteObject: vi.fn() },
}));

vi.mock("../config/env.js", () => ({ env: {
    STORAGE_ENABLED: true, STORAGE_BUCKET: "private-bucket", STORAGE_PROVIDER: "S3",
    PDF_CLAIM_LEASE_SECONDS: 60, PDF_MAX_SOURCE_BYTES: 1024 * 1024,
    PDF_MAX_OUTPUT_BYTES: 1024 * 1024, PDF_MAX_SOURCE_PAGES: 1000, PDF_MAX_AUDIT_CERTIFICATE_PAGES: 5,
} }));
vi.mock("../config/logger.js", () => ({ logger: mocks.logger }));
vi.mock("../infrastructure/database/prisma.js", () => ({ prisma: mocks.prisma, disconnectDatabase: vi.fn() }));
vi.mock("../infrastructure/storage/storage.service.js", () => ({ getStorageProvider: () => mocks.storage }));

import { processPdfJob } from "./pdf.worker.js";
import { SIGNATURE_IMAGE_RENDERING_VERSION, signatureImageChecksum } from "../modules/signing/signature-image-checksum.js";

const job = {
    id: "job", envelopeId: "envelope", envelopeRevisionId: "revision", claimVersion: 1,
    lockToken: "claim", attempts: 1, maxAttempts: 3,
};
const checksum = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const objects = new Map<string, Buffer>();

describe("PDF worker publication", () => {
    beforeEach(async () => {
        vi.resetAllMocks();
        objects.clear();
        mocks.prisma.jobState.signedCheckpoint = null;
        const document = await PDFDocument.create();
        document.addPage([600, 800]);
        const source = Buffer.from(await document.save());
        const issuedAt = new Date("2026-11-01T10:00:00.000Z");
        const completedAt = new Date("2026-11-02T10:00:00.000Z");
        const createdAt = new Date("2026-10-25T10:00:00.000Z");
        mocks.prisma.pdfGenerationJob.findFirst.mockImplementation(async () => ({
            id: job.id,
            signedCheckpoint: mocks.prisma.jobState.signedCheckpoint,
        }));
        mocks.prisma.pdfGenerationJob.updateMany.mockImplementation(async ({ data }: { data: { signedCheckpoint?: unknown } }) => {
            if (data.signedCheckpoint) mocks.prisma.jobState.signedCheckpoint = data.signedCheckpoint;
            return { count: 1 };
        });
        mocks.prisma.envelopeRevision.findFirst.mockResolvedValue({
            id: job.envelopeRevisionId, envelopeId: job.envelopeId, revisionNumber: 2, issuedAt,
            envelope: {
                currentRevisionId: job.envelopeRevisionId,
                creatorId: "creator",
                createdAt,
                sentAt: issuedAt,
                creator: { firstName: "Ada", lastName: "Example", email: "ada@example.test" },
            },
            snapshot: {
                title: "Agreement", signingMode: "PARALLEL",
                document: { id: "source-doc", name: "Agreement.pdf", assetId: "source-asset", checksum: checksum(source), storageKey: "issued-source.pdf" },
                fields: [],
            },
            recipients: [{ id: "recipient", recipientId: "recipient-record", role: "APPROVER", status: "COMPLETED", name: "Approver", email: "approver@example.test", completedAt }],
            fieldValues: [],
        });
        mocks.prisma.fileAsset.findFirst.mockResolvedValue({ objectKey: "issued-source.pdf", checksum: checksum(source), bucket: "private-bucket" });
        mocks.prisma.fileAsset.findMany.mockResolvedValue([]);
        mocks.prisma.electronicConsent.findMany.mockResolvedValue([{
            revisionRecipientId: "recipient", revisionRecipient: { name: "Approver" },
            policyVersion: "1", consentTextHash: checksum(Buffer.from("consent")), acceptedAt: issuedAt,
        }]);
        mocks.prisma.auditEvent.findMany.mockResolvedValue([]);
        mocks.storage.getObjectStream.mockImplementation(({ key }: { key: string }) => {
            if (key === "issued-source.pdf") return { stream: Readable.from(source), contentLength: source.length };
            const bytes = objects.get(key);
            if (bytes) return { stream: Readable.from(bytes), contentLength: bytes.length };
            throw Object.assign(new Error("Missing test object"), { name: "NotFound" });
        });
        mocks.storage.uploadStream.mockImplementation(async ({ key, body }: { key: string; body: Readable }) => {
            const parts: Buffer[] = [];
            for await (const part of body) parts.push(Buffer.from(part));
            objects.set(key, Buffer.concat(parts));
        });
        mocks.storage.headObject.mockImplementation(async ({ key }: { key: string }) => {
            const bytes = objects.get(key);
            if (!bytes) throw new Error("Missing test object");
            return { contentLength: bytes.length, contentType: "application/pdf", metadata: { checksumsha256: checksum(bytes) } };
        });
        mocks.storage.deleteObject.mockImplementation(({ key }: { key: string }) => objects.delete(key));
        mocks.prisma.$transaction.mockImplementation((operation: (tx: typeof mocks.tx) => unknown) => operation(mocks.tx));
        mocks.tx.$queryRaw.mockResolvedValue([{ id: job.envelopeId }]);
        mocks.tx.pdfGenerationJob.updateMany.mockResolvedValue({ count: 1 });
        mocks.tx.fileAsset.create.mockImplementation(({ data }) => ({ ...data, id: data.purpose }));
    });

    it("publishes verified PDF bytes once and reuses the revision's existing object on another claim", async () => {
        await processPdfJob(job);
        expect(mocks.tx.fileAsset.create).toHaveBeenCalledTimes(2);
        const signedAsset = mocks.tx.fileAsset.create.mock.calls[0][0].data;
        const bytes = objects.get(signedAsset.objectKey)!;
        expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
        expect(checksum(bytes)).toBe(signedAsset.checksum);
        expect(mocks.tx.signedDocument.create).toHaveBeenCalledWith({ data: expect.objectContaining({
            envelopeId: job.envelopeId, jobId: job.id, documentId: "source-doc", assetId: "SIGNED_PDF",
        }), select: { id: true } });
        expect(mocks.tx.outboxEvent.create).toHaveBeenCalledExactlyOnceWith({ data: expect.objectContaining({
            eventType: "ENVELOPE_FINALIZED", aggregateId: job.envelopeRevisionId,
        }) });
        const signedCertificateArtifact = {
            asset: { ...signedAsset, deletedAt: null }, mimeType: signedAsset.mimeType,
            sizeBytes: signedAsset.sizeBytes, checksumSha256: signedAsset.checksum, publishedAt: new Date(),
        };
        const certificateAsset = mocks.tx.fileAsset.create.mock.calls[1][0].data;
        const certificateArtifact = {
            asset: { ...certificateAsset, deletedAt: null }, mimeType: certificateAsset.mimeType,
            sizeBytes: certificateAsset.sizeBytes, checksumSha256: certificateAsset.checksum, publishedAt: new Date(),
        };
        mocks.prisma.finalizationArtifact.findFirst.mockImplementation(({ where }: { where: { artifactType: string } }) =>
            where.artifactType === "SIGNED_PDF" ? signedCertificateArtifact : certificateArtifact,
        );
        await processPdfJob({ ...job, claimVersion: 2, lockToken: "new-owner", attempts: 2 });
        expect(mocks.storage.getObjectStream).toHaveBeenCalledTimes(1);
        expect(mocks.storage.uploadStream).toHaveBeenCalledTimes(2);
        expect(mocks.tx.finalizationArtifact.createMany).toHaveBeenCalledTimes(1);
        expect(mocks.tx.outboxEvent.create).toHaveBeenCalledTimes(1);
    }, 30_000);

    it("finalizes a 297-page signed document without changing the submitted signing evidence", async () => {
        const sourceDocument = await PDFDocument.create();
        for (let page = 0; page < 297; page++) sourceDocument.addPage([600, 800]);
        const source = Buffer.from(await sourceDocument.save());
        const revision = await mocks.prisma.envelopeRevision.findFirst();
        revision.snapshot.document.checksum = checksum(source);
        mocks.prisma.fileAsset.findFirst.mockResolvedValueOnce({
            objectKey: "issued-source.pdf", checksum: checksum(source), bucket: "private-bucket",
        });
        mocks.storage.getObjectStream.mockResolvedValueOnce({
            stream: Readable.from(source), contentLength: source.length,
        });

        await processPdfJob(job);

        const signedAsset = mocks.tx.fileAsset.create.mock.calls[0][0].data;
        expect((await PDFDocument.load(objects.get(signedAsset.objectKey)!)).getPageCount()).toBe(297);
        expect(mocks.tx.outboxEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({
            eventType: "ENVELOPE_FINALIZED",
        }) });
    }, 30_000);

    it("records a classified and sanitized failure when the source exceeds 1,000 pages", async () => {
        const sourceDocument = await PDFDocument.create();
        for (let page = 0; page < 1001; page++) sourceDocument.addPage([600, 800]);
        const source = Buffer.from(await sourceDocument.save());
        const revision = await mocks.prisma.envelopeRevision.findFirst();
        revision.snapshot.document.checksum = checksum(source);
        mocks.prisma.fileAsset.findFirst.mockResolvedValueOnce({
            objectKey: "issued-source.pdf", checksum: checksum(source), bucket: "private-bucket",
        });
        mocks.storage.getObjectStream.mockResolvedValueOnce({
            stream: Readable.from(source), contentLength: source.length,
        });

        await processPdfJob(job);

        expect(mocks.tx.pdfGenerationJob.updateMany).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({
                status: "FAILED",
                lastErrorCode: "SOURCE_PAGE_LIMIT_EXCEEDED",
                lastError: "Source PDF page count exceeds the configured limit",
            }),
        }));
        expect(mocks.logger.warn).toHaveBeenCalledWith(expect.objectContaining({
            errorCode: "SOURCE_PAGE_LIMIT_EXCEEDED",
        }), "PDF generation attempt failed");
        expect(JSON.stringify(mocks.logger.warn.mock.calls)).not.toContain(source.toString("utf8"));
    }, 30_000);

    it("publishes verified appearance images for typed, drawn, and uploaded marks", async () => {
        const revision = await mocks.prisma.envelopeRevision.findFirst();
        const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aOscAAAAASUVORK5CYII=", "base64");
        const methods = ["TYPED", "DRAWN", "UPLOADED"] as const;
        for (const [index, method] of methods.entries()) {
            for (const [offset, purpose] of ["SIGNATURE", "INITIALS"].entries()) {
                const fieldId = `${method}-${purpose}`;
                revision.snapshot.fields.push({
                    id: fieldId, type: purpose, recipientId: "recipient-record", pageNumber: 1,
                    x: 0.1 + offset * 0.5, y: 0.1 + index * 0.2, width: 0.3, height: 0.1,
                    required: true, readOnly: false, valueSource: "MANUAL", configuration: null,
                    radioGroupId: null, label: null,
                });
                const asset = {
                    id: `asset-${fieldId}`, objectKey: `assets/signing-recipients/recipient/sessions/session/${fieldId}.png`,
                    bucket: "private-bucket", purpose, mimeType: "image/png", sizeBytes: BigInt(png.length),
                    checksum: checksum(png), ownerId: null, status: "READY", deletedAt: null, verifiedAt: new Date(),
                };
                const appearance = {
                    type: method, adoptedText: method === "TYPED" ? "Alex" : null,
                    styleId: method === "TYPED" ? "SCRIPT_2" : null,
                    renderingVersion: method === "DRAWN" ? 1 : SIGNATURE_IMAGE_RENDERING_VERSION,
                };
                revision.fieldValues.push({
                    fieldId, recipientId: "recipient-record", revisionRecipientId: "recipient", status: "SUBMITTED",
                    value: null, signatureArtifactId: fieldId, signatureArtifact: {
                        ...appearance, id: fieldId, assetId: asset.id, asset,
                        envelopeRevisionId: revision.id, revisionRecipientId: "recipient",
                        checksum: signatureImageChecksum(appearance, asset),
                    },
                });
                objects.set(asset.objectKey, png);
            }
        }

        await processPdfJob(job);

        expect(mocks.tx.finalizationArtifact.createMany).toHaveBeenCalledOnce();
        const signedAsset = mocks.tx.fileAsset.create.mock.calls[0][0].data;
        const pdf = await PDFDocument.load(objects.get(signedAsset.objectKey)!);
        const images = pdf.getPage(0).node.Resources()?.lookup(PDFName.of("XObject"), PDFDict);
        expect(images?.keys()).toHaveLength(6);
    }, 30_000);

    it("fences a stale worker before writing metadata and removes only unreferenced staging objects", async () => {
        mocks.prisma.pdfGenerationJob.updateMany.mockResolvedValue({ count: 0 });
        mocks.tx.pdfGenerationJob.updateMany.mockResolvedValue({ count: 0 });
        await processPdfJob(job);
        expect(mocks.tx.fileAsset.create).not.toHaveBeenCalled();
        expect(mocks.tx.outboxEvent.create).not.toHaveBeenCalled();
        expect(mocks.storage.uploadStream).not.toHaveBeenCalled();
        expect(objects.size).toBe(0);
    });

    it("requeues a storage failure and lets a subsequent claim publish under fresh keys", async () => {
        mocks.storage.uploadStream.mockRejectedValueOnce(new Error("Temporary storage failure"));
        await processPdfJob(job);
        expect(mocks.prisma.pdfGenerationJob.updateMany).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ status: "PENDING", lastErrorCode: "PDF_GENERATION_FAILED" }),
        }));
        const failedKey = mocks.storage.uploadStream.mock.calls[0]?.[0].key;
        await processPdfJob({ ...job, claimVersion: 2, lockToken: "new-owner", attempts: 2 });
        expect(mocks.tx.finalizationArtifact.createMany).toHaveBeenCalledTimes(1);
        expect(objects.size).toBe(2);
        expect(objects.has(failedKey)).toBe(false);
    }, 30_000);

    it("records a terminal PDF failure once when the active worker transitions the job", async () => {
        mocks.storage.uploadStream.mockRejectedValue(new Error("Private upstream detail"));
        const finalAttempt = { ...job, attempts: job.maxAttempts };
        await processPdfJob(finalAttempt);
        mocks.tx.pdfGenerationJob.updateMany.mockResolvedValue({ count: 0 });
        await processPdfJob(finalAttempt);
        expect(mocks.tx.auditEvent.create).toHaveBeenCalledOnce();
        expect(mocks.tx.auditEvent.create.mock.calls[0][0].data).toMatchObject({
            eventType: "PDF_GENERATION_FAILED", actorType: "SYSTEM",
            envelopeRevisionId: job.envelopeRevisionId, entityId: job.id,
        });
        expect(JSON.stringify(mocks.tx.auditEvent.create.mock.calls)).not.toContain("Private upstream detail");
    }, 30_000);

    it("reuses the verified signed-PDF checkpoint after certificate upload fails", async () => {
        mocks.storage.uploadStream.mockImplementationOnce(async ({ key, body }: { key: string; body: Readable }) => {
            const parts: Buffer[] = [];
            for await (const part of body) parts.push(Buffer.from(part));
            objects.set(key, Buffer.concat(parts));
        }).mockRejectedValueOnce(new Error("Certificate upload failed"));

        await processPdfJob(job);
        const checkpoint = mocks.prisma.jobState.signedCheckpoint as { objectKey: string; checksumSha256: string };
        expect(objects.has(checkpoint.objectKey)).toBe(true);

        await processPdfJob({ ...job, claimVersion: 2, lockToken: "retry-owner", attempts: 2 });
        expect(mocks.storage.getObjectStream).toHaveBeenCalledTimes(4);
        expect(mocks.storage.uploadStream).toHaveBeenCalledTimes(3);
        expect(objects.size).toBe(2);
        expect(objects.has(checkpoint.objectKey)).toBe(true);
    }, 30_000);

    it("preserves both verified artifacts when database publication fails", async () => {
        mocks.tx.outboxEvent.create.mockRejectedValueOnce(new Error("Publication transaction failed"));
        await processPdfJob(job);
        expect(objects.size).toBe(2);
        expect(mocks.prisma.jobState.signedCheckpoint).toMatchObject({
            certificateCheckpoint: expect.objectContaining({ checksumSha256: expect.any(String) }),
        });

        await processPdfJob({ ...job, claimVersion: 2, lockToken: "retry-owner", attempts: 2 });
        expect(mocks.storage.uploadStream).toHaveBeenCalledTimes(2);
        expect(objects.size).toBe(2);
        expect(mocks.tx.finalizationArtifact.createMany).toHaveBeenCalledTimes(2);
    }, 30_000);
});
