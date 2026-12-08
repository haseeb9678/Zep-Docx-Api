import { Router } from "express";

import { requireRestAuth } from "../../common/middleware/auth.middleware.js";
import { templateController } from "./template.controller.js";

export const templateRouter = Router();

templateRouter.use(requireRestAuth);

templateRouter.get("/", templateController.list);
templateRouter.post("/", templateController.create);
templateRouter.get("/:id", templateController.get);
templateRouter.patch("/:id", templateController.update);
templateRouter.delete("/:id", templateController.delete);
templateRouter.post("/:id/duplicate", templateController.duplicate);
templateRouter.post("/:id/validate", templateController.validate);
templateRouter.post("/:id/envelopes", templateController.createEnvelope);
