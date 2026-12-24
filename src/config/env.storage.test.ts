import { describe, expect, it } from "vitest";
import { envSchema } from "./env.js";

const baseEnvironment = {
    NODE_ENV: "test",
    CLIENT_URL: "http://localhost:4200",
    DATABASE_URL: "postgresql://user:password@localhost:5432/zep_test",
            COGNITO_USER_POOL_ID: "us-east-1_TestPool",
            COGNITO_CLIENT_ID: "TestClient",
            COGNITO_CLIENT_SECRET: "fixture-cognito-client-secret",
            COGNITO_RATE_LIMIT_KEY: "fixture-cognito-rate-limit-key-for-tests",
    INVITATION_ENCRYPTION_KEY: "b".repeat(64),
};

describe("storage environment validation", () => {
    it("keeps storage disabled by default without requiring credentials", () => {
        const result = envSchema.safeParse(baseEnvironment);

        expect(result.success).toBe(true);
        if (result.success) {
            expect(result.data.STORAGE_ENABLED).toBe(false);
            expect(result.data.STORAGE_MAX_FILE_SIZE_MB).toBe(100);
        }
    });

    it("validates AWS bucket configuration without explicit credentials and requires URL TTL to fit pending TTL", () => {
        const valid = envSchema.safeParse({
            ...baseEnvironment,
            STORAGE_ENABLED: "true",
            AWS_REGION: "us-east-2",
            STORAGE_BUCKET: "private-bucket",
        });
        const invalid = envSchema.safeParse({
            ...baseEnvironment,
            STORAGE_ENABLED: "true",
            AWS_REGION: "us-east-2",
            STORAGE_BUCKET: "private-bucket",
            STORAGE_UPLOAD_URL_TTL_SECONDS: "600",
            STORAGE_PENDING_UPLOAD_TTL_SECONDS: "300",
        });

        expect(valid.success).toBe(true);
        expect(invalid.success).toBe(false);
    });
});
