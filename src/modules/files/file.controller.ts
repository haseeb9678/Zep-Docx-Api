import type { RequestHandler } from "express";

import { requireAuth } from "../../common/guards/auth.guard.js";
import { apiResponse } from "../../common/utils/api-response.js";
import type { AuthenticatedUser } from "../../graphql/context.js";
import { fileService } from "./file.service.js";
import type { FileAuditContext } from "./file.types.js";

export const fileController = {
    requestUpload: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await fileService.requestUpload(
            user.id,
            req.body,
            getAuditContext(req)
        );
        apiResponse.success(res, "File upload initialized", result, 201);
    }) satisfies RequestHandler,

    confirmUpload: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await fileService.confirmUpload(
            user.id,
            req.params.id,
            getAuditContext(req),
            responseAbortSignal(res)
        );
        apiResponse.success(res, "File upload confirmed", result);
    }) satisfies RequestHandler,

    getAsset: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await fileService.getOwnedAsset(user.id, req.params.id);
        apiResponse.success(res, "File asset retrieved", result);
    }) satisfies RequestHandler,

    requestDownload: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        const result = await fileService.requestDownload(
            user.id,
            req.params.id,
            getAuditContext(req),
            responseAbortSignal(res)
        );
        apiResponse.success(res, "File download authorized", result);
    }) satisfies RequestHandler,

    cancelUpload: (async (req, res) => {
        const user = getUser(res.locals.authenticatedUser);
        await fileService.cancelUpload(
            user.id,
            req.params.id,
            getAuditContext(req),
            responseAbortSignal(res)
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

const getAuditContext = (req: Parameters<RequestHandler>[0]): FileAuditContext => ({
    ...(req.ip && { ipAddress: req.ip }),
    ...(req.get("user-agent") && { userAgent: req.get("user-agent") }),
    ...(typeof req.id === "string" && { requestId: req.id }),
});

const responseAbortSignal = (
    res: Parameters<RequestHandler>[1]
): AbortSignal => {
    const controller = new AbortController();
    res.once("close", () => {
        if (!res.writableEnded) controller.abort();
    });
    return controller.signal;
};
