import { z } from "zod";
export { idempotencyKeySchema } from "../../common/idempotency/idempotency.validation.js";

const envelopeStatusSchema = z.enum([
    "DRAFT",
    "SENT",
    "IN_PROGRESS",
    "FINALIZING",
    "COMPLETED",
    "DECLINED",
    "VOIDED",
    "EXPIRED",
]);
const signingModeSchema = z.enum(["SEQUENTIAL", "PARALLEL"]);
const expiresAtSchema = z.union([
    z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
    z.null(),
]);

export const envelopeIdSchema = z.uuid();

export const createEnvelopeSchema = z.strictObject({
    title: z.string().trim().min(1).max(255),
    subject: z.string().trim().min(1).max(255),
    message: z.string().trim().max(10_000).nullable().optional(),
    signingMode: signingModeSchema.default("SEQUENTIAL"),
});

export const updateEnvelopeSchema = z.strictObject({
    shareSubmittedFields: z.boolean().optional(),
    title: z.string().trim().min(1).max(255).optional(),
    subject: z.string().trim().min(1).max(255).optional(),
    message: z.string().trim().max(10_000).nullable().optional(),
    signingMode: signingModeSchema.optional(),
    expiresAt: expiresAtSchema.optional(),
    expectedConfigurationVersion: z.number().int().positive().optional(),
}).superRefine((input, context) => {
    const changedKeys = Object.keys(input).filter(
        (key) => key !== "expectedConfigurationVersion"
    );
    if (input.shareSubmittedFields !== undefined && changedKeys.length !== 1) {
        context.addIssue({ code: "custom", message: "Change recipient visibility separately from envelope details" });
    }
    if (changedKeys.length === 0) {
        context.addIssue({
            code: "custom",
            message: "At least one editable field is required",
        });
    }
    if (
        (input.signingMode !== undefined || input.expiresAt !== undefined) &&
        input.expectedConfigurationVersion === undefined
    ) {
        context.addIssue({
            code: "custom",
            path: ["expectedConfigurationVersion"],
            message: "Expected configuration version is required for structural changes",
        });
    }
});

export const listEnvelopesSchema = z.strictObject({
    first: z.coerce.number().int().min(1).max(100).default(20),
    after: z.string().max(2048).optional(),
    page: z.number().int().min(1).max(2_147_483_647).optional(),
    status: envelopeStatusSchema.optional(),
    statuses: z.array(envelopeStatusSchema).min(1).max(8).optional(),
    search: z.string().trim().max(100).optional(),
    sort: z.enum(["NEWEST", "OLDEST"]).optional(),
    createdFrom: z.iso.datetime().optional(),
    createdBefore: z.iso.datetime().optional(),
    includeTotal: z.boolean().optional(),
}).refine(({ status, statuses }) => !status || !statuses, "Provide status or statuses")
    .refine(({ after, page }) => after === undefined || page === undefined, "Provide after or page");

export type CreateEnvelopeInput = z.infer<typeof createEnvelopeSchema>;
export type UpdateEnvelopeInput = z.infer<typeof updateEnvelopeSchema>;
export type ListEnvelopesInput = z.infer<typeof listEnvelopesSchema>;
export type EnvelopeListFilters = Pick<ListEnvelopesInput, "status" | "statuses" | "search" | "sort" | "createdFrom" | "createdBefore">;
