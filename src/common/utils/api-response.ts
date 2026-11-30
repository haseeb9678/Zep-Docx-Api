import type { Response } from "express";

import type { AppError } from "../errors/app.error.js";

export const apiResponse = {
    // Standard success response
    success<T>(
        res: Response,
        message: string,
        data: T,
        statusCode: number = 200
    ): Response {
        return res.status(statusCode).json({
            success: true,
            message,
            data,
        });
    },

    // Standard error response
    error(
        res: Response,
        error: AppError
    ): Response {
        return res.status(error.statusCode).json({
            success: false,
            message: error.message,

            error: {
                code: error.code,

                ...(error.details !== undefined && {
                    details: error.details,
                }),
            },
        });
    },

    // Successful response without body
    noContent(res: Response): Response {
        return res.status(204).send();
    },
};