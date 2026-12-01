import { appendFile } from "node:fs/promises";
import { resolve } from "node:path";
import { env } from "../../config/env.js";
import { AppError } from "../../common/errors/app.error.js";

export const emailService = {
    ensureAvailable(): void {
        if (env.NODE_ENV !== "development" || env.EMAIL_DELIVERY_MODE !== "console") {
            throw new AppError(
                "Email delivery is not configured for this environment",
                503,
                "SERVICE_UNAVAILABLE"
            );
        }
    },

    async sendVerificationEmail(email: string, token: string): Promise<void> {
        this.ensureAvailable();
        await writeOutbox("EMAIL_VERIFICATION", email, token);
    },
    async sendPasswordResetEmail(email: string, token: string): Promise<void> {
        this.ensureAvailable();
        await writeOutbox("PASSWORD_RESET", email, token);
    },
};

const writeOutbox = async (kind: string, email: string, token: string): Promise<void> => {
    const path = resolve(process.cwd(), ".zep-dot-email-outbox.jsonl");
    await appendFile(path, `${JSON.stringify({
        kind,
        email,
        token,
        createdAt: new Date().toISOString(),
    })}\n`, "utf8");
};
