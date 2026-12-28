import "dotenv/config";
import { z } from "zod";
import { hasHeaderControls, isEmailFrom, isEmailMailbox } from "../infrastructure/email/email.address.js";
import { validateDatabaseTarget } from "../infrastructure/database/connection.js";
import { allowsFrontendProtocol, isLoopbackFrontend } from "./frontend-url.js";
import {
    PDF_AUDIT_CERTIFICATE_DEFAULT_MAX_PAGES,
    PDF_AUDIT_CERTIFICATE_MAX_PAGES,
    PDF_OUTPUT_MAX_BYTES,
    PDF_SOURCE_MAX_BYTES,
    PDF_SOURCE_MAX_PAGES,
} from "./pdf-limits.js";

const emailFromSchema = z.string().refine(isEmailFrom, "EMAIL_FROM must be an email address or a display name with an email address").transform((value) => value.trim());
const emailProviderSchema = z.enum(["none", "console", "ses"]);

const optionalEmailFromSchema = z.preprocess(
    (value) => typeof value === "string" && value.trim() === "" ? undefined : value,
    emailFromSchema.optional()
);
const optionalEmailSchema = z.preprocess(
    (value) => typeof value === "string" && value.trim() === "" ? undefined : value,
    z.email().optional()
);
const optionalSecretSchema = z.preprocess(
    (value) => typeof value === "string" && value.trim() === "" ? undefined : value,
    z.string().trim().min(1).optional()
);
const optionalUrlSchema = z.preprocess(
    (value) => typeof value === "string" && value.trim() === "" ? undefined : value,
    z.url({ protocol: /^https$/ }).optional()
);

