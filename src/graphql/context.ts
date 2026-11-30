import type { Request, Response } from "express";

import type {
    UserRole,
} from "../generated/prisma/enums.js";

// Authenticated user identity
export interface AuthenticatedUser {
    id: string;
    role: UserRole;
}

// GraphQL request context
export interface GraphQLContext {
    req: Request;
    res: Response;
    user: AuthenticatedUser | null;
}

// Context creation arguments
interface ContextParams {
    req: Request;
    res: Response;
}

// Create request-specific GraphQL context
export const createContext = async ({
    req,
    res,
}: ContextParams): Promise<GraphQLContext> => {
    return {
        req,
        res,

        // Authentication will be implemented later
        user: null,
    };
};