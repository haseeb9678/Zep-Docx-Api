import { z } from "zod";

export const fileIdSchema = z.uuid();

export const requestFileUploadSchema = z.strictObject({
    filename: z.string()
        .trim()
        .min(1)
        .max(255)
        .refine((value) => !/[\/\\\u0000-\u001f\u007f]/.test(value), {
            message: "Filename cannot contain a path or control characters",
        }),
    mimeType: z.literal("application/pdf"),
    sizeBytes: z.number().int().positive().max(50 * 1024 * 1024),
    purpose: z.literal("SOURCE_PDF"),
});

export const confirmFileUploadSchema = z.strictObject({
    assetId: fileIdSchema,
});

export const requestFileDownloadSchema = z.strictObject({
    assetId: fileIdSchema,
});

export const cancelFileUploadSchema = z.strictObject({
    assetId: fileIdSchema,
});

export type RequestFileUploadInput = z.infer<
    typeof requestFileUploadSchema
>;
