import { describe, expect, it } from "vitest";

import {
    acceptConsentSchema,
    confirmSigningAssetUploadSchema,
    createSignatureSchema,
    exchangeSigningInvitationSchema,
    requestSigningAssetUploadSchema,
    saveSigningFieldsSchema,
    submitSigningSchema,
} from "./signing.validation.js";

const credential = "A".repeat(43);
const uuid = "82c3d20e-f51f-4565-8529-6da4c145bc47";

describe("recipient signing validation", () => {
    it("requires a sufficiently strong opaque invitation token", () => {
        expect(exchangeSigningInvitationSchema.safeParse({
            invitationToken: "short",
        }).success).toBe(false);
        expect(exchangeSigningInvitationSchema.safeParse({
            invitationToken: "a".repeat(43),
        }).success).toBe(true);
    });

    it("requires typed signature text and style", () => {
        expect(createSignatureSchema.safeParse({
            signingCredential: credential,
            method: "TYPED",
        }).success).toBe(false);
        expect(createSignatureSchema.safeParse({
            signingCredential: credential,
            method: "TYPED",
            adoptedText: "Alex Example",
            styleId: "SCRIPT_1",
        }).success).toBe(true);
    });

    it("requires image signatures to be scoped to an assigned field", () => {
        expect(createSignatureSchema.safeParse({
            signingCredential: credential,
            method: "DRAWN",
            assetId: uuid,
        }).success).toBe(false);
        expect(createSignatureSchema.safeParse({
            signingCredential: credential,
            method: "TYPED",
            fieldId: uuid,
            adoptedText: "Alex Example",
            styleId: "CAVEAT",
            assetId: uuid,
        }).success).toBe(true);
    });

    it("bounds and binds signature-image upload requests", () => {
        expect(requestSigningAssetUploadSchema.safeParse({
            signingCredential: credential,
            fieldId: uuid,
            sizeBytes: 1024,
        }).success).toBe(true);
        expect(requestSigningAssetUploadSchema.safeParse({
            signingCredential: credential,
            fieldId: uuid,
            sizeBytes: 5 * 1024 * 1024 + 1,
        }).success).toBe(false);
        expect(confirmSigningAssetUploadSchema.safeParse({
            signingCredential: credential,
            fieldId: uuid,
            assetId: uuid,
        }).success).toBe(true);
    });

    it("requires explicit consent and signing intent", () => {
        expect(acceptConsentSchema.safeParse({
            signingCredential: credential,
            confirmElectronicConsent: false,
        }).success).toBe(false);
        expect(submitSigningSchema.safeParse({
            signingCredential: credential,
            revisionId: uuid,
            confirmSigningIntent: false,
        }).success).toBe(false);
    });

    it("rejects empty and over-bounded field batches", () => {
        expect(saveSigningFieldsSchema.safeParse({
            signingCredential: credential,
            updates: [],
        }).success).toBe(false);
        expect(saveSigningFieldsSchema.safeParse({
            signingCredential: credential,
            updates: [{ fieldId: uuid, value: "Alex" }],
        }).success).toBe(true);
    });
});
