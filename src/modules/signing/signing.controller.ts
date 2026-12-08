import type { RequestHandler } from "express";

import { apiResponse } from "../../common/utils/api-response.js";
import { signingService } from "./signing.service.js";

const credential = (req: Parameters<RequestHandler>[0]): unknown =>
    req.header("X-Signing-Credential") ?? req.body?.signingCredential;

export const signingController = {
    exchange: (async (req, res) => {
        const result = await signingService.exchangeInvitation(req.body, getAuditContext(req));
        apiResponse.success(res, "Signing invitation exchanged", result);
    }) satisfies RequestHandler,
    context: (async (req, res) => {
        const result = await signingService.getContext(credential(req));
        apiResponse.success(res, "Signing context retrieved", result);
    }) satisfies RequestHandler,
    fields: (async (req, res) => {
        const result = await signingService.getFields(credential(req));
        apiResponse.success(res, "Signing fields retrieved", result);
    }) satisfies RequestHandler,
    consent: (async (req, res) => {
        const result = await signingService.acceptConsent({
            signingCredential: credential(req),
            confirmElectronicConsent: req.body.confirmElectronicConsent,
        }, getAuditContext(req));
        apiResponse.success(res, "Electronic consent accepted", result);
    }) satisfies RequestHandler,
    signature: (async (req, res) => {
        const result = await signingService.createSignature(
            { ...req.body, signingCredential: credential(req) },
            req.get("Idempotency-Key"),
            getAuditContext(req)
        );
        apiResponse.success(res, "Signature adopted", result, 201);
    }) satisfies RequestHandler,
    fieldsBatch: (async (req, res) => {
        const result = await signingService.saveFields({
            signingCredential: credential(req),
            updates: req.body.updates,
        }, req.get("Idempotency-Key"));
        apiResponse.success(res, "Signing fields saved", result);
    }) satisfies RequestHandler,
    validate: (async (req, res) => {
        const result = await signingService.validateSubmission(credential(req));
        apiResponse.success(res, "Signing submission validated", result);
    }) satisfies RequestHandler,
    submit: (async (req, res) => {
        const result = await signingService.submitSignature(
            {
                signingCredential: credential(req),
                revisionId: req.body.revisionId,
                confirmSigningIntent: req.body.confirmSigningIntent,
            },
            req.get("Idempotency-Key"),
            getAuditContext(req)
        );
        apiResponse.success(res, "Signature submitted", result);
    }) satisfies RequestHandler,
    approve: (async (req, res) => {
        const result = await signingService.approve(
            {
                signingCredential: credential(req),
                revisionId: req.body.revisionId,
                confirmApproval: req.body.confirmApproval,
            },
            req.get("Idempotency-Key"),
            getAuditContext(req)
        );
        apiResponse.success(res, "Envelope approved", result);
    }) satisfies RequestHandler,
    decline: (async (req, res) => {
        const result = await signingService.decline(
            {
                signingCredential: credential(req),
                revisionId: req.body.revisionId,
                confirmDecline: req.body.confirmDecline,
                reason: req.body.reason,
            },
            req.get("Idempotency-Key"),
            getAuditContext(req)
        );
        apiResponse.success(res, "Envelope declined", result);
    }) satisfies RequestHandler,
    end: (async (req, res) => {
        const result = await signingService.endSession(credential(req));
        apiResponse.success(res, "Signing session ended", result);
    }) satisfies RequestHandler,
};

const getAuditContext = (req: Parameters<RequestHandler>[0]) => ({
    ...(req.ip && { ipAddress: req.ip }),
    ...(req.get("user-agent") && { userAgent: req.get("user-agent") }),
    ...(typeof req.id === "string" && { requestId: req.id }),
});
