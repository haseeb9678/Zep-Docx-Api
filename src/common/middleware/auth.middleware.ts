import type { RequestHandler } from "express";
import { requireAuth, requireUserWorkspace } from "../guards/auth.guard.js";
import { createContext } from "../../graphql/context.js";

const restAuth = (authorize: typeof requireAuth): RequestHandler => async (req, res, next) => {
    try {
        const context = await createContext({ req, res });
        res.locals.authenticatedUser = authorize(context.user);
        next();
    } catch (error) {
        next(error);
    }
};

export const requireRestAuth = restAuth(requireAuth);
export const requireRestUserWorkspace = restAuth(requireUserWorkspace);
