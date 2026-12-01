import { mergeResolvers } from "@graphql-tools/merge";

import {
    healthResolvers,
} from "../modules/health/health.resolver.js";

import {
    userResolvers,
} from "../modules/users/user.resolver.js";
import { authResolvers } from "../modules/auth/auth.resolver.js";

// Merge feature resolvers
export const resolvers = mergeResolvers([
    healthResolvers,
    userResolvers,
    authResolvers,
]);