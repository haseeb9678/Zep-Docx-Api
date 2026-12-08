import type { FileAsset } from "../../generated/prisma/client.js";

export interface FileAuditContext {
    ipAddress?: string;
    userAgent?: string;
    requestId?: string;
}

export interface FileAssetView {
    id: string;
    ownerId: string | null;
    originalFilename: string;
    mimeType: string;
    sizeBytes: string;
    checksum: string | null;
    pageCount: number | null;
    purpose: FileAsset["purpose"];
    status: FileAsset["status"];
    verifiedAt: string | null;
    uploadExpiresAt: string | null;
    createdAt: string;
}

export const toFileAssetView = (asset: FileAsset): FileAssetView => ({
    id: asset.id,
    ownerId: asset.ownerId,
    originalFilename: asset.originalFilename,
    mimeType: asset.mimeType,
    sizeBytes: asset.sizeBytes.toString(),
    checksum: asset.checksum,
    pageCount: asset.pdfPageCount,
    purpose: asset.purpose,
    status: asset.status,
    verifiedAt: asset.verifiedAt?.toISOString() ?? null,
    uploadExpiresAt: asset.uploadExpiresAt?.toISOString() ?? null,
    createdAt: asset.createdAt.toISOString(),
});
