import type { ErrorRequestHandler } from "express";

import { logger } from "../../config/logger.js";

import { normalizeError } from "../errors/error.normalizer.js";

import { apiResponse } from "../utils/api-response.js";

export const errorMiddleware: ErrorRequestHandler = (
    error,
    req,
    res,
    next
) => {
    // Delegate if the response has already started
    if (res.headersSent) {
        next(error);
        return;
    }

    const normalizedError = normalizeError(error);

    // Log server-side failures
    if (normalizedError.statusCode >= 500) {
        logger.error(
            {
                requestId: req.id,
                method: req.method,
                statusCode: normalizedError.statusCode,
                code: normalizedError.code,

                errorName:
                    error instanceof Error
                        ? error.name
                        : "UnknownError",
            },
            "Request processing failed"
        );
    }

    apiResponse.error(res, normalizedError);
};