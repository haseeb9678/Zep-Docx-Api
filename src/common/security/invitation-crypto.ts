import {
    createCipheriv,
    createDecipheriv,
    randomBytes,
    createHash,
} from "node:crypto";

import { env } from "../../config/env.js";
import { AppError } from "../errors/app.error.js";

const VERSION = "v1";

const key = (): Buffer => {
    if (!env.INVITATION_ENCRYPTION_KEY) {
        throw new AppError(
            "Invitation encryption is not configured",
            503,
            "SERVICE_UNAVAILABLE"
        );
    }
    return Buffer.from(env.INVITATION_ENCRYPTION_KEY, "hex");
};

export const createInvitationToken = (): string =>
    randomBytes(32).toString("base64url");

export const hashInvitationToken = (token: string): string =>
    createHash("sha256").update(token).digest("hex");

export const encryptInvitationPayload = (payload: unknown): string => {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key(), iv);
    const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [
        VERSION,
        iv.toString("base64url"),
        tag.toString("base64url"),
        encrypted.toString("base64url"),
    ].join(".");
};

export const decryptInvitationPayload = <T>(value: string): T => {
    const parts = value.split(".");
    if (parts.length !== 4 || parts[0] !== VERSION) {
        throw new Error("Invalid encrypted invitation payload");
    }
    const iv = Buffer.from(parts[1], "base64url");
    const tag = Buffer.from(parts[2], "base64url");
    const encrypted = Buffer.from(parts[3], "base64url");
    if (iv.length !== 12 || tag.length !== 16) {
        throw new Error("Invalid encrypted invitation payload");
    }
    const decipher = createDecipheriv("aes-256-gcm", key(), iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([
        decipher.update(encrypted),
        decipher.final(),
    ]);
    return JSON.parse(plaintext.toString("utf8")) as T;
};
