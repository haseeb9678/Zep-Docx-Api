import { z } from "zod";

export const templateIdSchema = z.uuid();

export const createTemplateSchema = z.strictObject({
    name: z.string().trim().min(1).max(255),
    description: z.string().trim().max(10_000).nullable().optional(),
    subject: z.string().trim().min(1).max(255),
    message: z.string().trim().max(10_000).nullable().optional(),
    signingMode: z.enum(["SEQUENTIAL", "PARALLEL"]).default("SEQUENTIAL"),
});

export const updateTemplateSchema = z.strictObject({
    name: z.string().trim().min(1).max(255).optional(),
    description: z.string().trim().max(10_000).nullable().optional(),
    subject: z.string().trim().min(1).max(255).optional(),
    message: z.string().trim().max(10_000).nullable().optional(),
    signingMode: z.enum(["SEQUENTIAL", "PARALLEL"]).optional(),
    status: z.enum(["DRAFT", "ACTIVE", "ARCHIVED"]).optional(),
    expectedConfigurationVersion: z.number().int().positive().optional(),
}).superRefine((input, context) => {
    if (Object.keys(input).every((key) => key === "expectedConfigurationVersion")) {
        context.addIssue({ code: "custom", message: "At least one template field is required" });
    }
});

export const duplicateTemplateSchema = z.strictObject({
    name: z.string().trim().min(1).max(255).optional(),
});

export const createEnvelopeFromTemplateSchema = z.strictObject({
    templateId: z.uuid(),
    expectedConfigurationVersion: z.number().int().positive(),
    title: z.string().trim().min(1).max(255),
    subject: z.string().trim().min(1).max(255).optional(),
    message: z.string().trim().max(10_000).nullable().optional(),
    recipientAssignments: z.array(z.strictObject({
        templateRecipientId: z.uuid(),
        name: z.string().trim().min(1).max(200),
        email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
    })).max(100).optional().default([]),
});

export const saveEnvelopeAsTemplateSchema = z.strictObject({
    envelopeId: z.uuid(),
    name: z.string().trim().min(1).max(255),
    description: z.string().trim().max(10_000).nullable().optional(),
});

export const listTemplatesSchema = z.strictObject({
    first: z.coerce.number().int().min(1).max(100).default(20),
    after: z.string().max(2048).optional(),
    status: z.enum(["DRAFT", "ACTIVE", "ARCHIVED"]).optional(),
    search: z.string().trim().max(100).optional(),
});
