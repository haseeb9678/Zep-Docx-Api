import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../../config/env.js";

const hashAuthOtp = (challengeId: string, code: string): string =>
    createHmac("sha256", Buffer.from(env.JWT_SECRET, "hex"))
        .update(`email-otp:${challengeId}:${code}`)
        .digest("hex");

export const isValidAuthOtp = (challengeId: string, code: string, hash: string): boolean => {
    if (!/^[a-f0-9]{64}$/i.test(hash)) return false;
    const expected = Buffer.from(hashAuthOtp(challengeId, code), "hex");
    const actual = Buffer.from(hash, "hex");
    return timingSafeEqual(expected, actual);
};

export { hashAuthOtp };

export type AccountCodePurpose = "reset" | "verify" | "change";
export const accountCodeKind = (purpose: AccountCodePurpose) => purpose === "verify" ? "EMAIL_VERIFICATION" : "PASSWORD_RESET";
export const accountCodeDigest = (purpose: AccountCodePurpose, challengeId: string, code: string) =>
    purpose + "." + hashAuthOtp(challengeId, purpose + ":" + code);
