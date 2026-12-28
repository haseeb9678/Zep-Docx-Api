import type { RequestHandler } from "express";

import { requireAuth } from "../../common/guards/auth.guard.js";
import { apiResponse } from "../../common/utils/api-response.js";
import type { AuthenticatedUser } from "../../graphql/context.js";
import { envelopeService } from "./envelope.service.js";
import type { EnvelopeAuditContext } from "./envelope.types.js";

export const envelopeController = {
    create: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await envelopeService.createEnvelope(
            user.id,
            req.body,
            req.get("Idempotency-Key"),
            getAuditContext(req)
        );
        apiResponse.success(res, "Envelope created", result, 201);
    }) satisfies RequestHandler,

    list: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await envelopeService.listMyEnvelopes(user.id, {
            first: req.query.first,
            after: req.query.after,
            status: req.query.status,
            search: req.query.search,
            includeTotal: true,
        });
        apiResponse.success(res, "Envelopes retrieved", result);
    }) satisfies RequestHandler,

    get: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await envelopeService.getEnvelope(user.id, req.params.id);
        apiResponse.success(res, "Envelope retrieved", result);
    }) satisfies RequestHandler,

    update: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await envelopeService.updateEnvelope(
            user.id,
            req.params.id,
            req.body,
            getAuditContext(req)
        );
        apiResponse.success(res, "Envelope updated", result);
    }) satisfies RequestHandler,

    delete: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        await envelopeService.deleteEnvelope(
            user.id,
            req.params.id,
            getAuditContext(req)
        );
        apiResponse.noContent(res);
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

const getAuditContext = (req: Parameters<RequestHandler>[0]): EnvelopeAuditContext => ({
    ...(req.ip && { ipAddress: req.ip }),
    ...(req.get("user-agent") && { userAgent: req.get("user-agent") }),
    ...(typeof req.id === "string" && { requestId: req.id }),
});
