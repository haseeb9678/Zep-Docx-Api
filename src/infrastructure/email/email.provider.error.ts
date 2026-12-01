export class EmailProviderError extends Error {
    constructor(
        public readonly provider: string,
        public readonly category: string,
        public readonly statusCode?: number | null
    ) {
        super(`Email provider ${provider} rejected the request`);
        this.name = "EmailProviderError";
    }
}
