import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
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

    // CORS configuration
    CLIENT_URL: z.url({
        protocol: /^https?$/,
    }),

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
    PASSWORD_RESET_TOKEN_TTL_MINUTES: z.coerce
        .number().int().min(5).max(1440).default(30),
    EMAIL_DELIVERY_MODE: z.enum(["none", "console"]).default("console"),

    GOOGLE_CLIENT_ID: z.string().trim().optional(),
    GOOGLE_CLIENT_SECRET: z.string().trim().optional(),
    GOOGLE_REDIRECT_URI: z.url().optional(),
    GITHUB_CLIENT_ID: z.string().trim().optional(),
    GITHUB_CLIENT_SECRET: z.string().trim().optional(),
    GITHUB_REDIRECT_URI: z.url().optional(),
    TRUSTED_FRONTEND_ORIGINS: z.string().optional(),
});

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