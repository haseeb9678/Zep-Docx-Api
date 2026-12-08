import { z } from "zod";

import { env } from "../../config/env.js";

const fieldTypes = [
    "SIGNATURE",
    "INITIALS",
    "TEXT",
    "FULL_NAME",
    "EMAIL",
    "DATE_SIGNED",
    "TEXTAREA",
    "NUMBER",
    "DATE",
    "CHECKBOX",
    "RADIO",
    "DROPDOWN",
    "ATTACHMENT",
] as const;

const fieldInputShape = {
    recipientId: z.uuid(),
    type: z.enum(fieldTypes),
    label: z.string().trim().max(env.MAX_FIELD_LABEL_LENGTH).nullable().optional(),
    placeholder: z.string().trim().max(env.MAX_FIELD_PLACEHOLDER_LENGTH).nullable().optional(),
    pageNumber: z.number().int().positive(),
    x: z.number().finite().min(0).max(1).refine(hasSixDecimalPlaces),
    y: z.number().finite().min(0).max(1).refine(hasSixDecimalPlaces),
    width: z.number().finite().gt(0).max(1).refine(hasSixDecimalPlaces),
    height: z.number().finite().gt(0).max(1).refine(hasSixDecimalPlaces),
    required: z.boolean().default(true),
    readOnly: z.boolean().default(false),
    valueSource: z.enum(["MANUAL", "PREFILLED", "SYSTEM"]).default("MANUAL"),
    configuration: z.record(z.string(), z.json()).nullable().optional(),
    radioGroupId: z.string().trim().min(1).max(100).nullable().optional(),
};

const baseFieldSchema = z.strictObject(fieldInputShape).superRefine((field, context) => {
    if (
        Math.round(field.x * 1_000_000) + Math.round(field.width * 1_000_000) >
            1_000_000 ||
        Math.round(field.y * 1_000_000) + Math.round(field.height * 1_000_000) >
            1_000_000
    ) {
        context.addIssue({
            code: "custom",
            path: ["width"],
            message: "Field geometry must remain within the normalized page bounds",
        });
    }

    validateConfiguration(field, context);

    if (field.type === "RADIO" && !field.radioGroupId) {
        context.addIssue({
            code: "custom",
            path: ["radioGroupId"],
            message: "Radio fields must belong to a radio group",
        });
    }
    if (field.type !== "RADIO" && field.radioGroupId != null) {
        context.addIssue({
            code: "custom",
            path: ["radioGroupId"],
            message: "Only radio fields may specify a radio group",
        });
    }

    const legacySystemIdentityField =
        ["FULL_NAME", "EMAIL"].includes(field.type) &&
        field.valueSource === "SYSTEM";
    if (
        (field.type === "DATE_SIGNED" && field.valueSource !== "SYSTEM") ||
        (field.valueSource === "SYSTEM" && field.type !== "DATE_SIGNED" && !legacySystemIdentityField)
    ) {
        context.addIssue({
            code: "custom",
            path: ["valueSource"],
            message: "Only DATE_SIGNED fields may use the SYSTEM value source",
        });
    }
    if (field.readOnly !== (field.valueSource !== "MANUAL")) {
        context.addIssue({
            code: "custom",
            path: ["readOnly"],
            message: "Prefilled and system fields must be read-only; manual fields must be editable",
        });
    }
});

export const addFieldSchema = baseFieldSchema.superRefine((field, context) => {
    if (
        ["FULL_NAME", "EMAIL"].includes(field.type) &&
        field.valueSource === "SYSTEM"
    ) {
        context.addIssue({
            code: "custom",
            path: ["valueSource"],
            message: "FULL_NAME and EMAIL fields must allow recipient entry",
        });
    }
});

export const fieldReplacementSchema = baseFieldSchema.safeExtend({
    id: z.uuid(),
});

export const updateFieldSchema = z.strictObject({
    recipientId: z.uuid().optional(),
    type: z.enum(fieldTypes).optional(),
    label: z.string().trim().max(env.MAX_FIELD_LABEL_LENGTH).nullable().optional(),
    placeholder: z.string().trim().max(env.MAX_FIELD_PLACEHOLDER_LENGTH).nullable().optional(),
    pageNumber: z.number().int().positive().optional(),
    x: z.number().finite().min(0).max(1).refine(hasSixDecimalPlaces).optional(),
    y: z.number().finite().min(0).max(1).refine(hasSixDecimalPlaces).optional(),
    width: z.number().finite().gt(0).max(1).refine(hasSixDecimalPlaces).optional(),
    height: z.number().finite().gt(0).max(1).refine(hasSixDecimalPlaces).optional(),
    required: z.boolean().optional(),
    readOnly: z.boolean().optional(),
    valueSource: z.enum(["MANUAL", "PREFILLED", "SYSTEM"]).optional(),
    configuration: z.record(z.string(), z.json()).nullable().optional(),
    radioGroupId: z.string().trim().min(1).max(100).nullable().optional(),
}).superRefine((patch, context) => {
    if (Object.keys(patch).length === 0) {
        context.addIssue({
            code: "custom",
            message: "At least one field property must be supplied",
        });
    }
});

