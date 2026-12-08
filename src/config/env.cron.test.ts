import { afterEach, describe, expect, it, vi } from "vitest";

import { envSchema } from "./env.js";

const productionVercelEnvironment = {
    NODE_ENV: "production",
    CLIENT_URL: "https://app.example.test",
    DATABASE_URL: "postgresql://user:password@localhost:5432/zep",
    JWT_SECRET: "a".repeat(128),
    EMAIL_DELIVERY_MODE: "none",
    INVITATION_ENCRYPTION_KEY: "b".repeat(64),
};

describe("environment validation", () => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it("requires a cron secret in production Vercel deployments", () => {
        vi.stubEnv("VERCEL", "1");

        const missingSecret = envSchema.safeParse(productionVercelEnvironment);
        const configuredSecret = envSchema.safeParse({
            ...productionVercelEnvironment,
            CRON_SECRET: "test-cron-secret",
        });

        expect(missingSecret.success).toBe(false);
        expect(missingSecret.error?.issues).toContainEqual(
            expect.objectContaining({ path: ["CRON_SECRET"] })
        );
        expect(configuredSecret.success).toBe(true);
    });

    it("requires the invitation encryption key outside test environments", () => {
        const developmentEnvironment = {
            NODE_ENV: "development",
            CLIENT_URL: "http://localhost:4200",
            DATABASE_URL: "postgresql://user:password@localhost:5432/zep",
            JWT_SECRET: "a".repeat(128),
        };
        const missingKey = envSchema.safeParse(developmentEnvironment);
        const configuredKey = envSchema.safeParse({
            ...developmentEnvironment,
            INVITATION_ENCRYPTION_KEY: "c".repeat(64),
        });

        expect(missingKey.success).toBe(false);
        expect(missingKey.error?.issues).toContainEqual(
            expect.objectContaining({ path: ["INVITATION_ENCRYPTION_KEY"] })
        );
        expect(configuredKey.success).toBe(true);
    });

    it("requires signed queue configuration instead of a cron secret in QStash mode", () => {
        vi.stubEnv("VERCEL", "1");
        const qstash = { ...productionVercelEnvironment, JOB_PROVIDER: "qstash" };
        const missing = envSchema.safeParse(qstash);
        expect(missing.error?.issues.map((issue) => issue.path[0])).toEqual([
            "PUBLIC_BACKEND_URL", "QSTASH_TOKEN", "QSTASH_CURRENT_SIGNING_KEY", "QSTASH_NEXT_SIGNING_KEY",
        ]);
        expect(envSchema.safeParse({ ...qstash, PUBLIC_BACKEND_URL: "https://api.example.test",
            QSTASH_TOKEN: "test", QSTASH_CURRENT_SIGNING_KEY: "current", QSTASH_NEXT_SIGNING_KEY: "next" }).success).toBe(true);
    });
});
