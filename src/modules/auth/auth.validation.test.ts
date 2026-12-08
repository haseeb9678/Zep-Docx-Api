import { describe, expect, it } from "vitest";
import { authOtpVerificationSchema, registerSchema, loginSchema } from "./auth.validation.js";

describe("authentication validation", () => {
    it("normalizes email and accepts a 15-character password", () => {
        const result = registerSchema.parse({
            email: "  USER@Example.COM ",
            password: "123456789012345",
            firstName: "  Ada  ",
        });
        expect(result.email).toBe("user@example.com");
        expect(result.firstName).toBe("Ada");
    });

    it("rejects passwords shorter than 15 characters", () => {
        expect(() => registerSchema.parse({
            email: "user@example.com",
            password: "short",
            firstName: "Ada",
        })).toThrow();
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
