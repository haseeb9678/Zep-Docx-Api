import type { Request, Response } from "express";

import type {
    UserRole,
} from "../generated/prisma/enums.js";
import { verifyAccessToken } from "../common/security/token.js";
import { prisma } from "../infrastructure/database/prisma.js";

// Authenticated user identity
export interface AuthenticatedUser {
    id: string;
    role: UserRole;
    sessionId: string;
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
    const authorization = req.get("authorization");
    if (!authorization) {
        return { req, res, user: null };
    }
    const match = /^Bearer ([^\s]+)$/i.exec(authorization);
    if (!match) {
        return { req, res, user: null };
    }
    try {
        const payload = await verifyAccessToken(match[1]);
        const user = await prisma.user.findUnique({
            where: { id: payload.userId },
            select: { id: true, role: true, status: true },
        });
        const session = await prisma.authSession.findFirst({
            where: {
                id: payload.sessionId,
                userId: payload.userId,
                revoked_at: null,
                absolute_expires_at: { gt: new Date() },
                expires_at: { gt: new Date() },
            },
            select: { id: true },
        });
        if (!user || user.status !== "ACTIVE" || !session) {
            return { req, res, user: null };
        }
        return {
            req,
            res,
            user: { id: user.id, role: user.role, sessionId: session.id },
        };
    } catch {
        return { req, res, user: null };
    }
};