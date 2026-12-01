
import { prisma } from
    "../../infrastructure/database/prisma.js";

import {
    userSelect,
    type UserProfile,
    type UpdateUserProfileData,
} from "./user.types.js";

export const userRepository = {

    // Find user by ID
    async findById(
        id: string
    ): Promise<UserProfile | null> {

        return prisma.user.findUnique({
            where: { id },
            select: userSelect,
        });
    },

    // Find user by email
    async findByEmail(
        email: string
    ): Promise<UserProfile | null> {

        return prisma.user.findUnique({
            where: {
                email: email.trim().toLowerCase(),
            },
            select: userSelect,
        });
    },

    // Check whether an email already exists
    async existsByEmail(
        email: string
    ): Promise<boolean> {

        const user = await prisma.user.findUnique({
            where: {
                email: email.trim().toLowerCase(),
            },
            select: {
                id: true,
            },
        });

        return user !== null;
    },

    // Atomically update an active user's profile
    async updateProfile(
        id: string,
        data: UpdateUserProfileData
    ): Promise<UserProfile> {

        return prisma.user.update({
            where: {
                id,
                status: "ACTIVE",
            },

            data: {
                ...(data.firstName !== undefined && {
                    firstName: data.firstName,
                }),

                ...(data.lastName !== undefined && {
                    lastName: data.lastName,
                }),

                ...(data.avatarUrl !== undefined && {
                    avatarUrl: data.avatarUrl,
                }),
            },

            select: userSelect,
        });
    },
};
