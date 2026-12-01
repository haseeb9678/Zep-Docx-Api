import { appendFile } from "node:fs/promises";
import { resolve } from "node:path";
import { env } from "../../config/env.js";

export const emailService = {
    async sendVerificationEmail(email: string, token: string): Promise<void> {
        await writeOutbox("EMAIL_VERIFICATION", email, token);
    },
    async sendPasswordResetEmail(email: string, token: string): Promise<void> {
        await writeOutbox("PASSWORD_RESET", email, token);
    },
};

const writeOutbox = async (kind: string, email: string, token: string): Promise<void> => {
    if (env.EMAIL_DELIVERY_MODE !== "console" || env.NODE_ENV === "production") {
        return;
    }
    const path = resolve(process.cwd(), ".zep-dot-email-outbox.jsonl");
    await appendFile(path, `${JSON.stringify({
        kind,
        email,
        token,
        createdAt: new Date().toISOString(),
    })}\n`, "utf8");
};
