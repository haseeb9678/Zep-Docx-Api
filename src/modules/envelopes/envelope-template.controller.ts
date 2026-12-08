import type { RequestHandler } from "express";

import { requireAuth } from "../../common/guards/auth.guard.js";
import { apiResponse } from "../../common/utils/api-response.js";
import type { AuthenticatedUser } from "../../graphql/context.js";
import { templateService } from "../templates/template.service.js";

export const envelopeTemplateController = {
    saveAsTemplate: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await templateService.saveEnvelopeAsTemplate(
            user.id,
            { ...req.body, envelopeId: req.params.id },
            req.get("Idempotency-Key"),
            getAuditContext(req)
        );
        apiResponse.success(res, "Envelope saved as template", result, 201);
    }) satisfies RequestHandler,
};

const getUser = (value: unknown): AuthenticatedUser =>
    requireAuth(isAuthenticatedUser(value) ? value : null);

const isAuthenticatedUser = (value: unknown): value is AuthenticatedUser =>
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "sessionId" in value &&
    typeof value.sessionId === "string" &&
    "role" in value;

const getAuditContext = (req: Parameters<RequestHandler>[0]) => ({
    ...(req.ip && { ipAddress: req.ip }),
    ...(req.get("user-agent") && { userAgent: req.get("user-agent") }),
    ...(typeof req.id === "string" && { requestId: req.id }),
});
