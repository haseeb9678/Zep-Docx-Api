import { ZodError } from "zod";

import { Prisma } from "../../generated/prisma/client.js";

import { AppError } from "./app.error.js";

export const normalizeError = (error: unknown): AppError => {
    // Already normalized application error
    if (error instanceof AppError) {
        return error;
    }

    // Zod validation errors
    if (error instanceof ZodError) {
        return new AppError(
            "Validation failed",
            400,
            "BAD_USER_INPUT",
            error.issues.map((issue) => ({
                field: issue.path.join("."),
                message: issue.message,
            }))
        );
    }

    // Prisma database errors
    if (
        error instanceof Prisma.PrismaClientKnownRequestError
    ) {
        switch (error.code) {
            case "P2002":
                return new AppError(
                    "A record with this value already exists",
                    409,
                    "CONFLICT"
                );

            case "P2003":
                return new AppError(
                    "Operation conflicts with related records",
                    409,
                    "CONFLICT"
                );

            case "P2025":
                return new AppError(
                    "Requested record not found",
                    404,
                    "NOT_FOUND"
                );

            case "P2024":
            case "P2037":
            case "P1000":
            case "P1001":
            case "P1002":
            case "P1008":
            case "P1011":
            case "P1017":
                return new AppError(
                    "Database temporarily unavailable",
                    503,
                    "SERVICE_UNAVAILABLE"
                );

            case "P2034":
                return new AppError(
                    "Concurrent operation conflict. Please retry",
                    409,
                    "CONFLICT"
                );

            case "P2028":
                if (/unable to start a transaction in the given time|expired transaction/i.test(error.message)) {
                    return new AppError(
                        "Database transaction timed out. Please retry.",
                        503,
                        "SERVICE_UNAVAILABLE"
                    );
                }
                break;
        }
    }

    // Database initialization or connectivity failure
    if (
        error instanceof Prisma.PrismaClientInitializationError
    ) {
        return new AppError(
            "Database temporarily unavailable",
            503,
            "SERVICE_UNAVAILABLE"
        );
    }

    // Express body-parser errors
    if (error instanceof Error && "type" in error) {
        switch (error.type) {
            case "entity.parse.failed":
                return new AppError(
                    "Invalid JSON request body",
                    400,
                    "BAD_USER_INPUT"
                );

            case "entity.too.large":
                return new AppError(
                    "Request payload is too large",
                    413,
                    "PAYLOAD_TOO_LARGE"
                );

            case "encoding.unsupported":
            case "charset.unsupported":
                return new AppError(
                    "Unsupported request encoding",
                    415,
                    "UNSUPPORTED_MEDIA_TYPE"
                );
        }
    }

    // Unexpected errors
    return new AppError(
        "An unexpected error occurred",
        500,
        "INTERNAL_SERVER_ERROR"
    );
};
