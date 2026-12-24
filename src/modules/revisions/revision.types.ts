export interface ValidationIssue {
    code: string;
    message: string;
    recipientId?: string;
    fieldId?: string;
}

export interface EnvelopeValidationResult {
    valid: boolean;
    configurationVersion: number;
    structuralVersion: number;
    errors: ValidationIssue[];
    warnings: ValidationIssue[];
}

export interface IssuanceResult {
    success: true;
    envelopeId: string;
    revisionId: string;
    revisionNumber: number;
    status: "SENT" | "VOIDED";
    configurationVersion: number;
    invitationStatus: "QUEUED";
    eligibleRecipientCount: number;
    issuedAt: string;
}

export interface RevisionSummary {
    id: string;
    revisionNumber: number;
    configurationVersion: number;
    issuedAt: string;
    contentHash: string;
    snapshotHash: string;
    createdById: string;
    workflowStatus: "PENDING" | "SENT" | "IN_PROGRESS" | "COMPLETED" | "DECLINED" | "VOIDED" | "EXPIRED" | "SUPERSEDED";
    isCurrent: boolean;
}

export interface RevisionDetail {
    id: string;
    envelopeId: string;
    revisionNumber: number;
    configurationVersion: number;
    issuedAt: string;
    reason: string | null;
    contentHash: string;
    snapshotHash: string;
    snapshot: unknown;
    workflowStatus: RevisionSummary["workflowStatus"];
    recipients: RevisionRecipientView[];
}

export interface RevisionRecipientView {
    id: string;
    recipientId: string;
    name: string;
    email: string;
    role: "SIGNER" | "APPROVER" | "CC";
    signingOrder: number;
    status: "WAITING" | "ELIGIBLE" | "INVITED" | "VIEWED" | "COMPLETED" | "DECLINED" | "VOIDED" | "EXPIRED" | "SUPERSEDED";
    invitationEmailStatus: "NOT_SENT" | "WAITING" | "QUEUED" | "SENDING" | "ACCEPTED" | "RETRY_SCHEDULED" | "FAILED" | "SUPPRESSED" | "REVOKED";
    invitationEmailRetryAt: string | null;
    invitationEmailAcceptedAt: string | null;
    invitationEmailSuppressionReason: string | null;
    invitedAt: string | null;
    viewedAt: string | null;
    completedAt: string | null;
    declinedAt: string | null;
}

export interface CreatorSigningPreview {
    previewVersion: string;
    unchanged: boolean;
    live: boolean;
    revisionId: string;
    revisionNumber: number;
    sourceAssetId: string | null;
    envelopeStatus: string;
    signingMode: "SEQUENTIAL" | "PARALLEL" | null;
    recipients: Array<{
        recipientId: string;
        name: string;
        role: "SIGNER" | "APPROVER" | "CC";
        signingOrder: number;
        status: string;
        completedAt: string | null;
    }>;
    fields: Array<{
        fieldId: string;
        recipientId: string;
        type: string;
        label: string | null;
        pageNumber: number;
        x: number;
        y: number;
        width: number;
        height: number;
        required: boolean;
        configuration: unknown;
        radioGroupId: string | null;
        value: unknown | null;
        savedDraft: boolean;
        submittedAt: string | null;
        signatureMethod: "TYPED" | "DRAWN" | "UPLOADED" | null;
        signatureText: string | null;
        signatureStyleId: string | null;
        signaturePreviewUrl: string | null;
    }>;
}
