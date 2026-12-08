import { createHash } from "node:crypto";

export const SIGNATURE_IMAGE_RENDERING_VERSION = 2;

interface SignatureAppearance {
    type: string;
    adoptedText: string | null;
    styleId: string | null;
    renderingVersion: number;
}

export const signatureImageChecksum = (
    appearance: SignatureAppearance,
    asset: { purpose: string; checksum: string },
): string => {
    // Existing image artifacts store the image checksum directly.
    if (appearance.renderingVersion === 1) return asset.checksum;

    return createHash("sha256").update(JSON.stringify({
        renderingVersion: appearance.renderingVersion,
        type: appearance.type,
        adoptedText: appearance.adoptedText,
        styleId: appearance.styleId,
        purpose: asset.purpose,
        imageChecksum: asset.checksum,
    })).digest("hex");
};
