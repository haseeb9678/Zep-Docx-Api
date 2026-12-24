import { describe, expect, it } from "vitest";
import {
    getFinalizationStatus,
    getPdfProcessingProgress,
    getPdfRecoveryAction,
    pdfRetryDelayMs,
    shouldRetryPdfJob,
} from "./pdf-job-policy.js";

describe("PDF generation job policy", () => {
    it("retries only transient errors while attempts remain", () => {
        expect(shouldRetryPdfJob({ permanent: false, attempts: 2, maxAttempts: 3 })).toBe(true);
        expect(shouldRetryPdfJob({ permanent: true, attempts: 1, maxAttempts: 3 })).toBe(false);
        expect(shouldRetryPdfJob({ permanent: false, attempts: 3, maxAttempts: 3 })).toBe(false);
    });

    it("uses capped exponential backoff with bounded jitter", () => {
        expect(pdfRetryDelayMs(1, 0)).toBe(1_000);
        expect(pdfRetryDelayMs(2, 1)).toBe(2_500);
        expect(pdfRetryDelayMs(20, 1)).toBe(3_630_000);
    });

    it("does not requeue valid artifacts and identifies safe stuck-envelope repairs", () => {
        expect(getPdfRecoveryAction({
            jobStatus: "FAILED",
            lastErrorCode: "PDF_GENERATION_FAILED",
            hasValidSignedPdf: true,
            envelopeCompleted: false,
        })).toBe("REPAIR_ENVELOPE_STATUS");
        expect(getPdfRecoveryAction({
            jobStatus: "COMPLETED",
            lastErrorCode: null,
            hasValidSignedPdf: true,
            envelopeCompleted: true,
        })).toBe("NONE");
    });

    it("queues missing jobs and only retries known transient failures", () => {
        expect(getPdfRecoveryAction({
            jobStatus: null,
            lastErrorCode: null,
            hasValidSignedPdf: false,
            envelopeCompleted: false,
        })).toBe("QUEUE_MISSING_JOB");
        expect(getPdfRecoveryAction({
            jobStatus: "FAILED",
            lastErrorCode: "PDF_GENERATION_FAILED",
            hasValidSignedPdf: false,
            envelopeCompleted: false,
        })).toBe("REQUEUE_TRANSIENT_FAILURE");
        expect(getPdfRecoveryAction({
            jobStatus: "FAILED",
            lastErrorCode: "PDF_RENDER_FAILED",
            hasValidSignedPdf: false,
            envelopeCompleted: false,
        })).toBe("REQUEUE_TRANSIENT_FAILURE");
        expect(getPdfRecoveryAction({
            jobStatus: "FAILED",
            lastErrorCode: "SOURCE_PAGE_LIMIT_EXCEEDED",
            hasValidSignedPdf: false,
            envelopeCompleted: false,
        })).toBe("NONE");
        expect(getPdfRecoveryAction({
            jobStatus: "FAILED",
            lastErrorCode: "SIGNATURE_EVIDENCE_MISSING",
            hasValidSignedPdf: false,
            envelopeCompleted: false,
        })).toBe("NONE");
    });

    it("requires review when a published artifact is missing or has changed", () => {
        expect(getPdfRecoveryAction({
            jobStatus: "COMPLETED",
            lastErrorCode: null,
            hasPublishedArtifact: true,
            hasValidSignedPdf: false,
            envelopeCompleted: false,
        })).toBe("REVIEW_PUBLISHED_ARTIFACT");
    });

    it("marks completed signing without a job as retryable failure and respects published artifacts", () => {
        expect(getFinalizationStatus({
            signingComplete: true,
            jobStatus: null,
            hasSignedArtifact: false,
        })).toBe("FAILED");
        expect(getFinalizationStatus({
            signingComplete: true,
            jobStatus: "COMPLETED",
            hasSignedArtifact: true,
        })).toBe("COMPLETED");
        expect(getFinalizationStatus({
            signingComplete: false,
            jobStatus: "PENDING",
            hasSignedArtifact: false,
        })).toBe("NOT_REQUIRED");
    });

    it("requires both published documents before reporting completion and maps persisted stages to progress", () => {
        expect(getFinalizationStatus({
            signingComplete: true,
            jobStatus: "COMPLETED",
            hasSignedArtifact: true,
            hasCertificateArtifact: false,
        })).toBe("FAILED");
        expect(getPdfProcessingProgress("ARTIFACTS_VERIFIED")).toMatchObject({
            progressPercent: 95,
        });
        expect(getPdfProcessingProgress("PUBLISHED")).toMatchObject({
            progressPercent: 100,
            processingMessage: "Your completed documents are ready.",
        });
    });
});
