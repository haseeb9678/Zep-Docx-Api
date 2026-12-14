export const userTypeDefs = /* GraphQL */ `
    """
    Available application-level user roles.
    """
    enum UserRole {
        USER
        ADMIN
        SUPER_ADMIN
    }

    """
    Current account status.
    """
    enum UserStatus {
        ACTIVE
        SUSPENDED
        DEACTIVATED
    }

    """
    Represents a registered Zep Docx user.
    """
    type User {
        id: ID!
        email: String!
        firstName: String!
        lastName: String
        avatarUrl: String
        role: UserRole!
        status: UserStatus!
        emailVerifiedAt: String
        lastLoginAt: String
        createdAt: String!
        updatedAt: String!
    }

    """
    Allowed fields for updating a user profile.
    """
    input UpdateUserProfileInput {
        firstName: String
        lastName: String
        avatarUrl: String
    }

    type AccountVerification {
        email: String!
        emailVerified: Boolean!
        role: UserRole!
    }

    extend type Query {
        """
        Retrieve the authenticated user's profile.
        """
        me: User!
        workspaceRole: UserRole!
        accountVerification: AccountVerification!
    }

    extend type Mutation {
        """
        Update the authenticated user's profile.
        """
        updateMyProfile(
            input: UpdateUserProfileInput!
        ): User!
    }
`;
