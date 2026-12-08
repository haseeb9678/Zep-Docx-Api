import { beforeEach, describe, expect, it, vi } from "vitest";

const { get, create, update, topicId } = vi.hoisted(() => ({
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    topicId: "a0000000-0000-4000-8000-000000000006",
}));

vi.mock("resend", () => ({
    Resend: class {
        contacts = { get, create, topics: { update } };
    },
}));
vi.mock("../../config/env.js", () => ({
    env: { NEWSLETTER_RESEND_API_KEY: "fixture", NEWSLETTER_RESEND_TOPIC_ID: topicId, EMAIL_TIMEOUT_MS: 1000 },
}));
vi.mock("../../config/logger.js", () => ({ logger: { warn: vi.fn() } }));

import { subscribeToNewsletter } from "./newsletter.service.js";

const email = "reader@example.test";
const topics = [{ id: topicId, subscription: "opt_in" }];
const notFound = { error: { statusCode: 404, name: "not_found" } };
const existing = { data: { id: "contact-id", unsubscribed: false }, error: null };

describe("newsletter signup", () => {
    beforeEach(() => {
        get.mockReset().mockResolvedValue(existing);
        create.mockReset().mockResolvedValue({ data: { id: "new-contact" }, error: null });
        update.mockReset().mockResolvedValue({ data: {}, error: null });
    });

    it("creates new contacts already opted in to the newsletter topic", async () => {
        get.mockResolvedValueOnce(notFound);
        await subscribeToNewsletter(email);
        expect(create).toHaveBeenCalledExactlyOnceWith({ email, topics }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
        expect(update).not.toHaveBeenCalled();
    });

    it("only updates the newsletter topic for an existing contact", async () => {
        await subscribeToNewsletter(email);
        expect(create).not.toHaveBeenCalled();
        expect(update).toHaveBeenCalledExactlyOnceWith({ id: "contact-id", topics }, expect.anything());
    });

    it("preserves a global unsubscribe", async () => {
        get.mockResolvedValueOnce({ data: { id: "contact-id", unsubscribed: true }, error: null });
        await subscribeToNewsletter(email);
        expect(create).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
    });

    it("recovers when a simultaneous signup creates the missing contact", async () => {
        get.mockResolvedValueOnce(notFound);
        create.mockResolvedValueOnce({ error: { statusCode: 409, name: "conflict" } });
        await subscribeToNewsletter(email);
        expect(get).toHaveBeenCalledTimes(2);
        expect(update).toHaveBeenCalledExactlyOnceWith({ id: "contact-id", topics }, expect.anything());
    });

    it("reports provider failures without creating or changing a contact", async () => {
        get.mockResolvedValueOnce({ error: { statusCode: 403, name: "restricted_api_key" } });
        await expect(subscribeToNewsletter(email)).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
        expect(create).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
    });
});
