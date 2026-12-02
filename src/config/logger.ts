import pino from "pino";
import { env } from "./env.js";

const isDevelopment = env.NODE_ENV === "development";

export const logger = pino({
    level: env.LOG_LEVEL,

    base: {
        service: "zep-docx-api",
        environment: env.NODE_ENV,
    },

    timestamp: pino.stdTimeFunctions.isoTime,

    redact: {
        paths: [
            "req.headers.authorization",
            "req.headers.cookie",
            "res.headers['set-cookie']",
            "password",
            "accessToken",
            "refreshToken",
            "signingToken",
            "RESEND_API_KEY",
            "resendApiKey",
            "apiKey",
            "api_key",
        ],
        censor: "[REDACTED]",
    },

    ...(isDevelopment && {
        transport: {
            target: "pino-pretty",
            options: {
                colorize: true,
                translateTime: "SYS:standard",
                ignore: "pid,hostname",
            },
        },
    }),
});