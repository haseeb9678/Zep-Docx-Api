import type { RequestHandler } from "express";

import { requireAuth } from "../../common/guards/auth.guard.js";
import { apiResponse } from "../../common/utils/api-response.js";
import type { AuthenticatedUser } from "../../graphql/context.js";
import { templateService } from "./template.service.js";

export const templateController = {
    list: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await templateService.listTemplates(user.id, {
            first: req.query.first,
            after: req.query.after,
            status: req.query.status,
            search: req.query.search,
            sort: req.query.sort,
        });
        apiResponse.success(res, "Templates retrieved", result);
    }) satisfies RequestHandler,
    get: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await templateService.getTemplate(user.id, req.params.id);
        apiResponse.success(res, "Template retrieved", result);
    }) satisfies RequestHandler,
    create: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await templateService.createTemplate(
            user.id,
            req.body,
            req.get("Idempotency-Key"),
            getAuditContext(req)
        );
        apiResponse.success(res, "Template created", result, 201);
    }) satisfies RequestHandler,
    update: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await templateService.updateTemplate(
            user.id,
            req.params.id,
            req.body,
            getAuditContext(req)
        );
        apiResponse.success(res, "Template updated", result);
    }) satisfies RequestHandler,
    delete: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        await templateService.deleteTemplate(user.id, req.params.id, getAuditContext(req));
        apiResponse.noContent(res);
    }) satisfies RequestHandler,
    duplicate: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await templateService.duplicateTemplate(
            user.id,
            req.params.id,
            req.body,
            req.get("Idempotency-Key"),
            getAuditContext(req)
        );
        apiResponse.success(res, "Template duplicated", result, 201);
    }) satisfies RequestHandler,
    validate: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await templateService.validateTemplate(user.id, req.params.id);
        apiResponse.success(res, "Template validation completed", result);
    }) satisfies RequestHandler,
    createEnvelope: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await templateService.createEnvelopeFromTemplate(
            user.id,
            { ...req.body, templateId: req.params.id },
            req.get("Idempotency-Key"),
            getAuditContext(req)
        );
        apiResponse.success(res, "Envelope created from template", result, 201);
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
