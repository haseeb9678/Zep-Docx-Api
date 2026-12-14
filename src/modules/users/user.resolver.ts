import { requireAuth, requireUserWorkspace } from "../../common/guards/auth.guard.js";

import type {
    GraphQLContext,
} from "../../graphql/context.js";

import { userService } from "./user.service.js";

import type {
    UserProfile,
} from "./user.types.js";

// Mutation arguments
interface UpdateMyProfileArgs {
    input: unknown;
}

export const userResolvers = {
    // GraphQL queries
    Query: {
        workspaceRole(_parent: unknown, _args: unknown, context: GraphQLContext) {
            return requireAuth(context.user ?? context.unverifiedUser ?? null).role;
        },
        async accountVerification(_parent: unknown, _args: unknown, context: GraphQLContext) {
            const actor = requireAuth(context.user ?? context.unverifiedUser ?? null);
            const profile = await userService.getMyProfile(actor.id);
            return { email: profile.email, emailVerified: Boolean(profile.emailVerifiedAt), role: actor.role };
        },
        // Get authenticated user's profile
        me(
            _parent: unknown,
            _args: unknown,
            context: GraphQLContext
        ): Promise<UserProfile> {
            const user = requireUserWorkspace(context.user ?? context.unverifiedUser ?? null);

            return userService.getMyProfile(user.id);
        },
    },

    // GraphQL mutations
    Mutation: {
        // Update authenticated user's profile
        updateMyProfile(
            _parent: unknown,
            args: UpdateMyProfileArgs,
            context: GraphQLContext
        ): Promise<UserProfile> {
            const user = requireUserWorkspace(context.user ?? context.unverifiedUser ?? null);

            return userService.updateMyProfile(
                user.id,
                args.input
            );
        },
    },

    // User field resolvers
    User: {
        emailVerifiedAt(
            parent: UserProfile
        ): string | null {
            return parent.emailVerifiedAt?.toISOString()
                ?? null;
        },

        lastLoginAt(
            parent: UserProfile
        ): string | null {
            return parent.lastLoginAt?.toISOString()
                ?? null;
        },

        createdAt(parent: UserProfile): string {
            return parent.createdAt.toISOString();
        },

        updatedAt(parent: UserProfile): string {
            return parent.updatedAt.toISOString();
        },
    },
};
