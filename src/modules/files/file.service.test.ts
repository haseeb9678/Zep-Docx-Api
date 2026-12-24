import { Readable } from "node:stream";
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PDFDocument } from "pdf-lib";

const mocks = vi.hoisted(() => ({
    repository: {
        findOwnedAsset: vi.fn(),
        findOwnedAssetIncludingDeleted: vi.fn(),
        updateOwnedAsset: vi.fn(),
    },
    storage: {
        headObject: vi.fn(),
        getObjectStream: vi.fn(),
        uploadStream: vi.fn(),
        copyObject: vi.fn(),
        deleteObject: vi.fn(),
    },
    prisma: {
        fileAsset: {
            updateMany: vi.fn(),
            findFirstOrThrow: vi.fn(),
        },
        auditEvent: { create: vi.fn() },
        outboxEvent: { create: vi.fn(), updateMany: vi.fn() },
        $transaction: vi.fn(),
    },
}));

vi.mock("./file.repository.js", () => ({
    fileRepository: mocks.repository,
}));
vi.mock("../../infrastructure/storage/storage.service.js", () => ({
    getStorageProvider: () => mocks.storage,
}));
vi.mock("../../infrastructure/database/prisma.js", () => ({
    prisma: mocks.prisma,
}));

import { fileService } from "./file.service.js";
import { dispatchCommittedJobs } from "../../common/jobs/job-dispatch.js";
vi.mock("../../common/jobs/job-dispatch.js", () => ({ dispatchCommittedJobs: vi.fn() }));

const ownerId = "15bd59b8-e132-4636-9558-1fa893b14044";
const assetId = "82c3d20e-f51f-4565-8529-6da4c145bc47";
const temporaryKey = `temporary/users/${ownerId}/${assetId}/upload`;
const finalKey = `assets/users/${ownerId}/${assetId}/version.pdf`;

const createAsset = (status: "PENDING" | "UPLOADED" | "READY") => ({
    id: assetId,
    ownerId,
    provider: "AWS_S3",
    bucket: "private-bucket",
    objectKey: finalKey,
    temporaryObjectKey: temporaryKey,
    originalFilename: "agreement.pdf",
    mimeType: "application/pdf",
    sizeBytes: 1024n,
    checksum: null,
    purpose: "SOURCE_PDF",
    status,
    verifiedAt: null,
    uploadExpiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    temporaryCleanedAt: null,
});

const createPdf = async (): Promise<Buffer> => {
    const document = await PDFDocument.create();
    document.addPage();
    return Buffer.from(await document.save());
};

