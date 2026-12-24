import { z } from "zod";
import { PDF_SOURCE_MAX_BYTES } from "../../config/pdf-limits.js";

export const fileIdSchema = z.uuid();

export const profilePhotoMaxSize = 256 * 1024;

const filename = z.string()
        .trim()
        .min(1)
        .max(255)
        .refine((value) => !/[\/\\\u0000-\u001f\u007f]/.test(value), {
            message: "Filename cannot contain a path or control characters",
        });

export const requestFileUploadSchema = z.discriminatedUnion("purpose", [
    z.strictObject({
        filename,
        mimeType: z.literal("application/pdf"),
        sizeBytes: z.number().int().positive().max(PDF_SOURCE_MAX_BYTES),
        purpose: z.literal("SOURCE_PDF"),
    }),
    z.strictObject({
        filename,
        mimeType: z.literal("image/png"),
        sizeBytes: z.number().int().positive().max(profilePhotoMaxSize),
        purpose: z.literal("PROFILE_PHOTO"),
    }),
]);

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
