import { Router } from "express";
import { requireRestAuth } from "../../common/middleware/auth.middleware.js";
import { apiResponse } from "../../common/utils/api-response.js";
import { adminService } from "./admin.service.js";
import { adminAuditService } from "./admin-audit.service.js";

export const adminRouter = Router();
adminRouter.use((_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
});
adminRouter.use(requireRestAuth);

adminRouter.get("/access", (_req, res) => {
    apiResponse.success(res, "Administrator access verified", adminService.access(res.locals.authenticatedUser));
});
adminRouter.get("/users", async (req, res) => {
    apiResponse.success(res, "Users retrieved", await adminService.users(res.locals.authenticatedUser, req.query));
});
adminRouter.get("/users/:userId", async (req, res) => {
    apiResponse.success(res, "User retrieved", await adminService.user(res.locals.authenticatedUser, req.params.userId));
});
adminRouter.get("/users/:userId/sessions", async (req, res) => {
    apiResponse.success(res, "Sessions retrieved", await adminService.sessions(res.locals.authenticatedUser, req.query, req.params.userId));
});
adminRouter.get("/users/:userId/auth-identities", async (req, res) => {
    apiResponse.success(res, "Authentication identities retrieved", await adminService.identities(res.locals.authenticatedUser, req.params.userId, req.query));
});
adminRouter.get("/sessions", async (req, res) => {
    apiResponse.success(res, "Sessions retrieved", await adminService.sessions(res.locals.authenticatedUser, req.query));
});
adminRouter.get("/activity", async (req, res) => {
    const { userId, ...page } = req.query;
    apiResponse.success(res, "Administrative activity retrieved", await adminService.activity(res.locals.authenticatedUser, page, userId));
});
adminRouter.get("/users/:userId/activity", async (req, res) => {
    apiResponse.success(res, "User activity retrieved", await adminAuditService.list(res.locals.authenticatedUser, req.query, req.params.userId));
});
adminRouter.get("/users/:userId/activity/summary", async (req, res) => {
    apiResponse.success(res, "User activity summary retrieved", await adminAuditService.summary(res.locals.authenticatedUser, req.params.userId, req.query));
});
adminRouter.get("/audit-logs", async (req, res) => {
    const { userId, ...filters } = req.query;
    apiResponse.success(res, "Audit history retrieved", await adminAuditService.list(res.locals.authenticatedUser, filters, userId));
});
