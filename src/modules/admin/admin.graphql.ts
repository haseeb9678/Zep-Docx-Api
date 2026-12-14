import type { GraphQLContext } from "../../graphql/context.js";
import { adminService } from "./admin.service.js";

export const adminTypeDefs = /* GraphQL */ `
    enum AdminAuthProvider { LOCAL GOOGLE GITHUB MICROSOFT COGNITO }
    enum AdminSessionStatus { ACTIVE EXPIRED REVOKED }
    enum AdminUserSort { NEWEST OLDEST NAME LAST_LOGIN }
    enum AdminEmailVerification { VERIFIED UNVERIFIED }

    input AdminUsersInput {
        page: Int
        pageSize: Int
        search: String
        role: UserRole
        status: UserStatus
        verification: AdminEmailVerification
        createdFrom: String
        createdThrough: String
        sort: AdminUserSort
    }
    input AdminSessionsInput { page: Int, pageSize: Int, search: String, status: AdminSessionStatus }
    input AdminPageInput { page: Int, pageSize: Int }

    type AdminAccess { userId: ID!, role: UserRole!, canReadAudit: Boolean! }
    type AdminUser {
        id: ID!
        firstName: String!
        lastName: String
        email: String!
        avatarUrl: String
        role: UserRole!
        status: UserStatus!
        emailVerifiedAt: String
        lastLoginAt: String
        createdAt: String!
        updatedAt: String!
        providers: [AdminAuthProvider!]!
        activeSessionCount: Int!
    }
    type AdminSessionUser { id: ID!, firstName: String!, lastName: String, email: String! }
    type AdminSession {
        id: ID!
        user: AdminSessionUser!
        browser: String
        operatingSystem: String
        maskedIp: String
        createdAt: String!
        expiresAt: String!
        revokedAt: String
        status: AdminSessionStatus!
    }
    type AdminIdentity { id: ID!, provider: AdminAuthProvider!, linkedAt: String!, updatedAt: String! }
    type AdminAuditEvent { id: ID!, action: String!, actorId: ID, targetUserId: ID, createdAt: String! }
    type AdminUsersPage { items: [AdminUser!]!, total: Int!, page: Int!, pageSize: Int!, hasNextPage: Boolean! }
    type AdminSessionsPage { items: [AdminSession!]!, total: Int!, page: Int!, pageSize: Int!, hasNextPage: Boolean! }
    type AdminIdentitiesPage { items: [AdminIdentity!]!, total: Int!, page: Int!, pageSize: Int!, hasNextPage: Boolean! }
    type AdminActivityPage { items: [AdminAuditEvent!]!, total: Int!, page: Int!, pageSize: Int!, hasNextPage: Boolean! }

    extend type Query {
        adminAccess: AdminAccess!
        adminProfile: User!
        adminUsers(input: AdminUsersInput): AdminUsersPage!
        adminUser(userId: ID!): AdminUser!
        adminUserSessions(userId: ID!, input: AdminSessionsInput): AdminSessionsPage!
        adminUserAuthIdentities(userId: ID!, input: AdminPageInput): AdminIdentitiesPage!
        adminSessions(input: AdminSessionsInput): AdminSessionsPage!
        adminActivity(userId: ID, input: AdminPageInput): AdminActivityPage!
    }

    extend type Mutation {
        updateAdminProfile(input: UpdateUserProfileInput!): User!
    }
`;

export const adminResolvers = {
    Query: {
        adminAccess: (_: unknown, _args: unknown, context: GraphQLContext) => adminService.access(context.user),
        adminProfile: (_: unknown, _args: unknown, context: GraphQLContext) => adminService.profile(context.user),
        adminUsers: (_: unknown, { input }: { input?: unknown }, context: GraphQLContext) => adminService.users(context.user, input ?? {}),
        adminUser: (_: unknown, { userId }: { userId: string }, context: GraphQLContext) => adminService.user(context.user, userId),
        adminUserSessions: (_: unknown, { userId, input }: { userId: string; input?: unknown }, context: GraphQLContext) =>
            adminService.sessions(context.user, input ?? {}, userId),
        adminUserAuthIdentities: (_: unknown, { userId, input }: { userId: string; input?: unknown }, context: GraphQLContext) =>
            adminService.identities(context.user, userId, input ?? {}),
        adminSessions: (_: unknown, { input }: { input?: unknown }, context: GraphQLContext) => adminService.sessions(context.user, input ?? {}),
        adminActivity: (_: unknown, { userId, input }: { userId?: string | null; input?: unknown }, context: GraphQLContext) =>
            adminService.activity(context.user, input ?? {}, userId ?? undefined),
    },
    Mutation: {
        updateAdminProfile: (_: unknown, { input }: { input: unknown }, context: GraphQLContext) =>
            adminService.updateProfile(context.user, input),
    },
};
