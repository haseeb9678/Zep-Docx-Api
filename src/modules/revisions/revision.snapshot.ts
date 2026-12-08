import { env } from "../../config/env.js";
import { AppError } from "../../common/errors/app.error.js";
import { canonicalDate, sha256Canonical } from "./revision.canonical.js";

interface SnapshotEnvelope {
    id: string;
    title: string;
    subject: string;
    message: string | null;
    signingMode: "SEQUENTIAL" | "PARALLEL";
    configurationVersion: number;
    expiresAt: Date | null;
    document: {
        id: string;
        sourceAssetId: string;
        name: string;
        pageCount: number;
        sourceAsset: {
            objectKey: string;
            checksum: string | null;
            pdfPageCount: number | null;
        };
    } | null;
}

interface SnapshotRecipient {
    id: string;
    name: string;
    email: string;
    role: "SIGNER" | "APPROVER" | "CC";
    signingOrder: number;
}

interface SnapshotField {
    id: string;
    recipientId: string;
    type: string;
    label: string | null;
    placeholder: string | null;
    pageNumber: number;
    x: number;
    y: number;
    width: number;
    height: number;
    required: boolean;
    readOnly: boolean;
    valueSource: string;
    configuration: unknown;
    radioGroupId: string | null;
}

export const buildRevisionSnapshot = (
    envelope: SnapshotEnvelope,
    recipients: readonly SnapshotRecipient[],
    fields: readonly SnapshotField[],
    revisionNumber: number
) => {
    const document = envelope.document
        ? {
            id: envelope.document.id,
            assetId: envelope.document.sourceAssetId,
            name: envelope.document.name,
            storageKey: envelope.document.sourceAsset.objectKey,
            checksum: envelope.document.sourceAsset.checksum,
            pageCount: envelope.document.pageCount,
        }
        : null;

    const content = {
        envelopeId: envelope.id,
        title: envelope.title,
        subject: envelope.subject,
        message: envelope.message,
        signingMode: envelope.signingMode,
        expiresAt: canonicalDate(envelope.expiresAt),
        document,
        recipients: [...recipients].sort((a, b) =>
            a.signingOrder - b.signingOrder ||
            a.id.localeCompare(b.id)
        ).map((recipient) => ({
            id: recipient.id,
            name: recipient.name,
            email: recipient.email,
            role: recipient.role,
            signingOrder: recipient.signingOrder,
        })),
        fields: [...fields].sort((a, b) =>
            a.pageNumber - b.pageNumber ||
            a.id.localeCompare(b.id)
        ).map((field) => ({
            id: field.id,
            recipientId: field.recipientId,
            type: field.type,
            label: field.label,
            placeholder: field.placeholder,
            pageNumber: field.pageNumber,
            x: field.x,
            y: field.y,
            width: field.width,
            height: field.height,
            required: field.required,
            readOnly: field.readOnly,
            valueSource: field.valueSource,
            configuration: field.configuration,
            radioGroupId: field.radioGroupId,
        })),
    };

    const contentHash = sha256Canonical(content);
    const snapshot = {
        schemaVersion: 1,
        revisionNumber,
        configurationVersion: envelope.configurationVersion,
        contentHash,
        ...content,
        expiresAt: canonicalDate(envelope.expiresAt),
    };

    const serialized = JSON.stringify(snapshot);
    if (Buffer.byteLength(serialized, "utf8") > env.MAX_REVISION_SNAPSHOT_BYTES) {
        throw new AppError(
            "Revision snapshot exceeds the configured size limit",
            413,
            "PAYLOAD_TOO_LARGE"
        );
    }
    return {
        snapshot,
        contentHash,
        snapshotHash: sha256Canonical(snapshot),
    };
};
