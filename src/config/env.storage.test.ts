import { describe, expect, it } from "vitest";
import { envSchema } from "./env.js";

const baseEnvironment = {
    CLIENT_URL: "http://localhost:4200",
    DATABASE_URL: "postgresql://user:password@localhost:5432/zep",
    JWT_SECRET: "a".repeat(128),
    INVITATION_ENCRYPTION_KEY: "b".repeat(64),
};

describe("storage environment validation", () => {
    it("keeps storage disabled by default without requiring credentials", () => {
        const result = envSchema.safeParse(baseEnvironment);

        expect(result.success).toBe(true);
        if (result.success) {
            expect(result.data.STORAGE_ENABLED).toBe(false);
            expect(result.data.STORAGE_MAX_FILE_SIZE_MB).toBe(25);
            expect(result.data.AUTH_SIGNUP_OTP_ENABLED).toBe(false);
        }
    });

    it("allows signup OTP to be re-enabled explicitly", () => {
        const result = envSchema.safeParse({
            ...baseEnvironment,
            AUTH_SIGNUP_OTP_ENABLED: "true",
        });

        expect(result.success).toBe(true);
        if (result.success) expect(result.data.AUTH_SIGNUP_OTP_ENABLED).toBe(true);
    });

    it("validates Neon configuration conditionally and requires URL TTL to fit pending TTL", () => {
        const valid = envSchema.safeParse({
            ...baseEnvironment,
            STORAGE_ENABLED: "true",
            STORAGE_ENDPOINT: "https://branch.storage.example.test",
            STORAGE_REGION: "us-east-2",
            STORAGE_BUCKET: "private-bucket",
            STORAGE_ACCESS_KEY_ID: "test-key",
            STORAGE_SECRET_ACCESS_KEY: "test-secret",
        });
        const invalid = envSchema.safeParse({
            ...baseEnvironment,
            STORAGE_ENABLED: "true",
            STORAGE_ENDPOINT: "https://branch.storage.example.test",
            STORAGE_REGION: "us-east-2",
            STORAGE_BUCKET: "private-bucket",
            STORAGE_ACCESS_KEY_ID: "test-key",
            STORAGE_SECRET_ACCESS_KEY: "test-secret",
            STORAGE_UPLOAD_URL_TTL_SECONDS: "600",
            STORAGE_PENDING_UPLOAD_TTL_SECONDS: "300",
        });

        expect(valid.success).toBe(true);
        expect(invalid.success).toBe(false);
    });
});
