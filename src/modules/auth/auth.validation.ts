import { z } from "zod";

// Shared email validation
const emailSchema = z
    .string()
    .trim()
    .toLowerCase()
    .email("Please provide a valid email address")
    .max(254, "Email address is too long");

// Password validation for registration
const passwordSchema = z.string().superRefine((password, ctx) => {
    const length = Array.from(password).length;
    if (length < 15) {
        ctx.addIssue({ code: "custom", message: "Password must contain at least 15 characters" });
    }
    if (length > 128) {
        ctx.addIssue({ code: "custom", message: "Password cannot exceed 128 characters" });
    }
});

// Registration validation
export const registerSchema = z
    .object({
        firstName: z
            .string()
            .trim()
            .min(1, "First name is required")
            .max(50, "First name is too long"),

        lastName: z
            .string()
            .trim()
            .min(1, "Last name cannot be empty")
            .max(50, "Last name is too long")
            .nullish()
            .transform((value) => value ?? undefined),

        email: emailSchema,

        password: passwordSchema,
    })
    .strict();

// Login validation
export const loginSchema = z
    .object({
        email: emailSchema,

        password: z
            .string()
            .min(1, "Password is required")
            .max(128, "Password is too long"),
    })
    .strict();

export const authOtpChallengeSchema = z.strictObject({
    challengeId: z.uuid({ error: "Invalid authentication challenge" }),
});

export const authOtpVerificationSchema = z.strictObject({
    challengeId: z.uuid({ error: "Invalid authentication challenge" }),
    code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code"),
});

export const revokeSessionSchema = z.strictObject({
    sessionId: z.uuid({ error: "Invalid session ID" }),
});

export const requestPasswordChangeCodeSchema = z.strictObject({
    currentPassword: z.string().min(1).max(128),
});

export const changePasswordSchema = requestPasswordChangeCodeSchema.extend({
    newPassword: passwordSchema,
    ...authOtpVerificationSchema.shape,
});

export const emailTokenSchema = z.strictObject({
    token: z.string().min(32).max(256),
});

export const forgotPasswordSchema = z.strictObject({
    email: emailSchema,
});

export const resetPasswordSchema = z.strictObject({
    token: z.string().min(32).max(256),
    newPassword: passwordSchema,
});

export const unlinkIdentitySchema = z.strictObject({
    provider: z.enum(["GOOGLE", "GITHUB", "MICROSOFT", "COGNITO"]),
});
