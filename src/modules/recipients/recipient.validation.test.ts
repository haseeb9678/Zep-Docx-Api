import { describe, expect, it } from "vitest";

import {
    addRecipientSchema,
    updateRecipientSchema,
    updateSigningOrderSchema,
} from "./recipient.validation.js";

const recipientId = "82c3d20e-f51f-4565-8529-6da4c145bc47";

describe("recipient validation", () => {
    it("normalizes added email addresses and applies the CC role", () => {
        expect(addRecipientSchema.parse({
            name: "Alex Example",
            email: "  Alex@Example.test ",
            role: "CC",
        })).toMatchObject({
            email: "alex@example.test",
            role: "CC",
        });
    });

    it("requires a current configuration version when recipient identity changes", () => {
        expect(updateRecipientSchema.safeParse({ name: "New name" }).success)
            .toBe(false);
        expect(updateRecipientSchema.safeParse({
            name: "New name",
            expectedConfigurationVersion: 4,
        }).success).toBe(true);
        expect(updateRecipientSchema.safeParse({ phone: "+1-555-0100" }).success)
            .toBe(true);
    });

    it("requires a unique complete order for sequential signing", () => {
        expect(updateSigningOrderSchema.safeParse({
            signingMode: "SEQUENTIAL",
            expectedConfigurationVersion: 1,
        }).success).toBe(false);
        expect(updateSigningOrderSchema.safeParse({
            signingMode: "SEQUENTIAL",
            expectedConfigurationVersion: 1,
            recipientIds: [recipientId, recipientId],
        }).success).toBe(false);
    });
});