export const fieldIdSchema = z.uuid();
export const envelopeIdSchema = z.uuid();
export const documentIdSchema = z.uuid();

export const saveFieldsSchema = z.strictObject({
    expectedStructuralVersion: z.number().int().positive(),
    operations: z.array(z.discriminatedUnion("operation", [
        z.strictObject({
            operation: z.literal("CREATE"),
            clientId: z.uuid().optional(),
            field: addFieldSchema,
        }),
        z.strictObject({
            operation: z.literal("UPDATE"),
            field: fieldReplacementSchema,
        }),
        z.strictObject({
            operation: z.literal("DELETE"),
            id: z.uuid(),
        }),
    ])).min(1).max(env.MAX_FIELD_BATCH_OPERATIONS),
}).superRefine(({ operations }, context) => {
    const seen = new Set<string>();
    const seenClientIds = new Set<string>();
    for (const operation of operations) {
        if (operation.operation === "CREATE") {
            if (operation.clientId) {
                if (seenClientIds.has(operation.clientId)) {
                    context.addIssue({
                        code: "custom",
                        path: ["operations"],
                        message: "Client field identifiers must be unique within a batch",
                    });
                }
                seenClientIds.add(operation.clientId);
            }
        } else {
            const id = operation.operation === "UPDATE"
                ? operation.field.id
                : operation.id;
            if (seen.has(id)) {
                context.addIssue({
                    code: "custom",
                    path: ["operations"],
                    message: "A field may be modified only once per batch",
                });
            }
            seen.add(id);
        }
    }
});

function validateConfiguration(
    field: z.infer<typeof baseFieldSchema>,
    context: z.RefinementCtx
): void {
    const config = field.configuration ?? {};
    let bytes: number;
    try {
        bytes = Buffer.byteLength(JSON.stringify(config), "utf8");
    } catch {
        bytes = Number.POSITIVE_INFINITY;
    }
    if (bytes > env.MAX_FIELD_CONFIGURATION_BYTES) {
        context.addIssue({
            code: "custom",
            path: ["configuration"],
            message: "Field configuration exceeds the maximum allowed size",
        });
        return;
    }

    const allowedKeysByType: Record<string, readonly string[]> = {
        TEXT: ["minLength", "maxLength", "pattern", "prefilledValue"],
        TEXTAREA: ["minLength", "maxLength", "pattern", "prefilledValue"],
        FULL_NAME: [],
        EMAIL: [],
        DATE_SIGNED: [],
        NUMBER: ["minimum", "maximum", "step", "prefilledValue"],
        DATE: ["minimum", "maximum", "prefilledValue"],
        RADIO: ["optionValue", "prefilledValue"],
        DROPDOWN: ["options", "prefilledValue"],
        ATTACHMENT: ["allowedMimeTypes", "maxSizeBytes"],
        SIGNATURE: [],
        INITIALS: [],
        CHECKBOX: ["prefilledValue"],
    };
    const allowed = allowedKeysByType[field.type] ?? [];
    for (const key of Object.keys(config)) {
        if (!allowed.includes(key)) {
            context.addIssue({
                code: "custom",
                path: ["configuration", key],
                message: `Configuration key is not supported for ${field.type}`,
            });
        }
    }

    const options = config.options;
    if (field.type === "DROPDOWN") {
        if (!Array.isArray(options) || options.length < 2 || options.length > env.MAX_FIELD_OPTIONS) {
            context.addIssue({
                code: "custom",
                path: ["configuration", "options"],
                message: `Choice fields require between 2 and ${env.MAX_FIELD_OPTIONS} options`,
            });
        } else {
            const values = new Set<string>();
            for (const [index, option] of options.entries()) {
                if (
                    typeof option !== "object" ||
                    option === null ||
                    !("value" in option) ||
                    !("label" in option) ||
                    typeof option.value !== "string" ||
                    typeof option.label !== "string" ||
                    Object.keys(option).some((key) => key !== "value" && key !== "label") ||
                    option.value.trim().length === 0 ||
                    option.value !== option.value.trim() ||
                    option.value.length > 100 ||
                    option.label.trim().length === 0 ||
                    option.label.length > env.MAX_FIELD_LABEL_LENGTH
                ) {
                    context.addIssue({
                        code: "custom",
                        path: ["configuration", "options", index],
                        message: "Each option requires a bounded non-empty value and label",
                    });
                    continue;
                }
                if (values.has(option.value.trim())) {
                    context.addIssue({
                        code: "custom",
                        path: ["configuration", "options", index, "value"],
                        message: "Option values must be unique",
                    });
                }
                values.add(option.value.trim());
            }
        }
    } else if (options !== undefined) {
        context.addIssue({
            code: "custom",
            path: ["configuration", "options"],
            message: "Only radio and dropdown fields may define options",
        });
    }
    if (
        field.type === "RADIO" &&
        (typeof config.optionValue !== "string" ||
            config.optionValue.trim().length === 0 ||
            config.optionValue !== config.optionValue.trim() ||
            config.optionValue.length > 100)
    ) {
        context.addIssue({
            code: "custom",
            path: ["configuration", "optionValue"],
            message: "Radio fields require a bounded non-empty optionValue",
        });
    }

    validateBounds(config, field.type, context);
    validatePrefilledValue(field, config, context);
}

