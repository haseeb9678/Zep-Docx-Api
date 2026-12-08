import { describe, expect, it, vi } from "vitest";

vi.mock("../../config/env.js", () => ({
    env: { INVITATION_ENCRYPTION_KEY: "a".repeat(64) },
}));

import {
    createCompletionAccessToken,
    verifyCompletionAccessToken,
} from "./completion-link.js";

const envelopeId = "15bd59b8-e132-4636-9558-1fa893b14044";
const revisionId = "82c3d20e-f51f-4565-8529-6da4c145bc47";
const targetId = "d27f61a5-9091-4596-9d02-f7dd7728a9e3";

describe("completion access links", () => {
    it("signs a recipient-scoped link that expires seven days after finalization", () => {
        const completedAt = new Date("2026-12-07T12:00:00.000Z");
        const access = createCompletionAccessToken({
            envelopeId,
            revisionId,
            targetType: "RECIPIENT",
            targetId,
            completedAt,
        });

        expect(access.expiresAt.toISOString()).toBe("2026-12-14T12:00:00.000Z");
        expect(verifyCompletionAccessToken(access.token, completedAt.getTime())).toMatchObject({
            envelopeId,
            revisionId,
            targetType: "RECIPIENT",
            targetId,
        });
    });

    it("rejects tampered and expired links", () => {
        const access = createCompletionAccessToken({
            envelopeId,
            revisionId,
            targetType: "CREATOR",
            targetId,
            completedAt: new Date("2026-12-07T12:00:00.000Z"),
        });

        expect(() => verifyCompletionAccessToken(`${access.token}x`)).toThrow("invalid or expired");
        expect(() => verifyCompletionAccessToken(access.token, access.expiresAt.getTime()))
            .toThrow("invalid or expired");
    });
});
