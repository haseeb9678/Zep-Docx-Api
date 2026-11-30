import type { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.js";

import type {
    userIdSchema,
    userEmailSchema,
    updateUserProfileSchema,
} from "./user.validation.js";

// User ID type
export type UserId = z.infer<typeof userIdSchema>;

// User email type
export type UserEmail = z.infer<typeof userEmailSchema>;

// User profile update input
export type UpdateUserProfileData = z.infer<
    typeof updateUserProfileSchema
>;

// User profile selection
export const userSelect = {
    id: true,
    email: true,
    firstName: true,
    lastName: true,
    avatarUrl: true,
    role: true,
    status: true,
    emailVerifiedAt: true,
    lastLoginAt: true,
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.UserSelect;

// User profile response type
export type UserProfile = Prisma.UserGetPayload<{
    select: typeof userSelect;
}>;