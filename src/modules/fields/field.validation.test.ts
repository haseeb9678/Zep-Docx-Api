import { describe, expect, it } from "vitest";

import {
    addFieldSchema,
    fieldReplacementSchema,
    saveFieldsSchema,
    updateFieldSchema,
} from "./field.validation.js";

const recipientId = "82c3d20e-f51f-4565-8529-6da4c145bc47";
const fieldId = "d27f61a5-9091-4596-9d02-f7dd7728a9e3";

const field = (overrides: Record<string, unknown> = {}) => ({
    recipientId,
    type: "TEXT",
    pageNumber: 1,
    x: 0.1,
    y: 0.2,
    width: 0.3,
    height: 0.1,
    required: true,
    readOnly: false,
    valueSource: "MANUAL",
    ...overrides,
});

describe("document field validation", () => {
    it("accepts normalized geometry and rejects bounds that exceed the page", () => {
        expect(addFieldSchema.safeParse(field()).success).toBe(true);
        expect(addFieldSchema.safeParse(field({ x: 0.8, width: 0.3 })).success)
            .toBe(false);
        expect(addFieldSchema.safeParse(field({ x: 0.1234567 })).success)
            .toBe(false);
    });

    it("accepts six-decimal geometry in create and update batches despite floating-point rounding", () => {
        const geometry = { x: 0.250001, y: 0.125008, width: 0.500002, height: 0.125009 };
        const input = JSON.parse(JSON.stringify({
            expectedStructuralVersion: 4,
            operations: [
                { operation: "CREATE", field: field(geometry) },
                { operation: "UPDATE", field: { ...field(geometry), id: fieldId } },
            ],
        }));

        expect(saveFieldsSchema.parse(input)).toEqual(input);
        expect(updateFieldSchema.parse(geometry)).toEqual(geometry);
    });

    it("reports invalid replacement geometry only once", () => {
        const result = fieldReplacementSchema.safeParse({
            ...field({ height: null }),
            id: fieldId,
        });

        expect(result.success).toBe(false);
        if (!result.success) {
            expect(result.error.issues.filter(({ path }) => path.join(".") === "height"))
                .toHaveLength(1);
        }
    });

    it("keeps full-name and email fields manually editable while date-signed remains system generated", () => {
        expect(addFieldSchema.safeParse(field({
            type: "EMAIL",
            readOnly: false,
            valueSource: "MANUAL",
        })).success).toBe(true);
        expect(addFieldSchema.safeParse(field({
            type: "FULL_NAME",
            readOnly: false,
            valueSource: "MANUAL",
        })).success).toBe(true);
        expect(addFieldSchema.safeParse(field({
            type: "EMAIL",
            readOnly: true,
            valueSource: "SYSTEM",
        })).success).toBe(false);
        expect(addFieldSchema.safeParse(field({
            type: "DATE_SIGNED",
            readOnly: true,
            valueSource: "SYSTEM",
        })).success).toBe(true);
        expect(addFieldSchema.safeParse(field({
            type: "DATE_SIGNED",
            readOnly: false,
            valueSource: "MANUAL",
        })).success).toBe(false);
        expect(fieldReplacementSchema.safeParse({
            ...field({ type: "EMAIL", readOnly: true, valueSource: "SYSTEM" }),
            id: fieldId,
        }).success).toBe(true);
    });

    it("enforces prefilled value-source combinations", () => {
        expect(addFieldSchema.safeParse(field({
            valueSource: "PREFILLED",
            readOnly: true,
            configuration: { prefilledValue: "Ready" },
        })).success).toBe(true);
        expect(addFieldSchema.safeParse(field({
            valueSource: "PREFILLED",
            readOnly: true,
            configuration: {},
        })).success).toBe(false);
    });

    it("requires unique bounded dropdown options and a defined radio group option", () => {
        const duplicateOptions = [
            { value: "yes", label: "Yes" },
            { value: "yes", label: "Absolutely" },
        ];
        expect(addFieldSchema.safeParse(field({
            type: "DROPDOWN",
            configuration: { options: duplicateOptions },
        })).success).toBe(false);
        expect(addFieldSchema.safeParse(field({
            type: "RADIO",
            radioGroupId: "consent",
            configuration: { optionValue: "yes" },
        })).success).toBe(true);
        expect(addFieldSchema.safeParse(field({
            type: "RADIO",
            configuration: { optionValue: "yes" },
        })).success).toBe(false);
    });

    it("rejects duplicate field operations in atomic batches", () => {
        const oneField = {
            ...field(),
            id: fieldId,
        };
        expect(saveFieldsSchema.safeParse({
            expectedStructuralVersion: 4,
            operations: [
                { operation: "UPDATE", field: oneField },
                { operation: "DELETE", id: fieldId },
            ],
        }).success).toBe(false);
    });

    it("accepts non-empty partial updates and rejects empty updates", () => {
        expect(updateFieldSchema.safeParse({ label: "Updated label" }).success)
            .toBe(true);
        expect(updateFieldSchema.safeParse({}).success).toBe(false);
    });
});
