import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { publicSigningOrigin } from "../modules/revisions/local-document-email.js";
import { claimOutboxBatch, processOutboxEvent } from "./outbox.worker.js";

export function startDevelopmentEmailWorker(): () => void | Promise<void> {
    if (env.NODE_ENV !== "development" || env.EMAIL_PROVIDER === "none") return () => {};
    if (env.EMAIL_PROVIDER === "ses" && (!env.SIGNING_FRONTEND_URL || !publicSigningOrigin())) {
        logger.warn("Local SES invitations require a public HTTPS SIGNING_FRONTEND_URL for this backend");
        return () => {};
    }

    let running: Promise<void> | undefined;
    const tick = () => {
        if (running) return;
        running = (async () => {
            const [event] = await claimOutboxBatch(1);
            if (event) await processOutboxEvent(event);
        })().catch(() => {
            logger.warn("Local document email worker will retry pending jobs");
        }).finally(() => { running = undefined; });
    };
    const timer = setInterval(tick, 5_000);
    timer.unref();
    return async () => {
        clearInterval(timer);
        await running;
    };
}
