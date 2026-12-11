import { describe, expect, it } from "vitest";

import { envSchema } from "./env.js";

const config = {
    NODE_ENV: "test",
    CLIENT_URL: "https://app.example.test",
    DATABASE_URL: "postgresql://test:test@127.0.0.1:5432/zep_test",
    JWT_SECRET: "a".repeat(128),
};

describe("frontend origin configuration", () => {
    it("falls back to the primary browser origin without modifying the primary URL", () => {
        const CLIENT_URL = "https://APP.example.test:443/app";
        expect(envSchema.parse({ ...config, CLIENT_URL })).toMatchObject({
            CLIENT_URL,
            CORS_ALLOWED_ORIGINS: ["https://app.example.test"],
            TRUSTED_FRONTEND_ORIGINS: [],
        });
    });

    it("keeps legacy trusted origins in the fallback and replaces that fallback when explicitly configured", () => {
        const legacy = { ...config, TRUSTED_FRONTEND_ORIGINS: " https://login.example.test " };
        expect(envSchema.parse(legacy).CORS_ALLOWED_ORIGINS).toEqual([
            "https://app.example.test", "https://login.example.test",
        ]);
        expect(envSchema.parse({ ...legacy, CORS_ALLOWED_ORIGINS: "https://client.example.test" })).toMatchObject({
            CORS_ALLOWED_ORIGINS: ["https://client.example.test"],
            TRUSTED_FRONTEND_ORIGINS: ["https://login.example.test"],
        });
        expect(envSchema.parse({ ...config, TRUSTED_FRONTEND_ORIGINS: " " }).TRUSTED_FRONTEND_ORIGINS).toEqual([]);
    });

    it("trims and deduplicates entries after URL normalization", () => {
        const parsed = envSchema.parse({
            ...config,
            CORS_ALLOWED_ORIGINS: " http://localhost:3000 , https://SECOND.example.test:443/ , https://second.example.test ",
        });
        expect(parsed.CORS_ALLOWED_ORIGINS).toEqual(["http://localhost:3000", "https://second.example.test"]);
    });

    it.each([
        "", " ", "https://valid.example.test,", "*", "https://*.example.test", "https://%2a.example.test", "null",
        "not-a-url", "ftp://example.test", "https:///example.test", "https://example.test:99999", "https://example.test:",
        "https://＊.example.test",
        "https://example.test/account", "https://example.test/./", "https://example.test?", "https://example.test#",
        "https://example.test?key=value", "https://example.test#section", "https://user:password@example.test",
        "https://@example.test", "https://example.test\\route",
    ])("rejects invalid configured allowlists (%j)", (CORS_ALLOWED_ORIGINS) => {
        const parsed = envSchema.safeParse({ ...config, CORS_ALLOWED_ORIGINS });
        expect(parsed.error?.issues).toContainEqual(expect.objectContaining({ path: ["CORS_ALLOWED_ORIGINS"] }));
    });

    it("validates OAuth return origins independently and requires HTTPS for deployed production origins", () => {
        const production = { ...config, NODE_ENV: "production", EMAIL_PROVIDER: "none", INVITATION_ENCRYPTION_KEY: "b".repeat(64), CRON_SECRET: "test" };
        expect(envSchema.safeParse({
            ...production, CORS_ALLOWED_ORIGINS: "https://app.example.test,http://localhost:4200,http://127.0.0.1:3000,http://[::1]:5173",
        }).success).toBe(true);
        const invalid = envSchema.safeParse({
            ...production, CORS_ALLOWED_ORIGINS: "http://localhost.example.test", TRUSTED_FRONTEND_ORIGINS: "https://login.example.test/path",
        });
        expect(invalid.error?.issues.map((issue) => issue.path)).toContainEqual(["TRUSTED_FRONTEND_ORIGINS"]);
        const insecure = envSchema.safeParse({
            ...production, CORS_ALLOWED_ORIGINS: "http://localhost.example.test", TRUSTED_FRONTEND_ORIGINS: "http://login.example.test",
        });
        expect(insecure.error?.issues.map((issue) => issue.path)).toEqual([
            ["CORS_ALLOWED_ORIGINS"], ["TRUSTED_FRONTEND_ORIGINS"],
        ]);
    });
});
