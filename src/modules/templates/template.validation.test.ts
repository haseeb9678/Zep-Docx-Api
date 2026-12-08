import { describe, expect, it } from "vitest";

import {
    createEnvelopeFromTemplateSchema,
    createTemplateSchema,
    updateTemplateSchema,
} from "./template.validation.js";

describe("template validation", () => {
    it("creates a complete draft template input with defaults", () => {
        expect(createTemplateSchema.parse({
            name: "Internship Agreement",
            subject: "Please sign",
        })).toMatchObject({
            signingMode: "SEQUENTIAL",
        });
    });

    it("requires at least one template metadata update", () => {
        expect(updateTemplateSchema.safeParse({}).success).toBe(false);
        expect(updateTemplateSchema.safeParse({
            status: "ACTIVE",
            expectedConfigurationVersion: 4,
        }).success).toBe(true);
    });

    it("normalizes envelope recipient assignment emails", () => {
        const result = createEnvelopeFromTemplateSchema.parse({
            templateId: "82c3d20e-f51f-4565-8529-6da4c145bc47",
            expectedConfigurationVersion: 3,
            title: "Employee agreement",
            recipientAssignments: [{
                templateRecipientId: "d27f61a5-9091-4596-9d02-f7dd7728a9e3",
                name: "Alex",
                email: " Alex@Example.test ",
            }],
        });
        expect(result.recipientAssignments[0].email).toBe("alex@example.test");
    });
});
