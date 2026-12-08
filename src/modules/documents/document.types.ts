import type { Prisma } from "../../generated/prisma/client.js";

export interface DocumentAuditContext {
    ipAddress?: string;
    userAgent?: string;
    requestId?: string;
}

export interface DocumentAssetView {
    id: string;
    originalFilename: string;
    mimeType: string;
    sizeBytes: string;
    checksum: string;
    verifiedAt: string;
}

export interface DocumentView {
    id: string;
    envelopeId: string;
    sourceAssetId: string;
    name: string;
    pageCount: number;
    sourceAsset: DocumentAssetView;
    createdAt: string;
    updatedAt: string;
}

export interface DocumentMutationResult {
    document: DocumentView | null;
    configurationVersion: number;
}

export type DocumentRecord = Prisma.DocumentGetPayload<{
    select: typeof documentSelect;
}>;

export const documentSelect = {
    id: true,
    envelopeId: true,
    sourceAssetId: true,
    name: true,
    pageCount: true,
    createdAt: true,
    updatedAt: true,
    sourceAsset: {
        select: {
            id: true,
            originalFilename: true,
            mimeType: true,
            sizeBytes: true,
            checksum: true,
            verifiedAt: true,
        },
    },
} satisfies Prisma.DocumentSelect;
