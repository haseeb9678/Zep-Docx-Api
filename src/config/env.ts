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
        .default(5),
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