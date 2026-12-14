import { Router } from "express";
import { requireRestUserWorkspace } from "../../common/middleware/auth.middleware.js";
import { apiResponse } from "../../common/utils/api-response.js";
import { contactService } from "./contact.service.js";

export const contactRouter = Router();
contactRouter.use(requireRestUserWorkspace);
contactRouter.get("/", async (req, res) => {
    apiResponse.success(res, "Contacts retrieved", await contactService.list(res.locals.authenticatedUser.id, req.query));
});
contactRouter.get("/:id", async (req, res) => {
    apiResponse.success(res, "Contact retrieved", await contactService.get(res.locals.authenticatedUser.id, req.params.id));
});
contactRouter.post("/", async (req, res) => {
    apiResponse.success(res, "Contact created", await contactService.create(res.locals.authenticatedUser.id, req.body), 201);
});
contactRouter.patch("/:id", async (req, res) => {
    apiResponse.success(res, "Contact updated", await contactService.update(res.locals.authenticatedUser.id, req.params.id, req.body));
});
contactRouter.delete("/:id", async (req, res) => {
    await contactService.remove(res.locals.authenticatedUser.id, req.params.id);
    apiResponse.noContent(res);
});
