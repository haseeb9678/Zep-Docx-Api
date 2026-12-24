
import { AppError } from
    "../../common/errors/app.error.js";

import { userRepository } from "./user.repository.js";
import { prisma } from "../../infrastructure/database/prisma.js";
import { getStorageProvider } from "../../infrastructure/storage/storage.service.js";
import { logger } from "../../config/logger.js";
import { userSelect } from "./user.types.js";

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

        if (validatedData.avatarUrl === undefined) {
            return userRepository.updateProfile(validatedId, validatedData);
        }
        const storage = validatedData.avatarUrl ? getStorageProvider() : null;
        const { avatarUrl, ...names } = validatedData;
        const { saved, retired } = await prisma.$transaction(async (tx) => {
            const current = await tx.user.findUnique({
                where: { id: validatedId, status: "ACTIVE" },
                select: { avatarUrl: true },
            });
            if (!current) throw new AppError("User not found", 404, "NOT_FOUND");

            const assetScope = { ownerId: validatedId, provider: "AWS_S3", purpose: "PROFILE_PHOTO", status: "READY", deletedAt: null } as const;
            if (avatarUrl) {
                const asset = await tx.fileAsset.findFirst({
                    where: { ...assetScope, id: avatarUrl.slice("asset:".length), verifiedAt: { not: null }, checksum: { not: null } },
                    select: { id: true },
                });
                if (!asset) throw new AppError("Profile photo not found", 404, "NOT_FOUND");
            }

            const saved = await tx.user.update({
                where: { id: validatedId, status: "ACTIVE", avatarUrl: current.avatarUrl },
                data: { ...names, avatarUrl },
                select: userSelect,
            });
            const retired = current.avatarUrl?.startsWith("asset:") && current.avatarUrl !== avatarUrl
                ? await tx.fileAsset.findFirst({
                    where: { ...assetScope, id: current.avatarUrl.slice("asset:".length) },
                    select: { id: true, bucket: true, objectKey: true },
                })
                : null;
            if (retired) {
                await tx.fileAsset.update({
                    where: { id: retired.id },
                    data: { status: "DELETED", deletedAt: new Date() },
                });
            }
            return { saved, retired };
        }, { isolationLevel: "Serializable" });

        if (retired) {
            try {
                await (storage ?? getStorageProvider()).deleteObject({
                    bucket: retired.bucket, key: retired.objectKey, signal: AbortSignal.timeout(3_000),
                });
            } catch {
                logger.warn({ assetId: retired.id }, "Could not remove retired profile photo");
            }
        }
        return saved;
    },
};
