import { describe, expect, it } from "vitest";

import { sha256Canonical } from "./revision.canonical.js";
import { buildRevisionSnapshot } from "./revision.snapshot.js";
import { validateEnvelopeConfiguration } from "./revision.validation.js";

const recipientId = "82c3d20e-f51f-4565-8529-6da4c145bc47";
const envelopeId = "15bd59b8-e132-4636-9558-1fa893b14044";
const documentId = "d27f61a5-9091-4596-9d02-f7dd7728a9e3";
const assetId = "50d0ac68-1619-4bf1-91e3-48b4eab8146d";

const envelope = () => ({
    id: envelopeId,
    status: "DRAFT",
    configurationVersion: 12,
    structuralVersion: 4,
    expiresAt: new Date("2099-01-01T00:00:00.000Z"),
    signingMode: "SEQUENTIAL" as const,
    document: {
        id: documentId,
        pageCount: 2,
        deletedAt: null,
        sourceAsset: {
            ownerId: "owner",
            status: "READY",
            purpose: "SOURCE_PDF",
            checksum: "a".repeat(64),
            verifiedAt: new Date("2026-12-04T00:00:00.000Z"),
            pdfPageCount: 2,
        },
    },
});

describe("Phase 5 revision validation", () => {
    it("requires a signer and required signature field", () => {
        const missingSignature = validateEnvelopeConfiguration(
            envelope(),
            [{
                id: recipientId,
                role: "SIGNER",
                signingOrder: 1,
                name: "Alex",
                email: "alex@example.test",
            }],
            []
        );

        expect(missingSignature.valid).toBe(false);
        expect(missingSignature.errors.map(({ code }) => code))
            .toContain("SIGNER_SIGNATURE_FIELD_MISSING");
    });

    it("accepts a complete envelope and rejects stale geometry/page assignments", () => {
        const recipient = {
            id: recipientId,
            role: "SIGNER" as const,
            signingOrder: 1,
            name: "Alex",
            email: "alex@example.test",
        };
        const validField = {
            id: "41e53c4f-e286-4f2a-8e89-ecde9c614f12",
            recipientId,
            type: "SIGNATURE",
            pageNumber: 1,
            x: 0.1,
            y: 0.2,
            width: 0.3,
            height: 0.1,
            required: true,
            valueSource: "MANUAL",
            readOnly: false,
            configuration: {},
        };
        expect(validateEnvelopeConfiguration(
            envelope(),
            [recipient],
            [validField]
        ).valid).toBe(true);

        expect(validateEnvelopeConfiguration(
            envelope(),
            [recipient],
            [{ ...validField, pageNumber: 3 }]
        ).errors.map(({ code }) => code)).toContain("INVALID_FIELD_GEOMETRY");
    });

    it("builds deterministic content and complete snapshot hashes", () => {
        const snapshotEnvelope = {
            id: envelopeId,
            title: "Agreement",
            subject: "Sign",
            message: "Please sign",
            signingMode: "SEQUENTIAL" as const,
            configurationVersion: 12,
            expiresAt: new Date("2099-01-01T00:00:00.000Z"),
            document: {
                id: documentId,
                sourceAssetId: assetId,
                name: "Agreement.pdf",
                pageCount: 2,
                sourceAsset: {
                    objectKey: "private/agreement.pdf",
                    checksum: "a".repeat(64),
                    pdfPageCount: 2,
                },
            },
        };
        const recipients = [{
            id: recipientId,
            name: "Alex",
            email: "alex@example.test",
            role: "SIGNER" as const,
            signingOrder: 1,
        }];
        const fields = [{
            id: "41e53c4f-e286-4f2a-8e89-ecde9c614f12",
            recipientId,
            type: "SIGNATURE",
            label: "Signature",
            placeholder: null,
            pageNumber: 1,
            x: 0.1,
            y: 0.2,
            width: 0.3,
            height: 0.1,
            required: true,
            readOnly: false,
            valueSource: "MANUAL",
            configuration: {},
            radioGroupId: null,
        }];

        const first = buildRevisionSnapshot(
            snapshotEnvelope,
            recipients,
            fields,
            1
        );
        const second = buildRevisionSnapshot(
            snapshotEnvelope,
            [...recipients].reverse(),
            [...fields],
            1
        );

        expect(first.contentHash).toBe(second.contentHash);
        expect(first.snapshotHash).toBe(second.snapshotHash);
        expect(first.contentHash).toMatch(/^[0-9a-f]{64}$/);
        expect(sha256Canonical({ b: 2, a: 1 })).toBe(
            sha256Canonical({ a: 1, b: 2 })
        );
    });
});
