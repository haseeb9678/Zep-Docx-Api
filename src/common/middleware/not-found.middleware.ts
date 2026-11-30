import type { RequestHandler } from "express";

import { AppError } from "../errors/app.error.js";

export const notFoundMiddleware: RequestHandler = (
    req,
    res,
    next
) => {
    next(
        new AppError(
            "Requested route not found",
            404,
            "NOT_FOUND"
        )
    );
};