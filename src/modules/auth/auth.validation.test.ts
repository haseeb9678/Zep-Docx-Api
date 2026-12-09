import { describe, expect, it } from "vitest";
import {
    authOtpVerificationSchema, changePasswordSchema, loginSchema, registerSchema, resetPasswordSchema,
} from "./auth.validation.js";

const signup = { email: "user@example.com", firstName: "Ada" };
const reset = { token: "a".repeat(32) };
const change = { currentPassword: "legacy", challengeId: "e3972bd4-6cb2-4caf-a8cc-e634a9f568a0", code: "042681" };

describe("authentication validation", () => {
    it("normalizes email and accepts a strong eight-character password", () => {
        const result = registerSchema.parse({
            email: "  USER@Example.COM ",
            password: "S7#vLm9Q",
            firstName: "  Ada  ",
        });
        expect(result.email).toBe("user@example.com");
        expect(result.firstName).toBe("Ada");
    });

    it.each(["S7#vLm9Q", "northstar lagoon cedar"])("accepts a sufficiently strong password in reset and change", (newPassword) => {
        expect(resetPasswordSchema.safeParse({ ...reset, newPassword }).success).toBe(true);
        expect(changePasswordSchema.safeParse({ ...change, newPassword }).success).toBe(true);
    });

    it.each(["S7#vLm9", "Password1!", "a1b2c3d4", "aaaaaaaaaaaaaaaaaaaa", "ZepDocx2026!"])(
        "rejects a short or predictable password across all new-password flows",
        (password) => {
            expect(registerSchema.safeParse({ ...signup, password }).success).toBe(false);
            expect(resetPasswordSchema.safeParse({ ...reset, newPassword: password }).success).toBe(false);
            expect(changePasswordSchema.safeParse({ ...change, newPassword: password }).success).toBe(false);
        },
    );

    it("counts Unicode characters for new and existing passwords", () => {
        expect(registerSchema.safeParse({ ...signup, password: "🚀Q7v#zN" }).success).toBe(false);
        expect(registerSchema.safeParse({ ...signup, password: "🚀Q7v#zN9" }).success).toBe(true);
        expect(registerSchema.safeParse({ ...signup, password: "🚀".repeat(129) }).success).toBe(false);
        expect(loginSchema.safeParse({ email: signup.email, password: "🚀".repeat(128) }).success).toBe(true);
    });

    it("accepts legacy passwords when users sign in or confirm their current password", () => {
        expect(loginSchema.safeParse({ email: signup.email, password: change.currentPassword }).success).toBe(true);
        expect(changePasswordSchema.safeParse({ ...change, newPassword: "S7#vLm9Q" }).success).toBe(true);
    });

    it("requires a login password", () => {
        expect(() => loginSchema.parse({
            email: "user@example.com",
            password: "",
        })).toThrow();
    });

    it("accepts only a six-digit OTP with a UUID challenge ID", () => {
        expect(authOtpVerificationSchema.parse({
            challengeId: "e3972bd4-6cb2-4caf-a8cc-e634a9f568a0",
            code: "042681",
        })).toEqual({
            challengeId: "e3972bd4-6cb2-4caf-a8cc-e634a9f568a0",
            code: "042681",
        });
        expect(() => authOtpVerificationSchema.parse({
            challengeId: "e3972bd4-6cb2-4caf-a8cc-e634a9f568a0",
            code: "42681",
        })).toThrow();
    });
});
