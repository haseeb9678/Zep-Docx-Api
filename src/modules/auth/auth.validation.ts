import { z } from "zod";
import { passesPasswordStrengthCheck } from "./password-strength.js";

const MIN_NEW_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;

// Shared email validation
const emailSchema = z
    .string()
    .trim()
    .toLowerCase()
    .email("Please provide a valid email address")
    .max(254, "Email address is too long");

const newPasswordSchema = z.string().superRefine((password, ctx) => {
    const length = Array.from(password).length;
    if (length < MIN_NEW_PASSWORD_LENGTH) {
        ctx.addIssue({ code: "custom", message: `Password must contain at least ${MIN_NEW_PASSWORD_LENGTH} characters` });
    } else if (length > MAX_PASSWORD_LENGTH) {
        ctx.addIssue({ code: "custom", message: `Password cannot exceed ${MAX_PASSWORD_LENGTH} characters` });
    } else if (!passesPasswordStrengthCheck(password)) {
        ctx.addIssue({ code: "custom", message: "Choose a stronger password, such as a longer, unique passphrase." });
    }
});

const existingPasswordSchema = z.string().min(1, "Password is required").superRefine((password, ctx) => {
    if (Array.from(password).length > MAX_PASSWORD_LENGTH) {
        ctx.addIssue({ code: "custom", message: "Password is too long" });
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

        password: newPasswordSchema,
    })
    .strict();

// Login validation
export const loginSchema = z
    .object({
        email: emailSchema,

        password: existingPasswordSchema,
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
    currentPassword: existingPasswordSchema,
});

export const changePasswordSchema = requestPasswordChangeCodeSchema.extend({
    newPassword: newPasswordSchema,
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
    newPassword: newPasswordSchema,
});

export const unlinkIdentitySchema = z.strictObject({
    provider: z.enum(["GOOGLE", "GITHUB", "MICROSOFT", "COGNITO"]),
});
