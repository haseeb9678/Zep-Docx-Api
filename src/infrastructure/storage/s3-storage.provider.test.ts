import { describe, expect, it } from "vitest";
import { createS3StorageProvider } from "./s3-storage.provider.js";

describe("S3-compatible storage adapter", () => {
    const provider = createS3StorageProvider({
        endpoint: "https://objects.example.invalid",
        region: "us-east-1",
        forcePathStyle: true,
        accessKeyId: "test-access-key",
        secretAccessKey: "test-secret-key",
    });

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

        expect(result.requiredHeaders).toEqual({ "Content-Type": "application/pdf" });
        expect(url.pathname).toBe("/private-bucket/temporary/user-id/asset-id/upload");
        expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
        expect(signedHeaders).toEqual(["content-length", "content-type", "host"]);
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
});
