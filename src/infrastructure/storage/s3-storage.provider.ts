import { Readable } from "node:stream";
import {
    AbortMultipartUploadCommand,
    CopyObjectCommand,
    DeleteObjectCommand,
    GetObjectCommand,
    HeadObjectCommand,
    PutObjectCommand,
    S3Client,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NodeHttpHandler } from "@smithy/node-http-handler";

import type { StorageProvider } from "./storage.types.js";

export class S3StorageProvider implements StorageProvider {
    constructor(private readonly client: S3Client) { }

    async createPresignedUploadUrl(input: Parameters<
        StorageProvider["createPresignedUploadUrl"]
    >[0]) {
        const url = await getSignedUrl(
            this.client,
            new PutObjectCommand({
                Bucket: input.bucket,
                Key: input.key,
                ContentType: input.contentType,
                ContentLength: input.sizeBytes,
                IfNoneMatch: "*",
            }),
            {
                expiresIn: input.expiresInSeconds,
                signableHeaders: new Set(["content-type", "content-length", "if-none-match"]),
            }
        );

        return {
            url,
            requiredHeaders: { "Content-Type": input.contentType, "If-None-Match": "*" },
        };
    }

    async createPresignedDownloadUrl(input: Parameters<
        StorageProvider["createPresignedDownloadUrl"]
    >[0]): Promise<string> {
        return getSignedUrl(
            this.client,
            new GetObjectCommand({
                Bucket: input.bucket,
                Key: input.key,
                ResponseContentType: input.mimeType ?? "application/pdf",
                ResponseContentDisposition: contentDisposition(
                    input.filename,
                    input.disposition ?? "inline",
                ),
                ResponseCacheControl: "private, no-store",
            }),
            { expiresIn: input.expiresInSeconds }
        );
    }

    async headObject(
        input: Parameters<StorageProvider["headObject"]>[0]
    ) {
        const result = await this.client.send(
            new HeadObjectCommand({
                Bucket: input.bucket,
                Key: input.key,
                ChecksumMode: "ENABLED",
            }),
            { abortSignal: input.signal }
        );

        if (result.ContentLength === undefined) {
            throw new Error(
                "Storage object response did not include its size"
            );
        }

        return {
            contentLength: result.ContentLength,
            contentType: result.ContentType,
            metadata: result.Metadata ?? {},
            eTag: result.ETag,
            versionId: result.VersionId,
            checksumSha256: result.ChecksumSHA256,
            checksumType: result.ChecksumType,
        };
    }

    async getObjectStream(
        input: Parameters<
            StorageProvider["getObjectStream"]
        >[0]
    ) {
        const result = await this.client.send(
            new GetObjectCommand({
                Bucket: input.bucket,
                Key: input.key,
                VersionId: input.versionId,
                IfMatch: input.ifMatch,
            }),
            { abortSignal: input.signal }
        );

        if (!result.Body || result.ContentLength === undefined) {
            throw new Error(
                "Storage object response was incomplete"
            );
        }

        const stream = result.Body instanceof Readable
            ? result.Body
            : Readable.from(
                result.Body as AsyncIterable<Uint8Array>
            );

        return {
            stream,
            contentLength: result.ContentLength,
            contentType: result.ContentType,
            eTag: result.ETag,
            versionId: result.VersionId,
        };
    }

    async uploadStream(input: Parameters<
        StorageProvider["uploadStream"]
    >[0]): Promise<void> {
        if (input.key.startsWith("artifacts/")) {
            const sha256 = input.metadata?.checksumSha256;
            await this.client.send(new PutObjectCommand({
                Bucket: input.bucket,
                Key: input.key,
                Body: input.body,
                ContentLength: input.contentLength,
                ContentType: input.contentType,
                Metadata: input.metadata,
                ChecksumSHA256: sha256 ? Buffer.from(sha256, "hex").toString("base64") : undefined,
                IfNoneMatch: "*",
            }), { abortSignal: input.signal });
            return;
        }
        const abortController = new AbortController();
        const abort = (): void => abortController.abort(input.signal?.reason);
        input.signal?.addEventListener("abort", abort, { once: true });
        if (input.signal?.aborted) abort();

        const upload = new Upload({
            client: this.client,
            params: {
                Bucket: input.bucket,
                Key: input.key,
                Body: input.body,
                ContentLength: input.contentLength,
                ContentType: input.contentType,
                ...(input.metadata && { Metadata: input.metadata }),
            },
            queueSize: 2,
            partSize: 5 * 1024 * 1024,
            leavePartsOnError: false,
            abortController,
        });

        try {
            await upload.done();
        } finally {
            input.signal?.removeEventListener("abort", abort);
        }
    }

    async copyObject(
        input: Parameters<StorageProvider["copyObject"]>[0]
    ): Promise<void> {
        const encodedKey = input.sourceKey
            .split("/")
            .map(encodeURIComponent)
            .join("/");

        const versionQuery = input.sourceVersionId
            ? `?versionId=${encodeURIComponent(input.sourceVersionId)}`
            : "";

        const copySource =
            `${input.sourceBucket}/${encodedKey}${versionQuery}`;

        await this.client.send(
            new CopyObjectCommand({
                Bucket: input.bucket,
                Key: input.key,
                CopySource: copySource,
                CopySourceIfMatch: input.sourceETag,
                IfNoneMatch: input.ifNoneMatch,
                ChecksumAlgorithm: "SHA256",

                ...(input.metadata !== undefined
                    ? {
                        MetadataDirective: "REPLACE" as const,
                        Metadata: input.metadata,
                        ContentType: input.contentType,
                    }
                    : {
                        MetadataDirective: "COPY" as const,
                    }),
            }),
            { abortSignal: input.signal }
        );
    }

    async deleteObject(input: Parameters<
        StorageProvider["deleteObject"]
    >[0]): Promise<void> {
        await this.client.send(
            new DeleteObjectCommand({ Bucket: input.bucket, Key: input.key }),
            { abortSignal: input.signal }
        );
    }

    async abortMultipartUpload(input: Parameters<
        StorageProvider["abortMultipartUpload"]
    >[0]): Promise<void> {
        await this.client.send(
            new AbortMultipartUploadCommand({
                Bucket: input.bucket,
                Key: input.key,
                UploadId: input.uploadId,
            }),
            { abortSignal: input.signal }
        );
    }
}

const contentDisposition = (
    filename: string,
    disposition: "inline" | "attachment",
): string => {
    const safeName = filename
        .replace(/[\u0000-\u001f\u007f"\\]/g, "_")
        .slice(0, 255);
    const fallback = safeName.replace(/[^\x20-\x7e]/g, "_");
    const encoded = encodeURIComponent(safeName).replace(
        /['()*]/g,
        (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`
    );
    return `${disposition}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
};

export const createS3StorageProvider = (region: string): S3StorageProvider => {
    const client = new S3Client({
        region,
        requestHandler: new NodeHttpHandler({
            connectionTimeout: 5_000,
            socketTimeout: 20_000,
            requestTimeout: 30_000,
        }),
        maxAttempts: 3,
        retryMode: "standard",
        requestChecksumCalculation: "WHEN_REQUIRED",
    });
    return new S3StorageProvider(client);
};
