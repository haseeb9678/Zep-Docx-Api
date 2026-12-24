export function shouldRetryPdfJob(input: {
    permanent: boolean;
    attempts: number;
    maxAttempts: number;
}): boolean {
    return !input.permanent && input.attempts < input.maxAttempts;
}

export function pdfRetryDelayMs(attempts: number, random = Math.random()): number {
    const base = Math.min(3_600_000, 1_000 * 2 ** Math.max(0, attempts - 1));
    const jitter = Math.floor(random * Math.min(30_000, base * 0.25));
    return base + jitter;
}

export type PdfRecoveryAction =
    | "NONE"
    | "QUEUE_MISSING_JOB"
    | "REQUEUE_TRANSIENT_FAILURE"
    | "REQUEUE_MISSING_ARTIFACT"
    | "REVIEW_PUBLISHED_ARTIFACT"
    | "REPAIR_ENVELOPE_STATUS";

export type FinalizationStatus =
    | "NOT_REQUIRED"
    | "PENDING"
    | "PROCESSING"
    | "COMPLETED"
    | "FAILED";

export type PdfProcessingStage =
    | "QUEUED"
    | "REVISION_VALIDATED"
    | "ASSETS_LOADED"
    | "SIGNED_PDF_RENDERED"
    | "CERTIFICATE_RENDERED"
    | "ARTIFACTS_UPLOADED"
    | "ARTIFACTS_VERIFIED"
    | "PUBLISHED";

const pdfProgress: Record<PdfProcessingStage, { percent: number; message: string }> = {
    QUEUED: { percent: 10, message: "Your signing submission is saved and finalization is queued." },
    REVISION_VALIDATED: { percent: 20, message: "The issued revision and submitted values are validated." },
    ASSETS_LOADED: { percent: 35, message: "The source document and submitted signature evidence are ready." },
    SIGNED_PDF_RENDERED: { percent: 60, message: "The signed document has been generated." },
    CERTIFICATE_RENDERED: { percent: 75, message: "The audit certificate has been generated." },
    ARTIFACTS_UPLOADED: { percent: 90, message: "Both completed documents have been uploaded." },
    ARTIFACTS_VERIFIED: { percent: 95, message: "The stored documents have passed integrity checks." },
    PUBLISHED: { percent: 100, message: "Your completed documents are ready." },
};

export function getPdfProcessingProgress(stage: PdfProcessingStage): {
    progressPercent: number;
    processingMessage: string;
} {
    const progress = pdfProgress[stage];
    return { progressPercent: progress.percent, processingMessage: progress.message };
}

export function getFinalizationStatus(input: {
    signingComplete: boolean;
    jobStatus: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED" | null;
    hasSignedArtifact: boolean;
    hasCertificateArtifact?: boolean;
}): FinalizationStatus {
    if (!input.signingComplete) return "NOT_REQUIRED";
    const requiredArtifactsAvailable = input.hasCertificateArtifact === undefined
        ? input.hasSignedArtifact
        : input.hasSignedArtifact && input.hasCertificateArtifact;
    if (requiredArtifactsAvailable) return "COMPLETED";
    if (input.jobStatus === "PROCESSING") return "PROCESSING";
    if (input.jobStatus === "PENDING") return "PENDING";
    if (!input.jobStatus || input.jobStatus === "FAILED" || input.jobStatus === "COMPLETED") {
        return "FAILED";
    }
    return "PENDING";
}

export function getPdfRecoveryAction(input: {
    jobStatus: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED" | null;
    lastErrorCode: string | null;
    hasValidSignedPdf: boolean;
    hasPublishedArtifact?: boolean;
    envelopeCompleted: boolean;
}): PdfRecoveryAction {
    if (input.hasValidSignedPdf) {
        return input.envelopeCompleted ? "NONE" : "REPAIR_ENVELOPE_STATUS";
    }
    if (input.hasPublishedArtifact) return "REVIEW_PUBLISHED_ARTIFACT";
    if (!input.jobStatus) return "QUEUE_MISSING_JOB";
    if (input.jobStatus === "COMPLETED") return "REQUEUE_MISSING_ARTIFACT";
    if (
        input.jobStatus === "FAILED" &&
        ["PDF_GENERATION_FAILED", "PDF_RENDER_FAILED", "AUDIT_CERTIFICATE_RENDER_FAILED"]
            .includes(input.lastErrorCode ?? "")
    ) {
        return "REQUEUE_TRANSIENT_FAILURE";
    }
    return "NONE";
}
