import { z } from "zod";

export const signingCredentialSchema = z.string().trim().regex(
    /^[A-Za-z0-9_-]{43,64}$/
);

export const exchangeSigningInvitationSchema = z.strictObject({
    invitationToken: z.string().trim().min(32).max(256),
});

export const acceptConsentSchema = z.strictObject({
    signingCredential: signingCredentialSchema,
    confirmElectronicConsent: z.literal(true),
});

export const createSignatureSchema = z.strictObject({
    signingCredential: signingCredentialSchema,
    method: z.enum(["TYPED", "DRAWN", "UPLOADED"]),
    fieldId: z.uuid().optional(),
    adoptedText: z.string().trim().min(1).max(200).optional(),
    styleId: z.string().trim().min(1).max(100).optional(),
    assetId: z.uuid().optional(),
}).superRefine((input, context) => {
    if (input.method === "TYPED" && (!input.adoptedText || !input.styleId)) {
        context.addIssue({ code: "custom", message: "Typed signatures require adopted text and a style" });
    }
    if ((input.method === "UPLOADED" || input.method === "DRAWN") && !input.assetId) {
        context.addIssue({
            code: "custom",
            message: "Drawn and uploaded signatures require a verified asset",
        });
    }
    if (input.assetId && !input.fieldId) {
        context.addIssue({
            code: "custom",
            message: "Signature image artifacts must be bound to an assigned field",
        });
    }
});

export const requestSigningAssetUploadSchema = z.strictObject({
    signingCredential: signingCredentialSchema,
    fieldId: z.uuid(),
    sizeBytes: z.number().int().positive().max(5 * 1024 * 1024),
});

export const confirmSigningAssetUploadSchema = z.strictObject({
    signingCredential: signingCredentialSchema,
    fieldId: z.uuid(),
    assetId: z.uuid(),
});

export const saveSigningFieldsSchema = z.strictObject({
    signingCredential: signingCredentialSchema,
    updates: z.array(z.strictObject({
        fieldId: z.uuid(),
        value: z.json().optional(),
        signatureArtifactId: z.uuid().optional(),
    }).refine((field) =>
        field.value !== undefined || field.signatureArtifactId !== undefined
    )).min(1).max(500).refine((updates) => new Set(updates.map((item) => item.fieldId)).size === updates.length, {
        message: "A signing batch may update each field once",
    }),
});

export const submitSigningSchema = z.strictObject({
    signingCredential: signingCredentialSchema,
    revisionId: z.uuid(),
    confirmSigningIntent: z.literal(true),
});

export const approveSigningSchema = z.strictObject({
    signingCredential: signingCredentialSchema,
    revisionId: z.uuid(),
    confirmApproval: z.literal(true),
});

export const declineSigningSchema = z.strictObject({
    signingCredential: signingCredentialSchema,
    revisionId: z.uuid(),
    confirmDecline: z.literal(true),
    reason: z.string().trim().min(1).max(500).optional(),
});

export const signingIdempotencySchema = z.string().trim().min(8).max(255);
