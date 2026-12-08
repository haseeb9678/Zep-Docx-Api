import { timingSafeEqual } from "node:crypto";
import { Router } from "express";

import { AppError } from "../../common/errors/app.error.js";
import { apiResponse } from "../../common/utils/api-response.js";
import { env } from "../../config/env.js";
import { runWorkflowWorkerOnce } from "../../workers/workflow.worker.js";

export const createOutboxCronRouter = (
    secret: string | undefined,
    processBatch: () => Promise<number> = runWorkflowWorkerOnce
) => {
    const router = Router();

    router.get("/", async (req, res) => {
        if (!secret) {
            return apiResponse.error(
                res,
                new AppError("Workflow processing is not configured", 503, "SERVICE_UNAVAILABLE")
            );
        }

        const authorization = Buffer.from(req.get("authorization") ?? "");
        const expectedAuthorization = Buffer.from(`Bearer ${secret}`);
        if (
            authorization.length !== expectedAuthorization.length ||
            !timingSafeEqual(authorization, expectedAuthorization)
        ) {
            return apiResponse.error(
                res,
                new AppError("Authentication required", 401, "UNAUTHENTICATED")
            );
        }

        const processed = await processBatch();
        return apiResponse.success(res, "Workflow batch processed", { processed });
    });

    return router;
};

export const outboxCronRouter = createOutboxCronRouter(env.CRON_SECRET);
