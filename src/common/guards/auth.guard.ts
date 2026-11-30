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