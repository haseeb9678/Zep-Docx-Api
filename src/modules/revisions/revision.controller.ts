import type { RequestHandler } from "express";

import { requireAuth } from "../../common/guards/auth.guard.js";
import { apiResponse } from "../../common/utils/api-response.js";
import type { AuthenticatedUser } from "../../graphql/context.js";
import { revisionService } from "./revision.service.js";
import type { EnvelopeValidationResult } from "./revision.types.js";

export const revisionController = {
    validate: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result: EnvelopeValidationResult = await revisionService.validateEnvelope(
            user.id,
            req.params.id
        );
        apiResponse.success(res, "Envelope validation completed", result);
    }) satisfies RequestHandler,

    send: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await revisionService.sendEnvelope(
            user.id,
            { ...req.body, envelopeId: req.params.id },
            req.get("Idempotency-Key"),
            getAuditContext(req)
        );
        apiResponse.success(res, "Envelope issued", result, 201);
    }) satisfies RequestHandler,

    reissue: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await revisionService.reissueEnvelope(
            user.id,
            { ...req.body, envelopeId: req.params.id },
            req.get("Idempotency-Key"),
            getAuditContext(req)
        );
        apiResponse.success(res, "Envelope reissued", result, 201);
    }) satisfies RequestHandler,

    resend: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await revisionService.resendInvitation(
            user.id,
            req.params.id,
            req.params.recipientId,
            req.get("Idempotency-Key"),
            getAuditContext(req)
        );
        apiResponse.success(res, "Invitation resent", result);
    }) satisfies RequestHandler,

    void: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await revisionService.voidEnvelope(
            user.id,
            { ...req.body, envelopeId: req.params.id },
            req.get("Idempotency-Key"),
            getAuditContext(req)
        );
        apiResponse.success(res, "Envelope voided", result);
    }) satisfies RequestHandler,

    list: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await revisionService.listRevisions(
            user.id,
            req.params.id,
            { first: req.query.first, after: req.query.after }
        );
        apiResponse.success(res, "Envelope revisions retrieved", result);
    }) satisfies RequestHandler,

    get: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await revisionService.getRevision(
            user.id,
            req.params.id,
            req.params.revisionId
        );
        apiResponse.success(res, "Envelope revision retrieved", result);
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
