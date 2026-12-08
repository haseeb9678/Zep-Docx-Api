import { describe, expect, it } from "vitest";

import { sanitizeActivityMetadata } from "./activity.service.js";

describe("activity metadata sanitization", () => {
    it("returns only explicitly allowed event properties", () => {
        expect(sanitizeActivityMetadata("SIGNATURE_ADOPTED", {
            method: "TYPED",
            adoptedText: "Private signature text",
            signingSessionId: "private-session",
            accessToken: "secret",
        })).toEqual({ method: "TYPED" });
    });

    it("drops metadata for unknown event types and nested values", () => {
        expect(sanitizeActivityMetadata("UNRECOGNIZED_EVENT", {
            token: "secret",
        })).toEqual({});
        expect(sanitizeActivityMetadata("FIELD_BATCH_SAVED", {
            fieldCount: 3,
            nested: { value: "private" },
        })).toEqual({ fieldCount: 3 });
    });
});
