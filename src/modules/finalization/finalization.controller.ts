import type { RequestHandler } from "express";

import { requireAuth } from "../../common/guards/auth.guard.js";
import { apiResponse } from "../../common/utils/api-response.js";
import type { AuthenticatedUser } from "../../graphql/context.js";
import { finalizationService } from "./finalization.service.js";

export const finalizationController = {
    verify: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await finalizationService.verifyIntegrity(
            user.id,
            req.params.id,
            req.params.revisionId,
            req.body.artifactType,
            req.body.sha256
        );
        apiResponse.success(res, "Document integrity verified", result);
    }) satisfies RequestHandler,
    status: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await finalizationService.getStatus(
            user.id,
            req.params.id,
            req.params.revisionId
        );
        apiResponse.success(res, "Finalization status retrieved", result);
    }) satisfies RequestHandler,
    artifacts: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await finalizationService.listArtifacts(
            user.id,
            req.params.id,
            req.params.revisionId
        );
        apiResponse.success(res, "Finalization artifacts retrieved", result);
    }) satisfies RequestHandler,
    signedDownload: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await finalizationService.getDownloadUrl(
            user.id,
            req.params.id,
            req.params.revisionId,
            "SIGNED_PDF",
            req.query.attachment === "true"
        );
        apiResponse.success(res, "Signed document download URL created", result);
    }) satisfies RequestHandler,
    certificateDownload: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await finalizationService.getDownloadUrl(
            user.id,
            req.params.id,
            req.params.revisionId,
            "AUDIT_CERTIFICATE",
            req.query.attachment === "true"
        );
        apiResponse.success(res, "Audit certificate download URL created", result);
    }) satisfies RequestHandler,
    retry: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await finalizationService.retry(
            user.id,
            req.params.id,
            req.params.revisionId,
            req.get("Idempotency-Key")
        );
        apiResponse.success(res, "Finalization retry scheduled", result);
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
