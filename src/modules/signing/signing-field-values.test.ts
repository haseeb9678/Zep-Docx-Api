import { describe, expect, it } from "vitest";
import { validateRecipientValues, validOrdinaryValue } from "./signing-field-values.js";

const field = (id: string, type: string, extra: Record<string, unknown> = {}) => ({ id, type, required: true, pageNumber: 1, ...extra });
const saved = (fieldId: string, value: unknown, signatureArtifactId: string | null = null) => ({ fieldId, value, signatureArtifactId });

describe("recipient signing validation", () => {
    it("rejects invalid saved values while preserving numeric zero", () => {
        const result = validateRecipientValues([
            field("name", "TEXT"), field("signature", "SIGNATURE"), field("check", "CHECKBOX"),
            field("email", "EMAIL"), field("date", "DATE"), field("number", "NUMBER", { configuration: { minimum: 0, step: 0.5 } }),
        ], [
            saved("name", null), saved("signature", null), saved("check", false),
            saved("email", "invalid"), saved("date", "2026-02-30"), saved("number", 0),
        ]);
        expect(result.valid).toBe(false);
        expect(result.completedRequiredFieldCount).toBe(1);
        expect(result.errors.map(({ fieldId }) => fieldId)).toEqual(["name", "signature", "check", "email", "date"]);
    });

    it("counts a radio group once and excludes system, prefilled, and optional fields", () => {
        const fields = [
            field("one", "RADIO", { radioGroupId: "group", configuration: { optionValue: "one" } }),
            field("two", "RADIO", { radioGroupId: "group", configuration: { optionValue: "two" } }),
            field("prefill", "TEXT", { valueSource: "PREFILLED", readOnly: true }),
            field("sign-date", "DATE_SIGNED", { valueSource: "SYSTEM" }),
            field("optional", "INITIALS", { required: false }),
        ];
        expect(validateRecipientValues(fields, [saved("two", "two")])).toMatchObject({ valid: true, requiredFieldCount: 1, completedRequiredFieldCount: 1 });
        expect(validateRecipientValues(fields, [saved("one", "one"), saved("two", "two")]).valid).toBe(false);
        expect(validateRecipientValues(fields.slice(2), [])).toMatchObject({ valid: true, requiredFieldCount: 0 });
    });

    it("enforces issued number and dropdown constraints", () => {
        const number = field("count", "NUMBER", { configuration: { minimum: 1, maximum: 3, step: 0.25 } });
        expect(validOrdinaryValue(number, 1.1)).toBe(false);
        expect(validOrdinaryValue(number, 1.25)).toBe(true);
        expect(validOrdinaryValue(field("plan", "DROPDOWN", { configuration: { options: [{ label: "Basic", value: "basic" }] } }), "other")).toBe(false);
    });
});
