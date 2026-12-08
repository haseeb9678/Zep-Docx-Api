import { Router } from "express";

import { signingController } from "./signing.controller.js";

export const signingRouter = Router();

signingRouter.post("/exchange", signingController.exchange);
signingRouter.get("/context", signingController.context);
signingRouter.get("/fields", signingController.fields);
signingRouter.post("/consent", signingController.consent);
signingRouter.post("/signatures", signingController.signature);
signingRouter.patch("/fields/batch", signingController.fieldsBatch);
signingRouter.post("/validate", signingController.validate);
signingRouter.post("/submit", signingController.submit);
signingRouter.post("/approve", signingController.approve);
signingRouter.post("/decline", signingController.decline);
signingRouter.post("/session/end", signingController.end);
