import { describe, expect, it } from "vitest";
import { updateUserProfileSchema } from "./user.validation.js";

const photo = "asset:82c3d20e-f51f-4565-8529-6da4c145bc47";

describe("profile photo updates", () => {
    it.each([photo, null])("accepts a supported avatar", (avatarUrl) => {
        expect(updateUserProfileSchema.parse({ avatarUrl })).toEqual({ avatarUrl });
    });

    it.each([
        "data:image/svg+xml;base64,PHN2Zy8+",
        "data:image/webp;base64,AAAA",
        "data:image/webp;base64," + Buffer.alloc(8193).toString("base64"),
        photo.slice(0, -4),
        "https://example.com/avatar.png",
    ])("rejects an unsupported avatar", (avatarUrl) => {
        expect(updateUserProfileSchema.safeParse({ avatarUrl }).success).toBe(false);
    });
});
