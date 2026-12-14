import { Router } from "express";
import { requireRestUserWorkspace } from "../../common/middleware/auth.middleware.js";
import { fileController } from "./file.controller.js";

export const fileRouter = Router();

fileRouter.use(requireRestUserWorkspace);
fileRouter.post("/uploads", fileController.requestUpload);
fileRouter.post("/:id/confirm", fileController.confirmUpload);
fileRouter.get("/:id", fileController.getAsset);
fileRouter.post("/:id/download", fileController.requestDownload);
fileRouter.delete("/:id/upload", fileController.cancelUpload);
