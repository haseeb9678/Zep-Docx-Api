import { z } from "zod";

// User ID validation
export const userIdSchema = z.uuid({
    error: "Invalid user ID",
});

// Email validation and normalization
export const userEmailSchema = z
    .string()
    .trim()
    .toLowerCase()
    .pipe(
        z.email({
            error: "Invalid email address",
        }).max(254)
    );

// First name validation
const firstNameSchema = z
    .string()
    .trim()
    .min(1, "First name is required")
    .max(100, "First name cannot exceed 100 characters");

// Last name validation
const lastNameSchema = z
    .string()
    .trim()
    .min(1, "Last name cannot be empty")
    .max(100, "Last name cannot exceed 100 characters")
    .nullable();

const avatarUrlSchema = z.string().regex(/^asset:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i).nullable();

// Update user profile validation
export const updateUserProfileSchema = z
    .strictObject({
        firstName: firstNameSchema.optional(),
        lastName: lastNameSchema.optional(),
        avatarUrl: avatarUrlSchema.optional(),
    })
    .refine(
        (data) =>
            Object.values(data).some(
                (value) => value !== undefined
            ),
        {
            error: "At least one profile field must be provided",
        }
    );
