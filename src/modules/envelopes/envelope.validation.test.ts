import { describe, expect, it } from "vitest";
import {
    createEnvelopeSchema,
    idempotencyKeySchema,
    updateEnvelopeSchema,
} from "./envelope.validation.js";
import {
    decodeEnvelopeCursor,
    encodeEnvelopeCursor,
    envelopeFilterHash,
} from "./envelope.mapper.js";

describe("envelope request validation", () => {
    it("rejects protected fields and requires a version for structural updates", () => {
        expect(updateEnvelopeSchema.safeParse({ status: "SENT" }).success).toBe(false);
        expect(updateEnvelopeSchema.safeParse({}).success).toBe(false);
        expect(updateEnvelopeSchema.safeParse({ signingMode: "PARALLEL" }).success)
            .toBe(false);
        expect(updateEnvelopeSchema.safeParse({
            signingMode: "PARALLEL",
            expectedConfigurationVersion: 3,
        }).success).toBe(true);
    });

    it("preserves explicit nulls and normalizes create defaults", () => {
        const created = createEnvelopeSchema.parse({
            title: "Agreement",
            subject: "Review and sign",
        });
        expect(created.signingMode).toBe("SEQUENTIAL");
        expect(updateEnvelopeSchema.parse({ message: null }).message).toBeNull();
        expect(updateEnvelopeSchema.parse({ expiresAt: null, expectedConfigurationVersion: 1 })
            .expiresAt).toBeNull();
    });

    it("enforces bounded idempotency keys", () => {
        expect(idempotencyKeySchema.safeParse("create-agreement-001").success).toBe(true);
        expect(idempotencyKeySchema.safeParse("bad key").success).toBe(false);
        expect(idempotencyKeySchema.safeParse("short").success).toBe(false);
    });
});

describe("envelope pagination cursor", () => {
    const filters = { status: "DRAFT" as const, search: "Agreement" };

    it("round-trips a cursor and binds it to its filters", () => {
        const encoded = encodeEnvelopeCursor({
            createdAt: new Date("2026-12-04T12:00:00.000Z"),
            id: "c180c32c-603c-4c80-9b48-80850a587151",
            filterHash: envelopeFilterHash(filters),
        });
        expect(decodeEnvelopeCursor(encoded, filters)).toMatchObject({
            id: "c180c32c-603c-4c80-9b48-80850a587151",
        });
        expect(() => decodeEnvelopeCursor(encoded, {
            ...filters,
            status: "SENT",
        })).toThrow("Invalid or incompatible pagination cursor");
        expect(() => decodeEnvelopeCursor(encoded, {
            ...filters,
            sort: "OLDEST",
        })).toThrow("Invalid or incompatible pagination cursor");
        expect(() => decodeEnvelopeCursor(encoded, {
            ...filters,
            createdFrom: "2026-12-07T00:00:00.000Z",
        })).toThrow("Invalid or incompatible pagination cursor");
    });
});
