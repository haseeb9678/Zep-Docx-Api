import { mergeTypeDefs } from "@graphql-tools/merge";

import {
    healthTypeDefs,
} from "../modules/health/health.schema.js";

import {
    userTypeDefs,
} from "../modules/users/user.schema.js";
import { authTypeDefs } from "../modules/auth/auth.schema.js";

// Base GraphQL schema
const baseTypeDefs = /* GraphQL */ `
    type Query {
        _empty: String
    }

    type Mutation {
        _empty: String
    }
`;

// Merge feature schemas
export const typeDefs = mergeTypeDefs([
    baseTypeDefs,
    healthTypeDefs,
    userTypeDefs,
    authTypeDefs,
]);