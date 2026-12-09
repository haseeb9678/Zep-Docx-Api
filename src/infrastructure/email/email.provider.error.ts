export type EmailFailureDisposition = "permanent" | "configuration" | "transient" | "throttled" | "quota" | "ambiguous";

export interface EmailProviderDiagnostics {
    errorMessage: string;
    awsExceptionName?: string;
    awsRequestId?: string;
    awsRegion: string;
    credentialMethod: string;
}

export class EmailProviderError extends Error {
    constructor(
        public readonly provider: string,
        public readonly category: string,
        public readonly statusCode?: number | null,
        public readonly disposition?: EmailFailureDisposition,
        public readonly diagnostics?: EmailProviderDiagnostics,
    ) {
        super(`Email provider ${provider} rejected the request`);
        this.name = "EmailProviderError";
    }
}
