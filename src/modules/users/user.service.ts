
import { AppError } from
    "../../common/errors/app.error.js";

import { userRepository } from "./user.repository.js";

import {
    userIdSchema,
    userEmailSchema,
    updateUserProfileSchema,
} from "./user.validation.js";

import type { UserProfile } from "./user.types.js";

export const userService = {

    // Retrieve user by ID
    async getUserById(
        id: string
    ): Promise<UserProfile> {

        const validatedId = userIdSchema.parse(id);

        const user = await userRepository.findById(
            validatedId
        );

        if (!user) {
            throw new AppError(
                "User not found",
                404,
                "NOT_FOUND"
            );
        }

        return user;
    },

    // Retrieve user by email
    async getUserByEmail(
        email: string
    ): Promise<UserProfile> {

        const validatedEmail =
            userEmailSchema.parse(email);

        const user = await userRepository.findByEmail(
            validatedEmail
        );

        if (!user) {
            throw new AppError(
                "User not found",
                404,
                "NOT_FOUND"
            );
        }

        return user;
    },

    // Retrieve authenticated user's profile
    async getMyProfile(
        authenticatedUserId: string
    ): Promise<UserProfile> {

        const user = await userService.getUserById(
            authenticatedUserId
        );

        if (user.status !== "ACTIVE") {
            throw new AppError(
                "Your account is not active",
                403,
                "FORBIDDEN"
            );
        }

        return user;
    },

    // Update authenticated user's profile atomically
    async updateMyProfile(
        authenticatedUserId: string,
        input: unknown
    ): Promise<UserProfile> {

        const validatedId = userIdSchema.parse(
            authenticatedUserId
        );

        const validatedData =
            updateUserProfileSchema.parse(input);

        return userRepository.updateProfile(
            validatedId,
            validatedData
        );
    },
};
