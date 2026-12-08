export const authTypeDefs = /* GraphQL */ `
    input RegisterInput {
        email: String!
        password: String!
        firstName: String!
        lastName: String
    }

    input LoginInput {
        email: String!
        password: String!
    }

    input ChangePasswordInput {
        currentPassword: String!
        newPassword: String!
    }

    input ResetPasswordInput {
        token: String!
        newPassword: String!
    }

    type AuthPayload {
        accessToken: String!
        user: User!
        emailDeliveryStatus: EmailDeliveryStatus!
    }

    type AuthChallengePayload {
        challengeId: ID!
        emailDeliveryStatus: EmailDeliveryStatus!
    }

    enum EmailDeliveryStatus {
        QUEUED
        ACCEPTED
        FAILED
        NOT_SENT
    }

    type AuthSession {
        id: ID!
        ipAddress: String
        userAgent: String
        createdAt: String!
        expiresAt: String!
    }

    type AuthIdentity {
        id: ID!
        provider: String!
        createdAt: String!
    }

    extend type Mutation {
        register(input: RegisterInput!): AuthChallengePayload!
        login(input: LoginInput!): AuthChallengePayload!
        verifyAuthOtp(challengeId: ID!, code: String!): AuthPayload!
        resendAuthOtp(challengeId: ID!): AuthChallengePayload!
        refreshToken: AuthPayload!
        verifyEmail(token: String!): Boolean!
        resendVerificationEmail: Boolean!
        forgotPassword(email: String!): String!
        resetPassword(input: ResetPasswordInput!): Boolean!
        logout: Boolean!
        logoutAll: Boolean!
        revokeSession(sessionId: ID!): Boolean!
        changePassword(input: ChangePasswordInput!): Boolean!
        unlinkIdentity(provider: String!): Boolean!
    }

    extend type Query {
        mySessions: [AuthSession!]!
        myAuthIdentities: [AuthIdentity!]!
    }
`;
