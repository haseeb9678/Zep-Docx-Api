import type { RequestHandler } from "express";

import { requireAuth } from "../../common/guards/auth.guard.js";
import { apiResponse } from "../../common/utils/api-response.js";
import type { AuthenticatedUser } from "../../graphql/context.js";
import { recipientService } from "./recipient.service.js";
import type { RecipientAuditContext } from "./recipient.types.js";

export const recipientController = {
    add: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await recipientService.addRecipient(
            user.id,
            req.params.id,
            req.body,
            req.get("Idempotency-Key"),
            getAuditContext(req)
        );
        apiResponse.success(res, "Recipient added", result, 201);
    }) satisfies RequestHandler,

    list: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await recipientService.listRecipients(user.id, req.params.id);
        apiResponse.success(res, "Recipients retrieved", result);
    }) satisfies RequestHandler,

    get: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await recipientService.getRecipient(
            user.id,
            req.params.id,
            req.params.recipientId
        );
        apiResponse.success(res, "Recipient retrieved", result);
    }) satisfies RequestHandler,

    update: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await recipientService.updateRecipient(
            user.id,
            req.params.id,
            req.params.recipientId,
            req.body,
            getAuditContext(req)
        );
        apiResponse.success(res, "Recipient updated", result);
    }) satisfies RequestHandler,

    remove: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await recipientService.removeRecipient(
            user.id,
            req.params.id,
            req.params.recipientId,
            req.body,
            getAuditContext(req)
        );
        apiResponse.success(res, "Recipient removed", result);
    }) satisfies RequestHandler,

    updateSigningOrder: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await recipientService.updateSigningOrder(
            user.id,
            req.params.id,
            req.body,
            getAuditContext(req)
        );
        apiResponse.success(res, "Signing order updated", result);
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

const getAuditContext = (req: Parameters<RequestHandler>[0]): RecipientAuditContext => ({
    ...(req.ip && { ipAddress: req.ip }),
    ...(req.get("user-agent") && { userAgent: req.get("user-agent") }),
    ...(typeof req.id === "string" && { requestId: req.id }),
});
