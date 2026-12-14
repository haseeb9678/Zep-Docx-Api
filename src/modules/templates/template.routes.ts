import { Router } from "express";

import { requireRestUserWorkspace } from "../../common/middleware/auth.middleware.js";
import { apiResponse } from "../../common/utils/api-response.js";
import { templateService } from "./template.service.js";
import { templateController } from "./template.controller.js";

export const templateRouter = Router();

templateRouter.use(requireRestUserWorkspace);

templateRouter.get("/", templateController.list);
templateRouter.post("/", templateController.create);
templateRouter.get("/:id/preparation", async (req, res) => {
    apiResponse.success(res, "Template preparation retrieved",
        await templateService.preparation(res.locals.authenticatedUser.id, req.params.id));
});
templateRouter.put("/:id/document", async (req, res) => {
    apiResponse.success(res, "Template document attached",
        await templateService.attachDocument(res.locals.authenticatedUser.id, req.params.id, req.body));
});
templateRouter.post("/:id/recipients", async (req, res) => {
    apiResponse.success(res, "Placeholder created",
        await templateService.addRecipient(res.locals.authenticatedUser.id, req.params.id, req.body), 201);
});
templateRouter.put("/:id/recipients/order", async (req, res) => {
    apiResponse.success(res, "Placeholder order saved",
        await templateService.reorderRecipients(res.locals.authenticatedUser.id, req.params.id, req.body));
});
templateRouter.patch("/:id/recipients/:recipientId", async (req, res) => {
    apiResponse.success(res, "Placeholder updated",
        await templateService.updateRecipient(res.locals.authenticatedUser.id, req.params.id, req.params.recipientId, req.body));
});
templateRouter.delete("/:id/recipients/:recipientId", async (req, res) => {
    await templateService.removeRecipient(res.locals.authenticatedUser.id, req.params.id, req.params.recipientId, req.body);
    apiResponse.noContent(res);
});
templateRouter.post("/:id/fields/batch", async (req, res) => {
    apiResponse.success(res, "Template fields saved",
        await templateService.saveFields(res.locals.authenticatedUser.id, req.params.id, req.body, req.get("Idempotency-Key")));
});
templateRouter.get("/:id", templateController.get);
templateRouter.patch("/:id", templateController.update);
templateRouter.delete("/:id", templateController.delete);
templateRouter.post("/:id/duplicate", templateController.duplicate);
templateRouter.post("/:id/validate", templateController.validate);
templateRouter.post("/:id/envelopes", templateController.createEnvelope);
