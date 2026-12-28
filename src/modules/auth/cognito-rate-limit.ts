import { createHmac } from "node:crypto";
import { AppError } from "../../common/errors/app.error.js";
import type { prisma } from "../../infrastructure/database/prisma.js";
import { measureRequestPhase } from "../../common/observability/request-performance.js";

export type CognitoAuthAction = "signup" | "confirm" | "resend" | "login" | "totp" | "forgot" | "reset" | "refresh" | "change" | "social_start" | "social_finish";
const controls: Record<CognitoAuthAction, readonly [number, number, number]> = {
    signup: [8, 3, 900],
    confirm: [20, 8, 900],
    resend: [12, 3, 900],
    login: [40, 8, 900],
    totp: [20, 8, 900],
    forgot: [12, 3, 900],
    reset: [24, 8, 900],
    refresh: [80, 15, 60],
    change: [15, 5, 900],
    social_start: [30, 30, 900],
    social_finish: [40, 40, 900],
};

export function createCognitoRateLimiter(database: Pick<typeof prisma, "$queryRaw">, key: string) {
    if (Buffer.byteLength(key) < 32) throw new Error("Missing Cognito rate limiter key.");
    const subject = (kind: "ip" | "account", value: string) =>
        createHmac("sha256", key).update(kind).update("\0").update(value).digest("hex");

    return async (action: CognitoAuthAction, ip: string, account: string) => {
        const [byIp, byAccount, span] = controls[action];
        const [result] = await measureRequestPhase("rateLimit", () => database.$queryRaw<
            { allowed: boolean; retryAfterSeconds: number }[]
        >`
            WITH ip AS (
                INSERT INTO public.cognito_auth_limits (action, subject_hash, bucket, attempts)
                VALUES (${action}, ${subject("ip", ip)}, floor(extract(epoch FROM statement_timestamp()) / ${span})::bigint, 1)
                ON CONFLICT (action, subject_hash) DO UPDATE SET
                    attempts = CASE WHEN cognito_auth_limits.bucket >= EXCLUDED.bucket
                        THEN LEAST(cognito_auth_limits.attempts + 1, ${byIp + 1}) ELSE 1 END,
                    bucket = GREATEST(cognito_auth_limits.bucket, EXCLUDED.bucket), updated_at = clock_timestamp()
                RETURNING attempts, bucket
            ), account AS (
                INSERT INTO public.cognito_auth_limits (action, subject_hash, bucket, attempts)
                SELECT ${action}, ${subject("account", account)}, bucket, 1 FROM ip WHERE attempts <= ${byIp}
                ON CONFLICT (action, subject_hash) DO UPDATE SET
                    attempts = CASE WHEN cognito_auth_limits.bucket >= EXCLUDED.bucket
                        THEN LEAST(cognito_auth_limits.attempts + 1, ${byAccount + 1}) ELSE 1 END,
                    bucket = GREATEST(cognito_auth_limits.bucket, EXCLUDED.bucket), updated_at = clock_timestamp()
                RETURNING attempts
            )
            SELECT EXISTS (SELECT 1 FROM account WHERE attempts <= ${byAccount}) AS allowed,
                ceil((ip.bucket + 1) * ${span} - extract(epoch FROM clock_timestamp()))::int AS "retryAfterSeconds"
            FROM ip
        `);
        if (!result?.allowed) {
            throw new AppError("Too many attempts.", 429, "TOO_MANY_REQUESTS",
                { retryAfterSeconds: Math.max(1, result?.retryAfterSeconds ?? span) });
        }
    };
}
