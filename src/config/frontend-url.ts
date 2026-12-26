export const isLoopbackFrontend = (hostname: string): boolean =>
    hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";

export const allowsFrontendProtocol = (url: URL, environment: string | undefined): boolean =>
    url.protocol === "https:" ||
    (environment !== "production" && url.protocol === "http:" && isLoopbackFrontend(url.hostname));
