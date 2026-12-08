import type { PdfProcessingStage } from "./pdf-job-policy.js";

export interface FinalizationStatusView {
    revisionId: string;
    signingStatus: "COMPLETED" | "IN_PROGRESS";
    finalizationStatus: "NOT_REQUIRED" | "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED";
    requiredRecipientCount: number;
    completedRecipientCount: number;
    signedDocumentAvailable: boolean;
    auditCertificateAvailable: boolean;
    progressPercent: number;
    processingStage: PdfProcessingStage;
    processingMessage: string;
    attemptCount: number;
    startedAt: string | null;
    updatedAt: string | null;
    canRetry: boolean;
    errorCode: string | null;
}

export interface FinalizationArtifactView {
    artifactType: "SIGNED_PDF" | "AUDIT_CERTIFICATE" | "COMBINED_PACKAGE";
    filename: string;
    mimeType: string;
    sizeBytes: string;
    pageCount: number | null;
    checksumSha256: string;
    renderingVersion: number;
    publishedAt: string;
}

export interface CompletionLinkInfoView {
    title: string;
    revisionNumber: number;
    canDownloadAuditCertificate: boolean;
    signedDocumentAvailable: boolean;
    auditCertificateAvailable: boolean;
    finalizationStatus: FinalizationStatusView["finalizationStatus"];
    requiredRecipientCount: number;
    completedRecipientCount: number;
    progressPercent: number;
    processingStage: PdfProcessingStage;
    processingMessage: string;
    attemptCount: number;
    startedAt: string | null;
    updatedAt: string | null;
}
