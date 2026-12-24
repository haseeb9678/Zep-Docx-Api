import { describe, expect, it } from "vitest";

import { envSchema } from "./env.js";

const productionEnvironment = {
    NODE_ENV: "production",
    CLIENT_URL: "https://app.example.test",
    DATABASE_URL: "postgresql://zep_docx_runtime:fixture@zep-doc-prod.cwz6gyku4cwa.us-east-1.rds.amazonaws.com:5432/zep",
            COGNITO_USER_POOL_ID: "us-east-1_TestPool",
            COGNITO_CLIENT_ID: "TestClient",
            COGNITO_CLIENT_SECRET: "fixture-cognito-client-secret",
            COGNITO_RATE_LIMIT_KEY: "fixture-cognito-rate-limit-key-for-tests",
    EMAIL_PROVIDER: "none",
    INVITATION_ENCRYPTION_KEY: "b".repeat(64),
};

describe("environment validation", () => {
    it("defaults source PDF and audit certificate limits independently", () => {
        const parsed = envSchema.safeParse(productionEnvironment);
        expect(parsed.success).toBe(true);
        if (parsed.success) {
            expect(parsed.data.PDF_MAX_SOURCE_BYTES).toBe(100 * 1024 * 1024);
            expect(parsed.data.PDF_MAX_SOURCE_PAGES).toBe(1000);
            expect(parsed.data.PDF_MAX_OUTPUT_BYTES).toBe(128 * 1024 * 1024);
            expect(parsed.data.PDF_MAX_AUDIT_CERTIFICATE_PAGES).toBe(100);
        }
    });

    it("keeps the audit certificate page ceiling independent from source PDF pages", () => {
        expect(envSchema.safeParse({
            ...productionEnvironment,
            PDF_MAX_SOURCE_PAGES: "1000",
            PDF_MAX_AUDIT_CERTIFICATE_PAGES: "101",
        }).success).toBe(false);
    });

    it("requires the invitation encryption key outside test environments", () => {
        const developmentEnvironment = {
            NODE_ENV: "development",
            CLIENT_URL: "http://localhost:4200",
            DATABASE_URL: "postgresql://zep_docx_development:fixture@zep-doc-prod.cwz6gyku4cwa.us-east-1.rds.amazonaws.com:5432/zep",
            COGNITO_USER_POOL_ID: "us-east-1_TestPool",
            COGNITO_CLIENT_ID: "TestClient",
            COGNITO_CLIENT_SECRET: "fixture-cognito-client-secret",
            COGNITO_RATE_LIMIT_KEY: "fixture-cognito-rate-limit-key-for-tests",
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

    it("requires the configured SQS queue URL to use the configured region", () => {
        const env = { ...productionEnvironment, AWS_REGION: "us-east-1" };
        const url = "https://sqs.us-east-1.amazonaws.com/123456789012/zep-docx-prod-jobs";
        expect(envSchema.safeParse({ ...env, SQS_JOB_QUEUE_URL: url }).success).toBe(true);
        expect(envSchema.safeParse({ ...env, SQS_JOB_QUEUE_URL: url.replace("us-east-1", "us-west-2") }).success).toBe(false);
    });
});
