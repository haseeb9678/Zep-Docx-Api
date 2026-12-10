import { z } from "zod";
import { recipientColorSchema } from "./recipient-color.js";

const recipientRoleSchema = z.enum(["SIGNER", "APPROVER", "CC"]);
const optionalContactField = (max: number) =>
    z.string().trim().max(max).nullable().optional();

export const envelopeIdSchema = z.uuid();
export const recipientIdSchema = z.uuid();

export const addRecipientSchema = z.strictObject({
    name: z.string().trim().min(1).max(200),
    email: z.string().trim().pipe(z.email().max(254))
        .transform((value) => value.toLowerCase()),
    role: recipientRoleSchema,
    colorIndex: recipientColorSchema.optional(),
    phone: optionalContactField(32),
    company: optionalContactField(255),
    jobTitle: optionalContactField(255),
});

export const updateRecipientSchema = z.strictObject({
    name: z.string().trim().min(1).max(200).optional(),
    email: z.string().trim().pipe(z.email().max(254))
        .transform((value) => value.toLowerCase())
        .optional(),
    colorIndex: recipientColorSchema.optional(),
    phone: optionalContactField(32),
    company: optionalContactField(255),
    jobTitle: optionalContactField(255),
    role: recipientRoleSchema.optional(),
    expectedConfigurationVersion: z.number().int().positive().optional(),
    clearAssignedFields: z.boolean().default(false),
}).superRefine((input, context) => {
    const changedKeys = Object.keys(input).filter(
        (key) => key !== "expectedConfigurationVersion" && key !== "clearAssignedFields"
    );
    if (changedKeys.length === 0) {
        context.addIssue({
            code: "custom",
            message: "At least one editable field is required",
        });
    }
    if (
        (input.name !== undefined ||
            input.email !== undefined ||
            input.role !== undefined) &&
        input.expectedConfigurationVersion === undefined
    ) {
        context.addIssue({
            code: "custom",
            path: ["expectedConfigurationVersion"],
            message: "Expected configuration version is required for name, email, or role changes",
        });
    }
});

export const removeRecipientSchema = z.strictObject({
    clearAssignedFields: z.boolean().default(false),
});

export const updateSigningOrderSchema = z.strictObject({
    signingMode: z.enum(["SEQUENTIAL", "PARALLEL"]),
    recipientIds: z.array(z.uuid()).max(100).optional(),
    expectedConfigurationVersion: z.number().int().positive(),
}).superRefine((input, context) => {
    if (
        input.recipientIds &&
        new Set(input.recipientIds).size !== input.recipientIds.length
    ) {
        context.addIssue({
            code: "custom",
            path: ["recipientIds"],
            message: "Recipient IDs must be unique",
        });
    }
    if (input.signingMode === "SEQUENTIAL" && !input.recipientIds) {
        context.addIssue({
            code: "custom",
            path: ["recipientIds"],
            message: "Sequential mode requires the complete required-recipient order",
        });
    }
});
