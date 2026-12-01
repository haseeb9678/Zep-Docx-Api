import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword, needsPasswordRehash } from "./password.js";

describe("Argon2id password utilities", () => {
    it("hashes and verifies a password", async () => {
        const hash = await hashPassword("correct horse battery");
        expect(await verifyPassword("correct horse battery", hash)).toBe(true);
        expect(await verifyPassword("wrong password", hash)).toBe(false);
    });

    it("reports a matching configuration as requiring no rehash", async () => {
        const hash = await hashPassword("correct horse battery");
        expect(needsPasswordRehash(hash)).toBe(false);
    });
});
