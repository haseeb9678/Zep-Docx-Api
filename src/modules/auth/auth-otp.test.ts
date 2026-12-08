import { describe, expect, it } from "vitest";
import { hashAuthOtp, isValidAuthOtp } from "./auth-otp.js";

describe("authentication email codes", () => {
    it("matches only the code bound to its challenge", () => {
        const challengeId = "e3972bd4-6cb2-4caf-a8cc-e634a9f568a0";
        const hash = hashAuthOtp(challengeId, "042681");

        expect(isValidAuthOtp(challengeId, "042681", hash)).toBe(true);
        expect(isValidAuthOtp(challengeId, "042682", hash)).toBe(false);
        expect(isValidAuthOtp("ce030644-66fe-4fdc-a9e1-9ea499bcccf7", "042681", hash)).toBe(false);
    });

    it("rejects malformed stored hashes", () => {
        expect(isValidAuthOtp("e3972bd4-6cb2-4caf-a8cc-e634a9f568a0", "042681", "not-a-hash")).toBe(false);
    });
});
