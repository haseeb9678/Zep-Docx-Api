import type { RequestHandler } from "express";

import { requireAuth } from "../../common/guards/auth.guard.js";
import { apiResponse } from "../../common/utils/api-response.js";
import type { AuthenticatedUser } from "../../graphql/context.js";
import { documentService } from "./document.service.js";
import type { DocumentAuditContext } from "./document.types.js";

export const documentController = {
    add: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await documentService.addDocument(
            user.id,
            req.params.id,
            req.body,
            req.get("Idempotency-Key"),
            getAuditContext(req)
        );
        apiResponse.success(res, "Document added", result, 201);
    }) satisfies RequestHandler,

    get: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await documentService.getDocument(user.id, req.params.id);
        apiResponse.success(res, "Document retrieved", result);
    }) satisfies RequestHandler,

    update: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await documentService.updateDocument(
            user.id,
            req.params.id,
            req.body,
            getAuditContext(req)
        );
        apiResponse.success(res, "Document updated", result);
    }) satisfies RequestHandler,

    replace: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await documentService.replaceDocument(
            user.id,
            req.params.id,
            req.body,
            getAuditContext(req)
        );
        apiResponse.success(res, "Document replaced", result);
    }) satisfies RequestHandler,

    remove: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await documentService.removeDocument(
            user.id,
            req.params.id,
            req.body,
            getAuditContext(req)
        );
        apiResponse.success(res, "Document removed", result);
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

const getAuditContext = (req: Parameters<RequestHandler>[0]): DocumentAuditContext => ({
    ...(req.ip && { ipAddress: req.ip }),
    ...(req.get("user-agent") && { userAgent: req.get("user-agent") }),
    ...(typeof req.id === "string" && { requestId: req.id }),
});
