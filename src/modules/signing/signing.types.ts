export interface SigningPrincipal {
    signingSessionId: string;
    envelopeId: string;
    revisionId: string;
    revisionRecipientId: string;
    recipientId: string;
}

export interface SigningContextView {
    revisionId: string;
    revisionNumber: number;
    title: string;
    senderName: string | null;
    recipient: {
        name: string;
        email: string;
        role: "SIGNER" | "APPROVER" | "CC";
        status: string;
    };
    document: {
        name: string;
        pageCount: number;
    };
    consentRequired: boolean;
    consentAccepted: boolean;
    consentPolicyVersion: string;
    consentText: string;
    shareSavedDrafts: boolean;
    permissions: {
        canView: boolean;
        canEditDraftFields: boolean;
        canSubmit: boolean;
        canDecline: boolean;
        canApprove: boolean;
    };
    progress: {
        requiredFields: number;
        completedRequiredFields: number;
    };
}

export interface SigningFieldView {
    fieldId: string;
    recipientId: string;
    assignedToViewer: boolean;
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
    value: unknown | null;
    status: "DRAFT" | "SUBMITTED";
    signatureArtifactId: string | null;
    signatureMethod: "TYPED" | "DRAWN" | "UPLOADED" | null;
    signatureText: string | null;
    signatureStyleId: string | null;
    signaturePreviewUrl: string | null;
}

export interface SigningDocumentDownloadView {
    downloadUrl: string;
    expiresAt: string;
}

export interface SigningAssetUploadView {
    assetId: string;
    uploadUrl: string;
    method: "PUT";
    requiredHeaders: Record<string, string>;
    expiresAt: string;
    maxSizeBytes: number;
}