function validateBounds(
    config: Record<string, unknown>,
    type: string,
    context: z.RefinementCtx
): void {
    const numericKeys = type === "NUMBER"
        ? ["minimum", "maximum", "step"]
        : ["minLength", "maxLength"];
    for (const key of numericKeys) {
        if (
            config[key] !== undefined &&
            (typeof config[key] !== "number" ||
                !Number.isFinite(config[key]) ||
                Math.abs(config[key]) > Number.MAX_SAFE_INTEGER ||
                (["minLength", "maxLength"].includes(key) &&
                    !Number.isInteger(config[key])) ||
                (key === "step" && config[key] <= 0) ||
                (key !== "step" && config[key] < 0))
        ) {
            context.addIssue({
                code: "custom",
                path: ["configuration", key],
                message: `${key} must be a valid non-negative number`,
            });
        }
        if (
            ["minLength", "maxLength"].includes(key) &&
            typeof config[key] === "number" &&
            config[key] > 100_000
        ) {
            context.addIssue({
                code: "custom",
                path: ["configuration", key],
                message: `${key} must not exceed 100000`,
            });
        }
    }
    if (
        typeof config.minimum === "number" &&
        typeof config.maximum === "number" &&
        config.minimum > config.maximum
    ) {
        context.addIssue({
            code: "custom",
            path: ["configuration", "maximum"],
            message: "Maximum must be greater than or equal to minimum",
        });
    }
    if (
        typeof config.minLength === "number" &&
        typeof config.maxLength === "number" &&
        config.minLength > config.maxLength
    ) {
        context.addIssue({
            code: "custom",
            path: ["configuration", "maxLength"],
            message: "maxLength must be greater than or equal to minLength",
        });
    }
    if (type === "DATE") {
        for (const key of ["minimum", "maximum"]) {
            if (config[key] !== undefined && !z.iso.date().safeParse(config[key]).success) {
                context.addIssue({
                    code: "custom",
                    path: ["configuration", key],
                    message: `${key} must be an ISO calendar date`,
                });
            }
        }
        if (
            typeof config.minimum === "string" &&
            typeof config.maximum === "string" &&
            config.minimum > config.maximum
        ) {
            context.addIssue({
                code: "custom",
                path: ["configuration", "maximum"],
                message: "Maximum date must not precede minimum date",
            });
        }
    }
    if (config.pattern !== undefined) {
        if (
            typeof config.pattern !== "string" ||
            config.pattern.length > 128 ||
            /\\[1-9]|\(\?[=!<]/.test(config.pattern)
        ) {
            context.addIssue({
                code: "custom",
                path: ["configuration", "pattern"],
                message: "Pattern must be a bounded expression without backreferences or lookarounds",
            });
        } else {
            try {
                new RegExp(config.pattern);
            } catch {
                context.addIssue({
                    code: "custom",
                    path: ["configuration", "pattern"],
                    message: "Pattern must be a valid regular expression",
                });
            }
        }
    }
    if (type === "ATTACHMENT") {
        if (
            config.maxSizeBytes !== undefined &&
            (typeof config.maxSizeBytes !== "number" ||
                !Number.isSafeInteger(config.maxSizeBytes) ||
                config.maxSizeBytes < 1)
        ) {
            context.addIssue({
                code: "custom",
                path: ["configuration", "maxSizeBytes"],
                message: "maxSizeBytes must be a positive safe integer",
            });
        }
        if (
            config.allowedMimeTypes !== undefined &&
            (!Array.isArray(config.allowedMimeTypes) ||
                config.allowedMimeTypes.length === 0 ||
                config.allowedMimeTypes.length > 20 ||
                config.allowedMimeTypes.some((value) =>
                    typeof value !== "string" ||
                    value.length > 127 ||
                    !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(value)
                ))
        ) {
            context.addIssue({
                code: "custom",
                path: ["configuration", "allowedMimeTypes"],
                message: "allowedMimeTypes must be a bounded list of MIME types",
            });
        } else if (Array.isArray(config.allowedMimeTypes)) {
            const types = config.allowedMimeTypes.map((value) =>
                typeof value === "string" ? value.toLowerCase() : ""
            );
            if (new Set(types).size !== types.length) {
                context.addIssue({
                    code: "custom",
                    path: ["configuration", "allowedMimeTypes"],
                    message: "allowedMimeTypes must not contain duplicates",
                });
            }
        }
    }
}

function hasSixDecimalPlaces(value: number): boolean {
    // Scaling a valid coordinate can land slightly off an integer in floating point.
    return value === Math.round(value * 1_000_000) / 1_000_000;
}

function validatePrefilledValue(
    field: z.infer<typeof baseFieldSchema>,
    config: Record<string, unknown>,
    context: z.RefinementCtx
): void {
    const hasValue = Object.hasOwn(config, "prefilledValue");
    if (field.valueSource === "PREFILLED" && !hasValue) {
        context.addIssue({
            code: "custom",
            path: ["configuration", "prefilledValue"],
            message: "Prefilled fields require a prefilledValue",
        });
    }
    if (field.valueSource !== "PREFILLED" && hasValue) {
        context.addIssue({
            code: "custom",
            path: ["configuration", "prefilledValue"],
            message: "prefilledValue is valid only for PREFILLED fields",
        });
    }
    if (!hasValue) return;

    const value = config.prefilledValue;
    const valid = field.type === "TEXT" || field.type === "TEXTAREA" ||
        field.type === "FULL_NAME" || field.type === "EMAIL"
        ? typeof value === "string"
        : field.type === "NUMBER"
            ? typeof value === "number" && Number.isFinite(value)
            : field.type === "CHECKBOX"
                ? typeof value === "boolean"
                : field.type === "DATE" || field.type === "DATE_SIGNED"
                    ? typeof value === "string" && z.iso.date().safeParse(value).success
                    : field.type === "DROPDOWN"
                        ? typeof value === "string" &&
                            Array.isArray(config.options) &&
                            config.options.some((option) =>
                                typeof option === "object" &&
                                option !== null &&
                                "value" in option &&
                                option.value === value
                            )
                        : field.type === "RADIO"
                            ? typeof value === "string"
                        : false;
    if (!valid) {
        context.addIssue({
            code: "custom",
            path: ["configuration", "prefilledValue"],
            message: "Prefilled value does not match the field type and options",
        });
        return;
    }

    if (
        (field.type === "TEXT" || field.type === "TEXTAREA") &&
        typeof value === "string" &&
        ((typeof config.minLength === "number" && value.length < config.minLength) ||
            (typeof config.maxLength === "number" && value.length > config.maxLength))
    ) {
        context.addIssue({
            code: "custom",
            path: ["configuration", "prefilledValue"],
            message: "Prefilled text value is outside its configured length bounds",
        });
    }
    if (
        field.type === "NUMBER" &&
        typeof value === "number" &&
        ((typeof config.minimum === "number" && value < config.minimum) ||
            (typeof config.maximum === "number" && value > config.maximum))
    ) {
        context.addIssue({
            code: "custom",
            path: ["configuration", "prefilledValue"],
            message: "Prefilled number is outside its configured bounds",
        });
    }
    if (
        field.type === "DATE" &&
        typeof value === "string" &&
        ((typeof config.minimum === "string" && value < config.minimum) ||
            (typeof config.maximum === "string" && value > config.maximum))
    ) {
        context.addIssue({
            code: "custom",
            path: ["configuration", "prefilledValue"],
            message: "Prefilled date is outside its configured bounds",
        });
    }
}

