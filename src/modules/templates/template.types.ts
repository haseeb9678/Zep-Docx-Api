export interface TemplateView {
    id: string;
    name: string;
    recipientCount?: number;
    description: string | null;
    subject: string;
    message: string | null;
    signingMode: "SEQUENTIAL" | "PARALLEL";
    status: "DRAFT" | "ACTIVE" | "ARCHIVED";
    configurationVersion: number;
    structuralVersion: number;
    createdAt: string;
    updatedAt: string;
}

export interface TemplateValidationIssue {
    code: string;
    message: string;
    recipientId?: string;
    fieldId?: string;
}

export interface TemplateValidationResult {
    valid: boolean;
    configurationVersion: number;
    structuralVersion: number;
    errors: TemplateValidationIssue[];
    warnings: TemplateValidationIssue[];
}
