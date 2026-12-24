import { describe, expect, it, vi } from "vitest";
import { S3Client } from "@aws-sdk/client-s3";
import { S3StorageProvider } from "./s3-storage.provider.js";

describe("Amazon S3 storage", () => {
    const provider = new S3StorageProvider(new S3Client({
        region: "us-east-1",
        credentials: { accessKeyId: "test-access-key", secretAccessKey: "test-secret-key" },
        requestChecksumCalculation: "WHEN_REQUIRED",
    }));

    it("presigns a private PUT with the exact content length and PDF type signed", async () => {
        const result = await provider.createPresignedUploadUrl({
            bucket: "private-bucket",
            key: "temporary/user-id/asset-id/upload",
            contentType: "application/pdf",
            sizeBytes: 1024,
            expiresInSeconds: 300,
        });
        const url = new URL(result.url);
        const signedHeaders = url.searchParams.get("X-Amz-SignedHeaders")?.split(";");

        expect(result.requiredHeaders).toEqual({ "Content-Type": "application/pdf", "If-None-Match": "*" });
        expect(url.pathname).toBe("/temporary/user-id/asset-id/upload");
        expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
        expect(signedHeaders).toEqual(["content-length", "content-type", "host", "if-none-match"]);
    });

    it("sanitizes filenames in presigned inline downloads", async () => {
        const url = await provider.createPresignedDownloadUrl({
            bucket: "private-bucket",
            key: "assets/user-id/file-id/version.pdf",
            filename: "agreement\r\n\".pdf",
            expiresInSeconds: 300,
        });
        const parsed = new URL(url);
        const disposition = parsed.searchParams.get("response-content-disposition");

        expect(disposition).toContain("inline;");
        expect(disposition).not.toMatch(/[\r\n]/);
        expect(parsed.searchParams.get("response-cache-control")).toBe("private, no-store");
    });

    it("supports presigned attachment downloads with a sanitized filename", async () => {
        const url = await provider.createPresignedDownloadUrl({
            bucket: "private-bucket",
            key: "artifacts/revision/signed.pdf",
            filename: "signed agreement.pdf",
            disposition: "attachment",
            expiresInSeconds: 300,
        });

        expect(new URL(url).searchParams.get("response-content-disposition"))
            .toContain("attachment;");
    });

    it("copies the exact source version with an ETag precondition and requests SHA-256", async () => {
        const send = vi.fn().mockResolvedValue({});
        const storage = new S3StorageProvider({ send } as unknown as S3Client);
        await storage.copyObject({ bucket: "private-bucket", key: "assets/attempt.pdf", sourceBucket: "private-bucket",
            sourceKey: "temporary/a b/upload", sourceVersionId: "v+/=", sourceETag: '"source-etag"', ifNoneMatch: "*", metadata: { sha256: "digest" } });
        expect(send.mock.calls[0][0].input).toMatchObject({ CopySource: "private-bucket/temporary/a%20b/upload?versionId=v%2B%2F%3D",
            CopySourceIfMatch: '"source-etag"', IfNoneMatch: "*", ChecksumAlgorithm: "SHA256", MetadataDirective: "REPLACE" });
    });

    it("preserves the authoritative checksum type returned by S3", async () => {
        const send = vi.fn().mockResolvedValue({ ContentLength: 104857600, ChecksumType: "FULL_OBJECT", ChecksumSHA256: "s3-sha256", Metadata: { sha256: "untrusted" } });
        const storage = new S3StorageProvider({ send } as unknown as S3Client);
        await expect(storage.headObject({ bucket: "private-bucket", key: "assets/attempt.pdf" })).resolves.toMatchObject({
            contentLength: 104857600, checksumSha256: "s3-sha256", checksumType: "FULL_OBJECT",
        });
        expect(send.mock.calls[0][0].input.ChecksumMode).toBe("ENABLED");
    });
});
