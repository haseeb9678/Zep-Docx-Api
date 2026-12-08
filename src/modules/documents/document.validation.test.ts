import { describe, expect, it } from "vitest";

import {
    addDocumentSchema,
    removeDocumentSchema,
    replaceDocumentSchema,
} from "./document.validation.js";

const assetId = "82c3d20e-f51f-4565-8529-6da4c145bc47";

describe("document validation", () => {
    it("requires a UUID asset and a bounded non-empty display name", () => {
        expect(addDocumentSchema.safeParse({
            assetId,
            name: "  Agreement  ",
        })).toMatchObject({
            success: true,
            data: { name: "Agreement" },
        });
        expect(addDocumentSchema.safeParse({
            assetId: "not-a-uuid",
            name: "Agreement",
        }).success).toBe(false);
    });

    it("requires a version for replacement and defaults field clearing to false", () => {
        expect(replaceDocumentSchema.safeParse({ assetId }).success).toBe(false);
        expect(replaceDocumentSchema.parse({
            assetId,
            expectedConfigurationVersion: 2,
        })).toMatchObject({
            expectedConfigurationVersion: 2,
            clearExistingFields: false,
        });
        expect(removeDocumentSchema.parse({})).toEqual({
            clearExistingFields: false,
        });
    });
});
