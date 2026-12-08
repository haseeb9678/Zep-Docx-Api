import { AppError } from "../../common/errors/app.error.js";
import type { DocumentRecord, DocumentView } from "./document.types.js";

export const toDocumentView = (document: DocumentRecord): DocumentView => {
    if (!document.sourceAsset.checksum || !document.sourceAsset.verifiedAt) {
        throw new AppError(
            "Document source asset is missing verified metadata",
            500,
            "INTERNAL_SERVER_ERROR"
        );
    }

    return {
        id: document.id,
        envelopeId: document.envelopeId,
        sourceAssetId: document.sourceAssetId,
        name: document.name,
        pageCount: document.pageCount,
        sourceAsset: {
            id: document.sourceAsset.id,
            originalFilename: document.sourceAsset.originalFilename,
            mimeType: document.sourceAsset.mimeType,
            sizeBytes: document.sourceAsset.sizeBytes.toString(),
            checksum: document.sourceAsset.checksum,
            verifiedAt: document.sourceAsset.verifiedAt.toISOString(),
        },
        createdAt: document.createdAt.toISOString(),
        updatedAt: document.updatedAt.toISOString(),
    };
};
