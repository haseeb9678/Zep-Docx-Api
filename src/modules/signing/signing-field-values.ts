import { z } from "zod";

export type IssuedField = Record<string, unknown>;

interface SavedValue {
    fieldId: string;
    value: unknown;
    signatureArtifactId: string | null;
}

const email = z.email();
const date = z.iso.date();

export const fieldConfig = (field: IssuedField): Record<string, unknown> => {
    const config = field.configuration;
    return config && typeof config === "object" && !Array.isArray(config)
        ? config as Record<string, unknown> : {};
};

export const requiresRecipientValue = (field: IssuedField): boolean =>
    !field.readOnly && (field.valueSource === undefined || field.valueSource === "MANUAL") &&
    field.type !== "DATE_SIGNED";

export const isSignatureField = (field: IssuedField): boolean =>
    field.type === "SIGNATURE" || field.type === "INITIALS";

export function validOrdinaryValue(field: IssuedField, value: unknown): boolean {
    const config = fieldConfig(field);
    const { minimum, maximum, step, minLength, maxLength, pattern } = config;
    switch (field.type) {
        case "TEXT":
        case "TEXTAREA":
        case "FULL_NAME": {
            if (typeof value !== "string" || !value.trim() || value.length > 10_000) return false;
            if (typeof minLength === "number" && value.length < minLength) return false;
            if (typeof maxLength === "number" && value.length > maxLength) return false;
            if (typeof pattern !== "string") return true;
            try { return new RegExp(pattern).test(value); } catch { return false; }
        }
        case "EMAIL": return email.safeParse(value).success;
        case "DATE":
            return typeof value === "string" && date.safeParse(value).success &&
                (typeof minimum !== "string" || value >= minimum) && (typeof maximum !== "string" || value <= maximum);
        case "NUMBER": {
            if (typeof value !== "number" || !Number.isFinite(value) ||
                (typeof minimum === "number" && value < minimum) ||
                (typeof maximum === "number" && value > maximum)) return false;
            if (typeof step !== "number" || step <= 0) return true;
            const ticks = (value - (typeof minimum === "number" ? minimum : 0)) / step;
            return Math.abs(ticks - Math.round(ticks)) < 1e-8;
        }
        case "CHECKBOX": return typeof value === "boolean";
        case "RADIO": return typeof value === "string" && value === config.optionValue;
        case "DROPDOWN":
            return typeof value === "string" && Array.isArray(config.options) &&
                config.options.some((option) => option && typeof option === "object" && option.value === value);
        default: return false;
    }
}

export function validateRecipientValues(fields: IssuedField[], values: SavedValue[]) {
    const saved = new Map(values.map((value) => [value.fieldId, value]));
    const groups = new Map<string, IssuedField[]>();
    const errors: Array<{ code: string; fieldId: string; pageNumber: number; message: string }> = [];
    const issue = (field: IssuedField, code: string, message: string) =>
        errors.push({ code, fieldId: String(field.id), pageNumber: Number(field.pageNumber), message });
    let requiredFieldCount = 0;
    let completedRequiredFieldCount = 0;

    for (const field of fields.filter(requiresRecipientValue)) {
        if (field.type === "RADIO" && typeof field.radioGroupId === "string") {
            const group = groups.get(field.radioGroupId) ?? [];
            group.push(field);
            groups.set(field.radioGroupId, group);
            continue;
        }
        const value = saved.get(String(field.id));
        const present = value != null && (value.value != null || value.signatureArtifactId != null);
        const valid = isSignatureField(field)
            ? Boolean(value?.signatureArtifactId)
            : validOrdinaryValue(field, value?.value) && (field.type !== "CHECKBOX" || value?.value === true);
        if (field.required) {
            requiredFieldCount++;
            if (valid) completedRequiredFieldCount++;
            else issue(field, "REQUIRED_FIELD_MISSING", "Complete this required field with a valid value.");
        } else if (present && !valid && !(field.type === "CHECKBOX" && value?.value === false)) {
            issue(field, "FIELD_VALUE_INVALID", "Enter a valid value or clear this optional field.");
        }
    }
    for (const group of groups.values()) {
        const required = group.some((field) => field.required);
        const selected = group.filter((field) => saved.get(String(field.id))?.value != null);
        const valid = selected.length === 1 && validOrdinaryValue(selected[0]!, saved.get(String(selected[0]!.id))?.value);
        if (required) {
            requiredFieldCount++;
            if (valid) completedRequiredFieldCount++;
        }
        if (!valid && (required || selected.length)) {
            issue(group[0]!, "RADIO_SELECTION_INVALID", "Select one valid option for this group.");
        }
    }
    return { valid: errors.length === 0, requiredFieldCount, completedRequiredFieldCount, errors };
}
