import { Router } from "express";
import { requireRestUserWorkspace } from "../../common/middleware/auth.middleware.js";
import { documentController } from "../documents/document.controller.js";
import { recipientController } from "../recipients/recipient.controller.js";
import { envelopeController } from "./envelope.controller.js";
import { fieldController } from "../fields/field.controller.js";
import { revisionController } from "../revisions/revision.controller.js";
import { envelopeTemplateController } from "./envelope-template.controller.js";
import { finalizationController } from "../finalization/finalization.controller.js";

export const envelopeRouter = Router();

envelopeRouter.use(requireRestUserWorkspace);

envelopeRouter.get("/:id/revisions/:revisionId/finalization", finalizationController.status);
envelopeRouter.get("/:id/revisions/:revisionId/artifacts", finalizationController.artifacts);
envelopeRouter.get("/:id/revisions/:revisionId/signed-document", finalizationController.signedDownload);
envelopeRouter.get("/:id/revisions/:revisionId/audit-certificate", finalizationController.certificateDownload);
envelopeRouter.post("/:id/revisions/:revisionId/finalization/retry", finalizationController.retry);
envelopeRouter.post("/:id/save-as-template", envelopeTemplateController.saveAsTemplate);
envelopeRouter.post("/:id/validate", revisionController.validate);
envelopeRouter.post("/:id/send", revisionController.send);
envelopeRouter.post("/:id/reissue", revisionController.reissue);
envelopeRouter.get("/:id/revisions", revisionController.list);
envelopeRouter.get("/:id/revisions/:revisionId", revisionController.get);
envelopeRouter.post("/:id/recipients/:recipientId/resend", revisionController.resend);
envelopeRouter.post("/:id/void", revisionController.void);

envelopeRouter.get("/:id/fields", fieldController.list);
envelopeRouter.post("/:id/fields", fieldController.add);
envelopeRouter.put("/:id/fields/batch", fieldController.saveBatch);
envelopeRouter.get("/:id/fields/:fieldId", fieldController.get);
envelopeRouter.patch("/:id/fields/:fieldId", fieldController.update);
envelopeRouter.delete("/:id/fields/:fieldId", fieldController.remove);

envelopeRouter.post("/:id/document", documentController.add);
envelopeRouter.get("/:id/document", documentController.get);
envelopeRouter.patch("/:id/document", documentController.update);
envelopeRouter.post("/:id/document/replace", documentController.replace);
envelopeRouter.delete("/:id/document", documentController.remove);

envelopeRouter.post("/:id/recipients", recipientController.add);
envelopeRouter.get("/:id/recipients", recipientController.list);
envelopeRouter.patch("/:id/recipients/order", recipientController.updateSigningOrder);
envelopeRouter.get("/:id/recipients/:recipientId", recipientController.get);
envelopeRouter.patch("/:id/recipients/:recipientId", recipientController.update);
envelopeRouter.delete("/:id/recipients/:recipientId", recipientController.remove);

envelopeRouter.post("/", envelopeController.create);
envelopeRouter.get("/", envelopeController.list);
envelopeRouter.get("/:id", envelopeController.get);
envelopeRouter.patch("/:id", envelopeController.update);
envelopeRouter.delete("/:id", envelopeController.delete);