describe("file upload confirmation", () => {
    beforeEach(() => {
        vi.resetAllMocks();
        mocks.prisma.$transaction.mockImplementation(async (operation) =>
            operation({
                fileAsset: {
                    updateMany: mocks.prisma.fileAsset.updateMany,
                    findFirstOrThrow: mocks.prisma.fileAsset.findFirstOrThrow,
                },
                auditEvent: { create: mocks.prisma.auditEvent.create },
                outboxEvent: mocks.prisma.outboxEvent,
            })
        );
        mocks.prisma.outboxEvent.updateMany.mockResolvedValue({ count: 1 });
        mocks.repository.updateOwnedAsset.mockResolvedValue({ count: 1 });
        mocks.storage.headObject.mockResolvedValue({ contentLength: 1024 });
        mocks.storage.uploadStream.mockResolvedValue(undefined);
        mocks.storage.deleteObject.mockResolvedValue(undefined);
        mocks.prisma.fileAsset.updateMany.mockResolvedValue({ count: 1 });
        mocks.prisma.auditEvent.create.mockResolvedValue({});
    });

    it("promotes a valid PDF to the immutable key and returns a string size", async () => {
        const pdf = await createPdf();
        const checksum = createHash("sha256").update(pdf).digest("hex");
        const pending = { ...createAsset("PENDING"), sizeBytes: BigInt(pdf.length) };
        const claimed = {
            ...pending,
            status: "UPLOADED" as const,
            updatedAt: new Date(),
        };
        mocks.repository.findOwnedAsset
            .mockResolvedValue(claimed);
        mocks.storage.headObject.mockResolvedValue({
            contentLength: pdf.length,
            contentType: "application/pdf",
            metadata: {},
        });
        mocks.storage.getObjectStream.mockImplementation(async ({ key }) => ({
            stream: Readable.from([pdf]),
            contentLength: pdf.length,
            key,
        }));
        mocks.prisma.fileAsset.findFirstOrThrow.mockResolvedValue({
            ...claimed,
            status: "READY",
            checksum,
            verifiedAt: new Date(),
        });

        const result = await fileService.verifyUpload(ownerId, assetId, assetId, "attempt-token", "source-version", '"source-etag"');

        expect(result.status).toBe("READY");
        expect(result.sizeBytes).toBe(String(pdf.length));
        expect(mocks.storage.copyObject).toHaveBeenCalledWith(
            expect.objectContaining({
                bucket: "private-bucket",
                key: finalKey,
                ifNoneMatch: "*",
                sourceVersionId: "source-version",
                sourceETag: '"source-etag"',
                contentType: "application/pdf",
                metadata: { sha256: expect.any(String) },
            })
        );
        expect(mocks.storage.copyObject.mock.calls[0][0].key)
            .not.toBe(temporaryKey);
        expect(mocks.prisma.auditEvent.create).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({
                    eventType: "FILE_UPLOAD_CONFIRMED",
                    entityId: assetId,
                }),
            })
        );
    });

    it("does not promote a corrupted PDF and leaves failure classification to the durable worker", async () => {
        const invalid = Buffer.from("%PDF-not-valid");
        const pending = { ...createAsset("PENDING"), sizeBytes: BigInt(invalid.length) };
        const claimed = { ...pending, status: "UPLOADED" as const, updatedAt: new Date() };
        mocks.repository.findOwnedAsset
            .mockResolvedValue(claimed);
        mocks.storage.headObject.mockResolvedValue({
            contentLength: invalid.length,
            contentType: "application/pdf",
            metadata: {},
        });
        mocks.storage.getObjectStream.mockResolvedValue({
            stream: Readable.from([invalid]),
            contentLength: invalid.length,
        });

        await expect(fileService.verifyUpload(ownerId, assetId, assetId, "attempt-token", "source-version", '"etag"')).rejects
            .toMatchObject({ code: "BAD_USER_INPUT" });

        expect(mocks.storage.uploadStream).not.toHaveBeenCalled();
        expect(mocks.prisma.fileAsset.updateMany).not.toHaveBeenCalled();
    });

    it("does not sign a download for an asset belonging to a different user", async () => {
        const otherUserId = "8900cf83-0aaa-43d4-b984-aed17e4661c4";
        mocks.repository.findOwnedAsset.mockResolvedValue(null);
        await expect(fileService.requestDownload(otherUserId, assetId)).rejects.toMatchObject({ code: "NOT_FOUND" });
        expect(mocks.repository.findOwnedAsset).toHaveBeenCalledWith(otherUserId, assetId);
        expect(mocks.prisma.auditEvent.create).not.toHaveBeenCalled();
    });

    it("returns an already-ready asset without touching storage", async () => {
        const ready = {
            ...createAsset("READY"),
            checksum: "a".repeat(64),
            verifiedAt: new Date(),
        };
        mocks.repository.findOwnedAsset.mockResolvedValue(ready);

        const result = await fileService.confirmUpload(ownerId, assetId);

        expect(result.status).toBe("READY");
        expect(mocks.storage.headObject).not.toHaveBeenCalled();
        expect(mocks.storage.uploadStream).not.toHaveBeenCalled();
    });

    it("durably schedules verification without reading PDF bytes", async () => {
        const pending = createAsset("PENDING");
        mocks.repository.findOwnedAsset.mockResolvedValueOnce(pending).mockResolvedValue({ ...pending, status: "UPLOADED" });
        mocks.storage.headObject.mockResolvedValue({ contentLength: 1024, contentType: "application/pdf", versionId: "v1", eTag: '"etag"' });
        await expect(fileService.confirmUpload(ownerId, assetId)).resolves.toMatchObject({ status: "UPLOADED" });
        expect(mocks.prisma.outboxEvent.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
            id: assetId, aggregateId: assetId, payload: { ownerId, versionId: "v1", eTag: '"etag"', audit: {} },
        }) }));
        expect(mocks.storage.getObjectStream).not.toHaveBeenCalled();
        expect(dispatchCommittedJobs).toHaveBeenCalledWith({ fileJobId: assetId });
    });

    it("returns current processing status for duplicate confirmation even after upload expiry", async () => {
        mocks.repository.findOwnedAsset.mockResolvedValue({ ...createAsset("UPLOADED"), uploadExpiresAt: new Date(0) });
        await expect(fileService.confirmUpload(ownerId, assetId)).resolves.toMatchObject({ status: "UPLOADED" });
        expect(mocks.storage.headObject).not.toHaveBeenCalled();
        expect(mocks.prisma.outboxEvent.create).not.toHaveBeenCalled();
    });

    it("does not create a second job when concurrent confirmation loses the state transition", async () => {
        const pending = createAsset("PENDING");
        mocks.repository.findOwnedAsset.mockResolvedValueOnce(pending).mockResolvedValue({ ...pending, status: "UPLOADED" });
        mocks.storage.headObject.mockResolvedValue({ contentLength: 1024, contentType: "application/pdf", versionId: "v1", eTag: '"etag"' });
        mocks.prisma.fileAsset.updateMany.mockResolvedValue({ count: 0 });
        await expect(fileService.confirmUpload(ownerId, assetId)).resolves.toMatchObject({ status: "UPLOADED" });
        expect(mocks.prisma.outboxEvent.create).not.toHaveBeenCalled();
    });

    it.each(["FULL_OBJECT", "COMPOSITE", undefined])("verifies destination checksum type %s without redundant GETs", async checksumType => {
        const pdf = await createPdf();
        const checksum = createHash("sha256").update(pdf).digest("hex");
        const claim = { ...createAsset("UPLOADED"), sizeBytes: BigInt(pdf.length) };
        mocks.repository.findOwnedAsset.mockResolvedValue(claim);
        mocks.storage.getObjectStream.mockImplementation(async () => ({ stream: Readable.from([pdf]), contentLength: pdf.length }));
        mocks.storage.headObject.mockResolvedValue({ contentLength: pdf.length, checksumType,
            checksumSha256: Buffer.from(checksum, "hex").toString("base64"), metadata: { sha256: "untrusted" } });
        mocks.prisma.fileAsset.findFirstOrThrow.mockResolvedValue({ ...claim, status: "READY", checksum });
        await fileService.verifyUpload(ownerId, assetId, assetId, "attempt", "version", '"etag"');
        expect(mocks.storage.getObjectStream).toHaveBeenCalledTimes(checksumType === "FULL_OBJECT" ? 1 : 2);
        expect(mocks.storage.uploadStream).not.toHaveBeenCalled();
    });

    it.each([true, false])("rejects mismatched destination hashes (authoritative checksum: %s)", async authoritative => {
        const pdf = await createPdf();
        mocks.repository.findOwnedAsset.mockResolvedValue({ ...createAsset("UPLOADED"), sizeBytes: BigInt(pdf.length) });
        mocks.storage.getObjectStream.mockResolvedValueOnce({ stream: Readable.from([pdf]), contentLength: pdf.length })
            .mockResolvedValueOnce({ stream: Readable.from([Buffer.alloc(pdf.length)]), contentLength: pdf.length });
        mocks.storage.headObject.mockResolvedValue({ contentLength: pdf.length,
            checksumType: authoritative ? "FULL_OBJECT" : "COMPOSITE", checksumSha256: "mismatch", metadata: {} });
        await expect(fileService.verifyUpload(ownerId, assetId, assetId, "attempt", "v1", '"etag"')).rejects.toMatchObject({ code: "BAD_USER_INPUT" });
        expect(mocks.prisma.fileAsset.updateMany).not.toHaveBeenCalled();
        expect(mocks.storage.deleteObject).not.toHaveBeenCalled();
    });

    it("prevents a stale lease from publishing or deleting another attempt's result", async () => {
        const pdf = await createPdf();
        const checksum = createHash("sha256").update(pdf).digest("base64");
        mocks.repository.findOwnedAsset.mockResolvedValue({ ...createAsset("UPLOADED"), sizeBytes: BigInt(pdf.length) });
        mocks.storage.getObjectStream.mockResolvedValue({ stream: Readable.from([pdf]), contentLength: pdf.length });
        mocks.storage.headObject.mockResolvedValue({ contentLength: pdf.length, checksumType: "FULL_OBJECT", checksumSha256: checksum });
        mocks.prisma.outboxEvent.updateMany.mockResolvedValue({ count: 0 });
        await expect(fileService.verifyUpload(ownerId, assetId, assetId, "stale-attempt", "v1", '"etag"')).rejects.toMatchObject({ code: "CONFLICT" });
        expect(mocks.prisma.fileAsset.updateMany).not.toHaveBeenCalled();
        expect(mocks.storage.deleteObject).not.toHaveBeenCalled();
    });

    it("recovers an existing conditional copy without mutating immutable database identity", async () => {
        const pdf = await createPdf();
        const checksum = createHash("sha256").update(pdf).digest("hex");
        const claim = { ...createAsset("UPLOADED"), sizeBytes: BigInt(pdf.length) };
        mocks.repository.findOwnedAsset.mockResolvedValue(claim);
        mocks.storage.copyObject.mockRejectedValue(Object.assign(new Error("Exists"), { name: "PreconditionFailed" }));
        mocks.storage.getObjectStream.mockResolvedValue({ stream: Readable.from([pdf]), contentLength: pdf.length });
        mocks.storage.headObject.mockResolvedValue({ contentLength: pdf.length, checksumType: "FULL_OBJECT", checksumSha256: Buffer.from(checksum, "hex").toString("base64") });
        mocks.prisma.fileAsset.findFirstOrThrow.mockResolvedValue({ ...claim, status: "READY", checksum });
        await expect(fileService.verifyUpload(ownerId, assetId, assetId, "retry", "v1", '"etag"')).resolves.toMatchObject({ status: "READY" });
        expect(mocks.storage.copyObject).toHaveBeenCalledWith(expect.objectContaining({ key: finalKey, ifNoneMatch: "*" }));
        expect(mocks.prisma.fileAsset.updateMany.mock.calls[0][0].data).not.toHaveProperty("objectKey");
        expect(mocks.storage.deleteObject).not.toHaveBeenCalled();
    });
});
