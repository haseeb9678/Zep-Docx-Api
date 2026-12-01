import { Router } from "express";
import { contentSecurityPolicy } from "helmet";

import { env } from "../../config/env.js";
import { getHomeTemplate } from "./home.template.js";

export const homeRouter = Router();

homeRouter.get(
    "/",

    // Content Security Policy for the HTML landing page
    contentSecurityPolicy({
        directives: {
            defaultSrc: ["'none'"],

            styleSrc: ["'unsafe-inline'"],

            scriptSrc: ["'none'"],

            imgSrc: ["'none'"],

            baseUri: ["'none'"],

            objectSrc: ["'none'"],

            frameAncestors: ["'none'"],

            formAction: ["'none'"],

            upgradeInsecureRequests: null,
        },
    }),

    (_req, res) => {
        const html = getHomeTemplate(
            env.NODE_ENV === "development"
        );

        return res
            .status(200)
            .setHeader("Cache-Control", "no-store")
            .type("html")
            .send(html);
    }
);