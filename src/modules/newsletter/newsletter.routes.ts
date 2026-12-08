import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { AppError } from "../../common/errors/app.error.js";
import { subscribeToNewsletter } from "../../infrastructure/email/newsletter.service.js";

const subscription = z.strictObject({ email: z.string().trim().max(320).pipe(z.email()) });

export const newsletterRouter = Router();

newsletterRouter.post("/subscriptions", rateLimit({
    windowMs: 15 * 60_000,
    limit: 8,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, _res, next) => next(new AppError("Too many requests. Try again later.", 429, "TOO_MANY_REQUESTS")),
}), async (req, res) => {
    const { email } = subscription.parse(req.body);
    await subscribeToNewsletter(email);
    res.status(204).set("Cache-Control", "no-store").end();
});