export const parseFrontendOrigin = (value: string): string | undefined => {
    // Check the original text before URL normalization can erase a path or empty credentials.
    const hasOriginSyntax = /^https?:\/\/(?:\[[a-f0-9:.]+\]|[^\s:/@\\?#*%\[\]]+)(?::[0-9]+)?\/?$/iu.test(value);
    const url = hasOriginSyntax ? URL.parse(value) : null;
    return url && !url.hostname.includes("*") ? url.origin : undefined;
};

const originListSchema = z.string().transform((value, context) => {
    const origins = new Set<string>();
    for (const [index, entry] of value.split(",").entries()) {
        const origin = parseFrontendOrigin(entry.trim());
        if (!origin) {
            context.addIssue({
                code: "custom",
                message: `Entry ${index + 1} must be an HTTP(S) origin without a path, query, fragment, credentials, or wildcard`,
            });
        } else {
            origins.add(origin);
        }
    }
    return [...origins];
});

export const cognitoEnvSchema = z.object({
    COGNITO_USER_POOL_ID: z.string().trim().regex(/^[a-z]{2}(?:-[a-z0-9]+)+-\d_[A-Za-z0-9]+$/),
    COGNITO_CLIENT_ID: z.string().trim().regex(/^[A-Za-z0-9]{1,128}$/),
    COGNITO_CLIENT_SECRET: z.string().min(24),
    COGNITO_RATE_LIMIT_KEY: z.string().min(32),
    COGNITO_OAUTH_DOMAIN: optionalSecretSchema,
    COGNITO_OAUTH_REDIRECT_URI: optionalSecretSchema,
    COGNITO_OAUTH_PROVIDERS: optionalSecretSchema,
});

export const envSchema = z.object({
    // Application configuration
    NODE_ENV: z
        .enum(["development", "production", "test"])
        .default("development"),

    PORT: z.coerce
        .number()
        .int()
        .min(1)
        .max(65535)
        .default(3000),

    TRUST_PROXY_HOPS: z.coerce
        .number()
        .int()
        .min(0)
        .max(5)
        .default(process.env.VERCEL === "1" ? 1 : 0),

    // CORS configuration
    CLIENT_URL: z.url({
        protocol: /^https?$/,
    }),
    CORS_ALLOWED_ORIGINS: originListSchema.optional(),
    ...cognitoEnvSchema.partial().shape,

    // Logging configuration
    PERFORMANCE_LOG_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0),
    LOG_LEVEL: z
        .enum([
            "fatal",
            "error",
            "warn",
            "info",
            "debug",
            "trace",
            "silent",
        ])
        .default("info"),

    // PostgreSQL configuration
    DATABASE_URL: z.url({
        protocol: /^postgres(ql)?$/,
    }),
    // Database connection pool configuration
    DB_POOL_MAX: z.coerce
        .number()
        .int()
        .min(1)
        .max(50)
        .default(process.env.NODE_ENV === "production" ? 1 : 2),

    // Object storage configuration (disabled unless explicitly enabled)
    STORAGE_ENABLED: z.enum(["true", "false"])
        .default("false")
        .transform((value) => value === "true"),
    STORAGE_BUCKET: z.preprocess(
        (value) => typeof value === "string" && value.trim() === "" ? undefined : value,
        z.string().trim().min(3).max(63)
            .regex(/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])$/)
            .optional()
    ),
    STORAGE_MAX_FILE_SIZE_MB: z.coerce.number().int().min(1).max(100).default(100),
    STORAGE_UPLOAD_URL_TTL_SECONDS: z.coerce.number().int().min(30).max(900).default(300),
    STORAGE_DOWNLOAD_URL_TTL_SECONDS: z.coerce.number().int().min(30).max(900).default(300),
    STORAGE_PENDING_UPLOAD_TTL_SECONDS: z.coerce.number().int().min(300).max(86_400).default(3600),
    STORAGE_MAX_PENDING_UPLOADS: z.coerce.number().int().min(1).max(25).default(5),
    STORAGE_MAX_DAILY_UPLOAD_MB: z.coerce.number().int().min(25).max(6_000).default(100),
    SIGNING_FRONTEND_URL: z.preprocess(
        (value) => typeof value === "string" && value.trim() === "" ? undefined : value,
        z.url({ protocol: /^https?$/ }).optional()
    ),
    DOCUMENT_EMAIL_READY: z.enum(["true", "false"]).transform(value => value === "true").optional(),
    INVITATION_ENCRYPTION_KEY: optionalSecretSchema
        .refine(
            (value) => value === undefined || /^[a-fA-F0-9]{64}$/.test(value),
            "INVITATION_ENCRYPTION_KEY must be 64 hexadecimal characters"
        ),
    DB_HEALTH_TOKEN: optionalSecretSchema,
    SIGNING_INVITATION_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(7),
    INVITATION_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(1).max(3600).default(60),
    INVITATION_RESEND_LIMIT_PER_HOUR: z.coerce.number().int().min(1).max(20).default(5),
    OUTBOX_WORKER_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(20),
    OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
    OUTBOX_CLAIM_LEASE_SECONDS: z.coerce.number().int().min(30).max(3600).default(120),
    SQS_JOB_QUEUE_URL: optionalUrlSchema.refine(value => {
        if (!value) return true;
        const url = new URL(value);
        return url.protocol === "https:" && /^sqs\.[a-z0-9-]+\.amazonaws\.com$/.test(url.hostname) &&
            /^\/\d{12}\/[a-zA-Z0-9_-]{1,80}$/.test(url.pathname) && !url.username && !url.password && !url.port && !url.search && !url.hash;
    }, "Use the regional HTTPS URL of a standard SQS queue"),
    JOB_EXECUTION_BUDGET_SECONDS: z.coerce.number().int().min(15).max(270).default(240),
    MAX_REVISION_SNAPSHOT_BYTES: z.coerce.number().int().min(1024).max(2_097_152).default(2_097_152),
    SIGNING_SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(24).default(8),
    SIGNING_CONSENT_POLICY_VERSION: z.string().trim().min(1).max(100).default("ELECTRONIC_CONSENT_V1"),
    SIGNING_CONSENT_TEXT: z.string().trim().min(1).max(20_000).default(
        "I consent to use electronic records and electronic signatures for this agreement."
    ),
    MAX_RECIPIENTS_PER_ENVELOPE: z.coerce.number().int().min(1).max(100).default(50),
    MAX_FIELDS_PER_ENVELOPE: z.coerce.number().int().min(1).max(1000).default(500),
    MAX_FIELD_BATCH_OPERATIONS: z.coerce.number().int().min(1).max(100).default(100),
    MAX_FIELD_OPTIONS: z.coerce.number().int().min(2).max(100).default(50),
    MAX_FIELD_LABEL_LENGTH: z.coerce.number().int().min(1).max(255).default(200),
    MAX_FIELD_PLACEHOLDER_LENGTH: z.coerce.number().int().min(1).max(255).default(250),
    MAX_FIELD_CONFIGURATION_BYTES: z.coerce.number().int().min(1024).max(65536).default(16384),
    PDF_MAX_SOURCE_BYTES: z.coerce.number().int().min(1_048_576).max(PDF_SOURCE_MAX_BYTES).default(PDF_SOURCE_MAX_BYTES),
    PDF_MAX_OUTPUT_BYTES: z.coerce.number().int().min(1_048_576).max(PDF_OUTPUT_MAX_BYTES).default(PDF_OUTPUT_MAX_BYTES),
    PDF_MAX_SOURCE_PAGES: z.coerce.number().int().min(1).max(PDF_SOURCE_MAX_PAGES).default(PDF_SOURCE_MAX_PAGES),
    PDF_MAX_AUDIT_CERTIFICATE_PAGES: z.coerce.number().int().min(1)
        .max(PDF_AUDIT_CERTIFICATE_MAX_PAGES).default(PDF_AUDIT_CERTIFICATE_DEFAULT_MAX_PAGES),
    PDF_WORKER_CONCURRENT: z.coerce.number().int().min(1).max(10).default(2),
    PDF_CLAIM_LEASE_SECONDS: z.coerce.number().int().min(30).max(3600).default(600),

    // API rate limiting
    RATE_LIMIT_WINDOW_MS: z.coerce
        .number()
        .int()
        .positive()
        .default(60_000),

    RATE_LIMIT_MAX: z.coerce
        .number()
        .int()
        .positive()
        .default(200),

    // GraphQL operation limits
    GRAPHQL_MAX_DEPTH: z.coerce
        .number()
        .int()
        .positive()
        .default(8),

    GRAPHQL_MAX_ALIASES: z.coerce
        .number()
        .int()
        .nonnegative()
        .default(15),

    GRAPHQL_MAX_FIELDS: z.coerce
        .number()
        .int()
        .positive()
        .default(150),

    GRAPHQL_MAX_TOKENS: z.coerce
        .number()
        .int()
        .positive()
        .default(2000),
    EMAIL_PROVIDER: emailProviderSchema.default("console"),
    AWS_REGION: z.preprocess(
        (value) => typeof value === "string" ? value.trim() || undefined : value,
        z.string().regex(/^[a-z]{2}(?:-[a-z0-9]+)+-\d+$/).optional()
    ),
    EMAIL_FROM_NAME: z.preprocess(
        (value) => value === "" ? undefined : value,
        z.string().min(1).refine((value) => !hasHeaderControls(value) && Buffer.byteLength(value) <= 160)
            .transform((value) => value.trim() || undefined).optional()
    ),
    SES_CONFIGURATION_SET: z.preprocess(
        (value) => typeof value === "string" ? value.trim() || undefined : value,
        z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/).optional()
    ),
    LOCAL_DOCUMENT_EMAIL_RECIPIENTS: z.preprocess(
        (value) => typeof value === "string" && value.trim() === "" ? undefined : value,
        z.string().optional().default("")
    ),
    EMAIL_FROM: optionalEmailFromSchema,
    EMAIL_REPLY_TO: optionalEmailSchema,
    EMAIL_SUPPORT_EMAIL: optionalEmailSchema,
    EMAIL_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(10000),

}).superRefine((config, context) => {
    try {
        validateDatabaseTarget(config);
    } catch (error) {
        context.addIssue({ code: "custom", path: ["DATABASE_URL"], message: (error as Error).message });
    }
    if (config.SQS_JOB_QUEUE_URL && config.SQS_JOB_QUEUE_URL.split(".")[1] !== config.AWS_REGION) {
        context.addIssue({ code: "custom", path: ["AWS_REGION"], message: "AWS_REGION must match the SQS queue region" });
    }
    if (config.NODE_ENV !== "test" && !config.INVITATION_ENCRYPTION_KEY) {
        context.addIssue({
            code: "custom",
            path: ["INVITATION_ENCRYPTION_KEY"],
            message: "INVITATION_ENCRYPTION_KEY is required outside test environments",
        });
    }
    for (const key of ["CLIENT_URL", "SIGNING_FRONTEND_URL"] as const) {
        const value = config[key];
        if (!value) continue;
        const url = new URL(value);
        if (key === "SIGNING_FRONTEND_URL" && !parseFrontendOrigin(value)) {
            context.addIssue({ code: "custom", path: [key], message: "SIGNING_FRONTEND_URL must be an origin without a path, query or fragment" });
        }
        if (url.hostname.includes("*") || url.username || url.password) {
            context.addIssue({ code: "custom", path: [key], message: `${key} must use a concrete host without credentials` });
        }
        if (!allowsFrontendProtocol(url, config.NODE_ENV)) {
            context.addIssue({ code: "custom", path: [key], message: `${key} must use HTTPS or development loopback HTTP` });
        }
    }
    if (config.NODE_ENV === "production") {
        for (const key of ["CORS_ALLOWED_ORIGINS"] as const) {
            const hasInsecureOrigin = config[key]?.some((origin) => {
                const url = new URL(origin);
                return url.protocol !== "https:" && !isLoopbackFrontend(url.hostname);
            });
            if (hasInsecureOrigin) {
                context.addIssue({ code: "custom", path: [key], message: "Production origins must use HTTPS, except explicitly listed loopback origins" });
            }
        }
    }
    if (config.NODE_ENV === "production" && config.EMAIL_PROVIDER === "console") {
        context.addIssue({
            code: "custom",
            path: ["EMAIL_PROVIDER"],
            message: "The console email outbox is only available in development and test",
        });
    }
    if (config.EMAIL_PROVIDER === "ses") {
        if (!config.AWS_REGION) {
            context.addIssue({ code: "custom", path: ["AWS_REGION"], message: "AWS_REGION is required when EMAIL_PROVIDER=ses" });
        }
        if (!config.EMAIL_FROM || !isEmailMailbox(config.EMAIL_FROM)) {
            context.addIssue({ code: "custom", path: ["EMAIL_FROM"], message: "Set EMAIL_FROM to a bare, verified address when EMAIL_PROVIDER=ses. Use EMAIL_FROM_NAME for the display name." });
        }
    }
    if (config.STORAGE_ENABLED) {
        if (
            config.STORAGE_PENDING_UPLOAD_TTL_SECONDS <
            config.STORAGE_UPLOAD_URL_TTL_SECONDS
        ) {
            context.addIssue({
                code: "custom",
                path: ["STORAGE_PENDING_UPLOAD_TTL_SECONDS"],
                message: "Pending upload expiration must not be shorter than the upload URL expiration",
            });
        }
        if (!config.STORAGE_BUCKET) {
            context.addIssue({
                code: "custom",
                path: ["STORAGE_BUCKET"],
                message: "STORAGE_BUCKET is required when STORAGE_ENABLED=true",
            });
        }
        if (!config.AWS_REGION) {
            context.addIssue({ code: "custom", path: ["AWS_REGION"], message: "AWS_REGION is required when storage is enabled" });
        }
    }
}).transform((config) => ({
    ...config,
    CORS_ALLOWED_ORIGINS: config.CORS_ALLOWED_ORIGINS ?? [new URL(config.CLIENT_URL).origin],
}));

// Validate environment variables
const parsedSchema = envSchema.safeParse(process.env);

// Fail fast if environment configuration is invalid
if (!parsedSchema.success) {
    console.error(
        "Invalid environment configuration:",
        z.flattenError(parsedSchema.error).fieldErrors
    );

    process.exit(1);
}

// Export validated and type-safe environment variables
export const env = parsedSchema.data;
