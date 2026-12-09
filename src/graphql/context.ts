import type { Request, Response } from "express";

import type {
    UserRole,
} from "../generated/prisma/enums.js";
import {
    AccessTokenVerificationError,
    verifyAccessToken,
} from "../common/security/token.js";
import type { AccessTokenPayload } from "../common/security/token.js";
import { logger } from "../config/logger.js";
import { prisma } from "../infrastructure/database/prisma.js";
import { createGraphQLLoaders } from "./loaders.js";
import type { GraphQLLoaders } from "./loaders.js";

type AuthenticationFailureDiagnostic =
    | {
        reason:
            | "authorization_header_missing"
            | "authorization_header_malformed"
            | "user_not_found"
            | "user_inactive"
            | "email_unverified"
            | "session_not_found"
            | "session_user_mismatch"
            | "session_revoked"
            | "session_absolute_expired"
            | "session_expired";
    }
    | {
        reason: "access_token_rejected";
        tokenValidationErrorName: string;
        tokenValidationErrorCode?: string;
        tokenValidationClaim?: string;
    };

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
    unverifiedUser?: AuthenticatedUser | null;
    authenticationFailure: AuthenticationFailureDiagnostic | null;
    loaders: GraphQLLoaders;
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
    const loaders = createGraphQLLoaders();
    const authorization = req.get("authorization");
    if (!authorization) {
        return {
            req,
            res,
            user: null,
            authenticationFailure: {
                reason: "authorization_header_missing",
            },
            loaders,
        };
    }
    const match = /^Bearer ([^\s]+)$/i.exec(authorization);
    if (!match) {
        return {
            req,
            res,
            user: null,
            authenticationFailure: {
                reason: "authorization_header_malformed",
            },
            loaders,
        };
    }

    let payload: AccessTokenPayload;
    try {
        payload = await verifyAccessToken(match[1]);
    } catch (error) {
        if (!(error instanceof AccessTokenVerificationError)) {
            throw error;
        }

        return {
            req,
            res,
            user: null,
            authenticationFailure: {
                reason: "access_token_rejected",
                tokenValidationErrorName: error.diagnostic.errorName,
                ...(error.diagnostic.errorCode && {
                    tokenValidationErrorCode: error.diagnostic.errorCode,
                }),
                ...(error.diagnostic.claim && {
                    tokenValidationClaim: error.diagnostic.claim,
                }),
            },
            loaders,
        };
    }

    const user = await prisma.user.findUnique({
        where: { id: payload.userId },
        select: { id: true, role: true, status: true, emailVerifiedAt: true },
    }).catch((error: unknown) => {
        logAuthenticationLookupError(req, error, "user");
        throw error;
    });

    if (!user) {
        return {
            req,
            res,
            user: null,
            authenticationFailure: { reason: "user_not_found" },
            loaders,
        };
    }
    if (user.status !== "ACTIVE") {
        return {
            req,
            res,
            user: null,
            authenticationFailure: { reason: "user_inactive" },
            loaders,
        };
    }
    const session = await prisma.authSession.findUnique({
        where: { id: payload.sessionId },
        select: {
            id: true,
            userId: true,
            revoked_at: true,
            absolute_expires_at: true,
            expires_at: true,
        },
    }).catch((error: unknown) => {
        logAuthenticationLookupError(req, error, "session");
        throw error;
    });
    if (!session) {
        return {
            req,
            res,
            user: null,
            authenticationFailure: { reason: "session_not_found" },
            loaders,
        };
    }
    if (session.userId !== payload.userId) {
        return {
            req,
            res,
            user: null,
            authenticationFailure: { reason: "session_user_mismatch" },
            loaders,
        };
    }
    if (session.revoked_at) {
        return {
            req,
            res,
            user: null,
            authenticationFailure: { reason: "session_revoked" },
            loaders,
        };
    }

    const now = new Date();
    if (session.absolute_expires_at <= now) {
        return {
            req,
            res,
            user: null,
            authenticationFailure: { reason: "session_absolute_expired" },
            loaders,
        };
    }
    if (session.expires_at <= now) {
        return {
            req,
            res,
            user: null,
            authenticationFailure: { reason: "session_expired" },
            loaders,
        };
    }

    const authenticatedUser = { id: user.id, role: user.role, sessionId: session.id };
    if (!user.emailVerifiedAt) {
        return {
            req,
            res,
            user: null,
            unverifiedUser: authenticatedUser,
            authenticationFailure: { reason: "email_unverified" },
            loaders,
        };
    }

    return {
        req,
        res,
        user: authenticatedUser,
        unverifiedUser: null,
        authenticationFailure: null,
        loaders,
    };
};

const logAuthenticationLookupError = (
    req: Request,
    error: unknown,
    lookup: "user" | "session"
): void => {
    const errorName = error instanceof Error
        ? error.name
        : "UnknownError";
    const errorCode = typeof error === "object"
        && error !== null
        && "code" in error
        && typeof error.code === "string"
        && /^[A-Z0-9_]+$/.test(error.code)
        ? error.code
        : undefined;

    logger.error(
        {
            requestId: req.id,
            authenticationLookup: lookup,
            errorName,
            ...(errorCode && { errorCode }),
        },
        "GraphQL authentication database lookup failed"
    );
};