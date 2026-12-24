import { Router } from "express";
import { contentSecurityPolicy } from "helmet";

import { env } from "../../config/env.js";

import { apiResponse } from "../../common/utils/api-response.js";

import { healthService } from "./health.service.js";

export const healthRouter = Router();

// Lightweight health check
healthRouter.get("/", (req, res) => {
    const health = healthService.getHealth();

    return apiResponse.success(
        res,
        health.message,
        {
            uptime: health.uptime,
            timestamp: health.timestamp,
        }
    );
});

// Detailed monitoring dashboard
// Development only until admin authorization is ready
if (env.NODE_ENV === "development") {
    healthRouter.get(
        "/dashboard",

        contentSecurityPolicy({
            directives: {
                defaultSrc: ["'none'"],
                styleSrc: ["'unsafe-inline'"],
                scriptSrc: ["'none'"],
                baseUri: ["'none'"],
                frameAncestors: ["'none'"],
                formAction: ["'none'"],
                upgradeInsecureRequests: null,
            },
        }),

        async (req, res) => {
            const [{ getServerMetrics }, { getHealthTemplate }] = await Promise.all([
                import("./health.metrics.js"), import("./health.template.js"),
            ]);
            const metrics = getServerMetrics();

            const html = getHealthTemplate(metrics);

            return res
                .setHeader("Cache-Control", "no-store")
                .type("html")
                .send(html);
        }
    );
}
