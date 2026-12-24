import type { Request, Response } from "express";
import type { UserRole } from "../generated/prisma/enums.js";
import { AppError } from "../common/errors/app.error.js";
import type { UserProfile } from "../modules/users/user.types.js";
import { measureRequestPhase } from "../common/observability/request-performance.js";
import { createGraphQLLoaders, type GraphQLLoaders } from "./loaders.js";

type AuthenticationFailureDiagnostic =
    | { reason: "authorization_header_missing" | "authorization_header_malformed" }
    | { reason: "access_token_rejected" };

export interface AuthenticatedUser {
    id: string;
    role: UserRole;
    sessionId: string;
}

export interface GraphQLContext {
    req: Request;
    res: Response;
    user: AuthenticatedUser | null;
    authenticationFailure: AuthenticationFailureDiagnostic | null;
    loaders: GraphQLLoaders;
    accountProfile?: UserProfile;
}

type ContextInput = { req: Request; res: Response };

export function createContext(input: ContextInput, isPublicHealth = false): Promise<GraphQLContext> {
    return measureRequestPhase("context", () => resolveContext(input, isPublicHealth));
}

async function resolveContext({ req, res }: ContextInput, isPublicHealth: boolean): Promise<GraphQLContext> {
    const context = { req, res, loaders: createGraphQLLoaders() };
    if (isPublicHealth) return { ...context, user: null, authenticationFailure: null };
    const authorization = req.get("authorization");
    const match = /^Bearer ([^\s]+)$/i.exec(authorization ?? "");
    if (!match) {
        return { ...context, user: null, authenticationFailure: {
            reason: authorization ? "authorization_header_malformed" : "authorization_header_missing",
        } };
    }
    try {
        const { cognitoRuntime } = await import("../modules/auth/cognito-runtime.js");
        const { sessionId, ...accountProfile } = await cognitoRuntime.sessions.authenticate(match[1]);
        return {
            ...context,
            user: { id: accountProfile.id, role: accountProfile.role, sessionId },
            accountProfile,
            authenticationFailure: null,
        };
    } catch (error) {
        if (!(error instanceof AppError) || error.statusCode !== 401) throw error;
        return { ...context, user: null, authenticationFailure: { reason: "access_token_rejected" } };
    }
}
