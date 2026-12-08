import { z } from "zod";

export const envelopeIdSchema = z.uuid();

export const addDocumentSchema = z.strictObject({
    assetId: z.uuid(),
    name: z.string().trim().min(1).max(255),
});

export const updateDocumentSchema = z.strictObject({
    name: z.string().trim().min(1).max(255).optional(),
}).refine((value) => Object.keys(value).length > 0, {
    message: "At least one editable field is required",
});

export const replaceDocumentSchema = z.strictObject({
    assetId: z.uuid(),
    expectedConfigurationVersion: z.number().int().positive(),
    clearExistingFields: z.boolean().default(false),
});

export const removeDocumentSchema = z.strictObject({
    clearExistingFields: z.boolean().default(false),
});
