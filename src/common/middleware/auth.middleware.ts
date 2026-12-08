import type { RequestHandler } from "express";
import { AppError } from "../errors/app.error.js";
import { createContext } from "../../graphql/context.js";

export const requireRestAuth: RequestHandler = async (req, res, next) => {
    try {
        const context = await createContext({ req, res });
        if (!context.user) {
            throw new AppError("Authentication required", 401, "UNAUTHENTICATED");
        }
        res.locals.authenticatedUser = context.user;
        next();
    } catch (error) {
        next(error);
    }
};
