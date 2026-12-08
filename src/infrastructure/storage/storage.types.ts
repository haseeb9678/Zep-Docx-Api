import type { Readable } from "node:stream";

export interface StorageObjectLocation {
    bucket: string;
    key: string;
}

export interface PresignedUpload {
    url: string;
    requiredHeaders: Record<string, string>;
}

export interface StoredObjectMetadata {
    contentLength: number;
    contentType?: string;
    metadata: Record<string, string>;
}

export interface StorageProvider {
    createPresignedUploadUrl(input: StorageObjectLocation & {
        contentType: string;
        sizeBytes: number;
        expiresInSeconds: number;
        signal?: AbortSignal;
    }): Promise<PresignedUpload>;
    createPresignedDownloadUrl(input: StorageObjectLocation & {
        filename: string;
        mimeType?: string;
        disposition?: "inline" | "attachment";
        expiresInSeconds: number;
        signal?: AbortSignal;
    }): Promise<string>;
    headObject(
        input: StorageObjectLocation & { signal?: AbortSignal }
    ): Promise<StoredObjectMetadata>;
    getObjectStream(
        input: StorageObjectLocation & { signal?: AbortSignal }
    ): Promise<{ stream: Readable; contentLength: number }>;
    uploadStream(input: StorageObjectLocation & {
        body: Readable;
        contentLength: number;
        contentType: string;
        metadata?: Record<string, string>;
        signal?: AbortSignal;
    }): Promise<void>;
    copyObject(input: StorageObjectLocation & {
        sourceBucket: string;
        sourceKey: string;
        signal?: AbortSignal;
    }): Promise<void>;
    deleteObject(
        input: StorageObjectLocation & { signal?: AbortSignal }
    ): Promise<void>;
    abortMultipartUpload(input: StorageObjectLocation & {
        uploadId: string;
        signal?: AbortSignal;
    }): Promise<void>;
}
