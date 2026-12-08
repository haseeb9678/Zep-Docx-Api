import { Resend } from "resend";
import { AppError } from "../../common/errors/app.error.js";
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";

const apiKey = env.NEWSLETTER_RESEND_API_KEY ?? env.RESEND_API_KEY;
const topicId = env.NEWSLETTER_RESEND_TOPIC_ID;
const client = apiKey && topicId ? new Resend(apiKey) : null;

function unavailable(error?: { name: string; statusCode?: number | null }) {
    if (error) {
        logger.warn({ providerCategory: error.name, providerStatus: error.statusCode }, "Newsletter signup provider error");
    }
    return new AppError("Newsletter signup is temporarily unavailable.", 503, "SERVICE_UNAVAILABLE");
}

export async function subscribeToNewsletter(email: string): Promise<void> {
    if (!client || !topicId) throw unavailable();
    const options = { signal: AbortSignal.timeout(env.EMAIL_TIMEOUT_MS) };
    const topics = [{ id: topicId, subscription: "opt_in" as const }];
    let contact = await client.contacts.get({ email }, options);

    if (contact.error?.statusCode === 404) {
        const created = await client.contacts.create({ email, topics }, options);
        if (!created.error) return;
        if (created.error.statusCode !== 409) throw unavailable(created.error);
        // Another signup may have created the contact during this request.
        contact = await client.contacts.get({ email }, options);
    }

    if (contact.error) throw unavailable(contact.error);
    if (contact.data.unsubscribed) return;

    const updated = await client.contacts.topics.update({ id: contact.data.id, topics }, options);
    if (updated.error) throw unavailable(updated.error);
}
