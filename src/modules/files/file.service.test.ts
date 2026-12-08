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
        deleteObject: vi.fn(),
    },
    prisma: {
        fileAsset: {
            updateMany: vi.fn(),
            findFirstOrThrow: vi.fn(),
        },
        auditEvent: { create: vi.fn() },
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

const ownerId = "15bd59b8-e132-4636-9558-1fa893b14044";
const assetId = "82c3d20e-f51f-4565-8529-6da4c145bc47";
const temporaryKey = `temporary/users/${ownerId}/${assetId}/upload`;
const finalKey = `assets/users/${ownerId}/${assetId}/version.pdf`;

const createAsset = (status: "PENDING" | "UPLOADED" | "READY") => ({
    id: assetId,
    ownerId,
    provider: "NEON",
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
            })
        );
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
            .mockResolvedValueOnce(pending)
            .mockResolvedValueOnce(claimed);
        mocks.storage.headObject.mockResolvedValue({
            contentLength: pdf.length,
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

        const result = await fileService.confirmUpload(ownerId, assetId);

        expect(result.status).toBe("READY");
        expect(result.sizeBytes).toBe(String(pdf.length));
        expect(mocks.storage.uploadStream).toHaveBeenCalledWith(
            expect.objectContaining({
                bucket: "private-bucket",
                key: finalKey,
                contentType: "application/pdf",
                metadata: { sha256: expect.any(String) },
            })
        );
        expect(mocks.storage.uploadStream.mock.calls[0][0].key)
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

    it("does not promote a corrupted PDF and marks the pending claim failed", async () => {
        const invalid = Buffer.from("%PDF-not-valid");
        const pending = { ...createAsset("PENDING"), sizeBytes: BigInt(invalid.length) };
        const claimed = { ...pending, status: "UPLOADED" as const, updatedAt: new Date() };
        mocks.repository.findOwnedAsset
            .mockResolvedValueOnce(pending)
            .mockResolvedValueOnce(claimed);
        mocks.storage.headObject.mockResolvedValue({
            contentLength: invalid.length,
            metadata: {},
        });
        mocks.storage.getObjectStream.mockResolvedValue({
            stream: Readable.from([invalid]),
            contentLength: invalid.length,
        });

        await expect(fileService.confirmUpload(ownerId, assetId)).rejects
            .toMatchObject({ code: "BAD_USER_INPUT" });

        expect(mocks.storage.uploadStream).not.toHaveBeenCalled();
        expect(mocks.prisma.fileAsset.updateMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({ status: "UPLOADED" }),
                data: { status: "FAILED" },
            })
        );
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
});
