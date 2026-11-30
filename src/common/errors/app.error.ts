export type AppErrorCode =
    | "BAD_USER_INPUT"
    | "UNAUTHENTICATED"
    | "FORBIDDEN"
    | "NOT_FOUND"
    | "CONFLICT"
    | "PAYLOAD_TOO_LARGE"
    | "UNSUPPORTED_MEDIA_TYPE"
    | "TOO_MANY_REQUESTS"
    | "SERVICE_UNAVAILABLE"
    | "INTERNAL_SERVER_ERROR";

export class AppError extends Error {
    constructor(
        message: string,
        public readonly statusCode: number,
        public readonly code: AppErrorCode,
        public readonly details?: unknown
    ) {
        super(message);

        this.name = "AppError";

        Error.captureStackTrace(this, AppError);
    }
}