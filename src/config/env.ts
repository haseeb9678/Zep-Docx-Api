import "dotenv/config";
import { z } from "zod";
import { hasHeaderControls, isEmailFrom, isEmailMailbox } from "../infrastructure/email/email.address.js";

const emailFromSchema = z.string().refine(isEmailFrom, "EMAIL_FROM must be an email address or a display name with an email address").transform((value) => value.trim());
const emailProviderSchema = z.enum(["none", "console", "resend", "ses"]);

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
const optionalStorageEndpointSchema = z.preprocess(
    (value) => typeof value === "string" && value.trim() === "" ? undefined : value,
    z.url({ protocol: /^https$/ }).optional()
);
const optionalStorageStringSchema = z.preprocess(
    (value) => typeof value === "string" && value.trim() === "" ? undefined : value,
    z.string().trim().min(1).optional()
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

const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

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

    // Logging configuration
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
    RDS_DATABASE_HOST: z.string().optional(),
    RDS_DATABASE_NAME: z.string().optional(),
    RDS_DATABASE_USER: z.string().optional(),

    DIRECT_URL: z.url({
        protocol: /^postgres(ql)?$/,
    }).optional(),

    // Database connection pool configuration
    DB_POOL_MAX: z.coerce
        .number()
        .int()
        .min(1)
        .max(50)
        .default(process.env.NODE_ENV === "production" ? 1 : 5),

    // Object storage configuration (disabled unless explicitly enabled)
    STORAGE_ENABLED: z.enum(["true", "false"])
        .default("false")
        .transform((value) => value === "true"),
    STORAGE_PROVIDER: z.enum(["NEON", "AWS_S3"]).default("NEON"),
    STORAGE_ENDPOINT: optionalStorageEndpointSchema,
    STORAGE_REGION: optionalStorageStringSchema,
    STORAGE_BUCKET: z.preprocess(
        (value) => typeof value === "string" && value.trim() === "" ? undefined : value,
        z.string().trim().min(3).max(63)
            .regex(/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])$/)
            .optional()
    ),
    STORAGE_ACCESS_KEY_ID: optionalStorageStringSchema,
    STORAGE_SECRET_ACCESS_KEY: optionalSecretSchema,
    STORAGE_FORCE_PATH_STYLE: z.enum(["true", "false"])
        .default("true")
        .transform((value) => value === "true"),
    STORAGE_MAX_FILE_SIZE_MB: z.coerce.number().int().min(1).max(50).default(25),
    STORAGE_UPLOAD_URL_TTL_SECONDS: z.coerce.number().int().min(30).max(900).default(300),
    STORAGE_DOWNLOAD_URL_TTL_SECONDS: z.coerce.number().int().min(30).max(900).default(300),
    STORAGE_PENDING_UPLOAD_TTL_SECONDS: z.coerce.number().int().min(300).max(86_400).default(3600),
    STORAGE_MAX_PENDING_UPLOADS: z.coerce.number().int().min(1).max(25).default(5),
    STORAGE_MAX_DAILY_UPLOAD_MB: z.coerce.number().int().min(25).max(6_000).default(100),
    SIGNING_FRONTEND_URL: z.preprocess(
        (value) => typeof value === "string" && value.trim() === "" ? undefined : value,
        z.url({ protocol: /^https?$/ }).optional()
    ),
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
    OUTBOX_WORKER_CONCURRENT: z.coerce.number().int().min(1).max(20).default(5),
    OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
    OUTBOX_CLAIM_LEASE_SECONDS: z.coerce.number().int().min(30).max(3600).default(120),
    CRON_SECRET: optionalSecretSchema,
    JOB_PROVIDER: z.enum(["local", "qstash"]).default("local"),
    PUBLIC_BACKEND_URL: optionalStorageEndpointSchema.refine((value) => {
        if (!value) return true;
        const url = URL.parse(value);
        return !!url && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash;
    }, "PUBLIC_BACKEND_URL must be an HTTPS origin"),
    QSTASH_TOKEN: optionalSecretSchema,
    QSTASH_CURRENT_SIGNING_KEY: optionalSecretSchema,
    QSTASH_NEXT_SIGNING_KEY: optionalSecretSchema,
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
    PDF_MAX_SOURCE_BYTES: z.coerce.number().int().min(1_048_576).max(100_000_000).default(25_000_000),
    PDF_MAX_OUTPUT_BYTES: z.coerce.number().int().min(1_048_576).max(100_000_000).default(50_000_000),
    PDF_MAX_PAGES: z.coerce.number().int().min(1).max(1000).default(100),
    PDF_WORKER_CONCURRENT: z.coerce.number().int().min(1).max(10).default(2),
    PDF_CLAIM_LEASE_SECONDS: z.coerce.number().int().min(30).max(3600).default(600),
    PDF_WORKER_POLL_INTERVAL_MS: z.coerce.number().int().min(250).max(60_000).default(2_000),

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

    // Authentication Rate Limiting
    AUTH_RATE_LIMIT_WINDOW_MS: z.coerce
        .number()
        .int()
        .positive()
        .default(900000),

    AUTH_RATE_LIMIT_MAX: z.coerce
        .number()
        .int()
        .positive()
        .default(5),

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
    // Authentication Configuration
    AUTH_PROVIDER: z.literal("LOCAL").default("LOCAL"),
    AUTH_SIGNUP_OTP_ENABLED: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),

    // JWT Configuration
    JWT_SECRET: z
        .string()
        .regex(
            /^[a-fA-F0-9]{128}$/,
            "JWT_SECRET must be a 128-character hexadecimal string"
        ),

    JWT_ACCESS_TOKEN_EXPIRES_IN: z
        .string()
        .regex(
            /^[1-9]\d*[smhd]$/,
            "JWT expiration must be a valid duration, e.g. 15m, 1h, 7d"
        )
        .default("15m"),

    JWT_ISSUER: z
        .string()
        .trim()
        .min(1, "JWT_ISSUER is required")
        .default("zep-dot"),

    JWT_AUDIENCE: z
        .string()
        .trim()
        .min(1, "JWT_AUDIENCE is required")
        .default("zep-dot-api"),

    // Refresh Token Configuration
    REFRESH_TOKEN_EXPIRES_IN_DAYS: z
        .coerce
        .number()
        .int()
        .min(1)
        .max(90)
        .default(7),

    SESSION_ABSOLUTE_LIFETIME_DAYS: z.coerce
        .number()
        .int()
        .min(1)
        .max(90)
        .default(30),

    COOKIE_NAME: z.string().trim().min(1).default("zep_dot_refresh"),
    COOKIE_SECURE: z.enum(["true", "false"]).default("false"),
    COOKIE_SAMESITE: z.enum(["lax", "strict", "none"]).default("lax"),
    COOKIE_DOMAIN: z.string().trim().optional(),

    EMAIL_VERIFICATION_TOKEN_TTL_MINUTES: z.coerce
        .number().int().min(5).max(1440).default(60),
    AUTH_OTP_TTL_MINUTES: z.coerce
        .number().int().min(5).max(30).default(10),
    PASSWORD_RESET_TOKEN_TTL_MINUTES: z.coerce
        .number().int().min(5).max(1440).default(30),
    EMAIL_PROVIDER: emailProviderSchema.optional(),
    EMAIL_DELIVERY_MODE: emailProviderSchema.optional(),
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
    SES_VERCEL_ROLE_ARN: z.preprocess(
        (value) => typeof value === "string" ? value.trim() || undefined : value,
        z.string().regex(/^arn:aws(?:-[a-z-]+)?:iam::\d{12}:role\/[\w+=,.@/-]+$/).optional()
    ),
    RESEND_API_KEY: optionalSecretSchema,
    NEWSLETTER_RESEND_API_KEY: optionalSecretSchema,
    NEWSLETTER_RESEND_TOPIC_ID: z.preprocess(
        (value) => typeof value === "string" ? value.trim() || undefined : value,
        z.uuid().optional()
    ),
    EMAIL_FROM: optionalEmailFromSchema,
    EMAIL_REPLY_TO: optionalEmailSchema,
    EMAIL_SUPPORT_EMAIL: optionalEmailSchema,
    EMAIL_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(10000),

    GOOGLE_CLIENT_ID: z.string().trim().optional(),
    GOOGLE_CLIENT_SECRET: z.string().trim().optional(),
    GOOGLE_REDIRECT_URI: z.url().optional(),
    GITHUB_CLIENT_ID: z.string().trim().optional(),
    GITHUB_CLIENT_SECRET: z.string().trim().optional(),
    GITHUB_REDIRECT_URI: z.url().optional(),
    TRUSTED_FRONTEND_ORIGINS: z.preprocess(
        (value) => typeof value === "string" && value.trim() === "" ? undefined : value,
        originListSchema.default([])
    ),
}).transform((config) => {
    const provider = config.EMAIL_PROVIDER ?? config.EMAIL_DELIVERY_MODE ?? "console";
    return { ...config, EMAIL_PROVIDER: provider, EMAIL_DELIVERY_MODE: provider };
}).superRefine((config, context) => {
    if (config.JOB_PROVIDER === "qstash") {
        for (const name of ["PUBLIC_BACKEND_URL", "QSTASH_TOKEN", "QSTASH_CURRENT_SIGNING_KEY", "QSTASH_NEXT_SIGNING_KEY"] as const) {
            if (!config[name]) context.addIssue({ code: "custom", path: [name], message: `${name} is required when JOB_PROVIDER=qstash` });
        }
    }
    if (
        config.NODE_ENV === "production" &&
        config.SIGNING_FRONTEND_URL?.startsWith("http://") &&
        !loopbackHosts.has(new URL(config.SIGNING_FRONTEND_URL).hostname)
    ) {
        context.addIssue({
            code: "custom",
            path: ["SIGNING_FRONTEND_URL"],
            message: "SIGNING_FRONTEND_URL must use HTTPS in production",
        });
    }
    if (config.NODE_ENV !== "test" && !config.INVITATION_ENCRYPTION_KEY) {
        context.addIssue({
            code: "custom",
            path: ["INVITATION_ENCRYPTION_KEY"],
            message: "INVITATION_ENCRYPTION_KEY is required outside test environments",
        });
    }
    const client = new URL(config.CLIENT_URL);
    if (client.hostname.includes("*") || client.username || client.password) {
        context.addIssue({ code: "custom", path: ["CLIENT_URL"], message: "CLIENT_URL must use a concrete host without credentials" });
    }
    if (config.NODE_ENV === "production" && client.protocol !== "https:") {
        context.addIssue({
            code: "custom",
            path: ["CLIENT_URL"],
            message: "CLIENT_URL must use HTTPS in production",
        });
    }
    if (config.NODE_ENV === "production") {
        for (const key of ["CORS_ALLOWED_ORIGINS", "TRUSTED_FRONTEND_ORIGINS"] as const) {
            const hasInsecureOrigin = config[key]?.some((origin) => {
                const url = new URL(origin);
                return url.protocol !== "https:" && !loopbackHosts.has(url.hostname);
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
    if (
        config.NODE_ENV === "production" &&
        process.env.VERCEL === "1" &&
        config.JOB_PROVIDER === "local" &&
        !config.CRON_SECRET
    ) {
        context.addIssue({
            code: "custom",
            path: ["CRON_SECRET"],
            message: "CRON_SECRET is required for processing the outbox on Vercel",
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
    if (config.EMAIL_PROVIDER === "resend") {
        if (!config.RESEND_API_KEY) {
            context.addIssue({
                code: "custom",
                path: ["RESEND_API_KEY"],
                message: "RESEND_API_KEY is required when EMAIL_PROVIDER=resend",
            });
        }
        if (!config.EMAIL_FROM) {
            context.addIssue({
                code: "custom",
                path: ["EMAIL_FROM"],
                message: "EMAIL_FROM is required when EMAIL_PROVIDER=resend",
            });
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
        if (!config.STORAGE_REGION) {
            context.addIssue({
                code: "custom",
                path: ["STORAGE_REGION"],
                message: "STORAGE_REGION is required when STORAGE_ENABLED=true",
            });
        }
        if (config.STORAGE_PROVIDER === "NEON") {
            if (!config.STORAGE_ENDPOINT) {
                context.addIssue({
                    code: "custom",
                    path: ["STORAGE_ENDPOINT"],
                    message: "STORAGE_ENDPOINT is required for Neon Object Storage",
                });
            }
            if (!config.STORAGE_ACCESS_KEY_ID) {
                context.addIssue({
                    code: "custom",
                    path: ["STORAGE_ACCESS_KEY_ID"],
                    message: "STORAGE_ACCESS_KEY_ID is required for Neon Object Storage",
                });
            }
            if (!config.STORAGE_SECRET_ACCESS_KEY) {
                context.addIssue({
                    code: "custom",
                    path: ["STORAGE_SECRET_ACCESS_KEY"],
                    message: "STORAGE_SECRET_ACCESS_KEY is required for Neon Object Storage",
                });
            }
            if (!config.STORAGE_FORCE_PATH_STYLE) {
                context.addIssue({
                    code: "custom",
                    path: ["STORAGE_FORCE_PATH_STYLE"],
                    message: "Neon Object Storage requires path-style addressing",
                });
            }
        }
        if (Boolean(config.STORAGE_ACCESS_KEY_ID) !== Boolean(config.STORAGE_SECRET_ACCESS_KEY)) {
            context.addIssue({
                code: "custom",
                path: ["STORAGE_SECRET_ACCESS_KEY"],
                message: "Provide both storage access keys or neither",
            });
        }
    }
}).transform((config) => ({
    ...config,
    CORS_ALLOWED_ORIGINS: config.CORS_ALLOWED_ORIGINS ?? [
        ...new Set([new URL(config.CLIENT_URL).origin, ...config.TRUSTED_FRONTEND_ORIGINS]),
    ],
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
