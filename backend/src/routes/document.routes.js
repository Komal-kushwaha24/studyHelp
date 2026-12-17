import { Router } from "express";
import {
  deleteDocument,
  getDocument,
  listDocuments,
  uploadDocument,
} from "../controllers/document.controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { uploadSinglePdf } from "../middleware/upload.js";
import { validateRequest } from "../middleware/validate.js";
import {
  documentIdParamSchema,
  uploadDocumentSchema,
} from "../validation/document.schema.js";

const router = Router();

// Every document endpoint requires a verified Bearer JWT; ownership is derived from req.user.id.
router.use(authenticate);

// Run uploadSinglePdf before validateRequest so multipart text fields are parsed into req.body first.
router.post(
  "/",
  uploadSinglePdf,
  validateRequest(uploadDocumentSchema),
  uploadDocument,
);

router.get("/", listDocuments);

router.get(
  "/:id",
  validateRequest(documentIdParamSchema, "params"),
  getDocument,
);

router.delete(
  "/:id",
  validateRequest(documentIdParamSchema, "params"),
  deleteDocument,
);

export default router;
