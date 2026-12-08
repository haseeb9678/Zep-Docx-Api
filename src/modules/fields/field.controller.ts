import type { RequestHandler } from "express";

import { requireAuth } from "../../common/guards/auth.guard.js";
import { apiResponse } from "../../common/utils/api-response.js";
import type { AuthenticatedUser } from "../../graphql/context.js";
import { fieldService } from "./field.service.js";
import type { FieldAuditContext } from "./field.types.js";

export const fieldController = {
    list: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const fields = await fieldService.listFields(user.id, req.params.id);
        apiResponse.success(res, "Fields retrieved", fields);
    }) satisfies RequestHandler,

    get: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const field = await fieldService.getField(
            user.id,
            req.params.id,
            req.params.fieldId
        );
        apiResponse.success(res, "Field retrieved", field);
    }) satisfies RequestHandler,

    add: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await fieldService.addField(
            user.id,
            req.params.id,
            req.body,
            req.get("Idempotency-Key"),
            getAuditContext(req)
        );
        apiResponse.success(res, "Field added", result, 201);
    }) satisfies RequestHandler,

    update: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await fieldService.updateField(
            user.id,
            req.params.id,
            req.params.fieldId,
            req.body,
            getAuditContext(req)
        );
        apiResponse.success(res, "Field updated", result);
    }) satisfies RequestHandler,

    remove: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await fieldService.removeField(
            user.id,
            req.params.id,
            req.params.fieldId,
            getAuditContext(req)
        );
        apiResponse.success(res, "Field removed", result);
    }) satisfies RequestHandler,

    saveBatch: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await fieldService.saveFields(
            user.id,
            req.params.id,
            req.body,
            req.get("Idempotency-Key"),
            getAuditContext(req)
        );
        apiResponse.success(res, "Fields saved", result);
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

const getAuditContext = (req: Parameters<RequestHandler>[0]): FieldAuditContext => ({
    ...(req.ip && { ipAddress: req.ip }),
    ...(req.get("user-agent") && { userAgent: req.get("user-agent") }),
    ...(typeof req.id === "string" && { requestId: req.id }),
});
