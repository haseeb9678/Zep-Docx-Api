import { AppError } from "../errors/app.error.js";

import type {
    AuthenticatedUser,
} from "../../graphql/context.js";

// Require authenticated user
export const requireAuth = (
    user: AuthenticatedUser | null
): AuthenticatedUser => {
    if (!user) {
        throw new AppError(
            "Authentication required",
            401,
            "UNAUTHENTICATED"
        );
    }

    return user;
};

export const requireRole = (
    user: AuthenticatedUser | null,
    roles: readonly AuthenticatedUser["role"][]
): AuthenticatedUser => {
    const authenticated = requireAuth(user);
    if (!roles.includes(authenticated.role)) {
        throw new AppError(
            "You do not have permission to perform this action",
            403,
            "FORBIDDEN"
        );
    }
    return authenticated;
};

export const requireUserWorkspace = (user: AuthenticatedUser | null) =>
    requireRole(user, ["USER"]);
