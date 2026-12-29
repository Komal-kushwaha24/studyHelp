import { Router } from "express";
import {
  deleteDocument,
  getDocument,
  getDocumentFile,
  listDocuments,
  updateDocument,
  uploadDocument,
} from "../controllers/document.controller.js";
import {
  getDocumentStatus,
  processDocument,
  reprocessDocument,
  retryDocument,
} from "../controllers/ragIngestion.controller.js";
import { getDocumentQuizHistory } from "../controllers/quiz.controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { createRateLimiter } from "../middleware/rateLimit.js";
import { uploadSinglePdf } from "../middleware/upload.js";
import { validateRequest } from "../middleware/validate.js";
import {
  documentIdParamSchema,
  updateDocumentSchema,
  uploadDocumentSchema,
} from "../validation/document.schema.js";
import { documentIdParamForQuizSchema } from "../validation/quiz.schema.js";

const router = Router();

// Protect Gemini embedding quota per authenticated user on ingestion triggers.
const ingestionRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 15,
  message: "Too many document processing requests. Please wait a minute and try again.",
  keyGenerator: (req) => req.user?.id || req.ip || "unknown",
});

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

// Register specific /:id/* routes before generic /:id routes for clarity.
router.get(
  "/:id/file",
  validateRequest(documentIdParamSchema, "params"),
  getDocumentFile,
);

router.get(
  "/:id/status",
  validateRequest(documentIdParamSchema, "params"),
  getDocumentStatus,
);

router.post(
  "/:id/process",
  ingestionRateLimiter,
  validateRequest(documentIdParamSchema, "params"),
  processDocument,
);

router.post(
  "/:id/retry",
  ingestionRateLimiter,
  validateRequest(documentIdParamSchema, "params"),
  retryDocument,
);

router.post(
  "/:id/reprocess",
  ingestionRateLimiter,
  validateRequest(documentIdParamSchema, "params"),
  reprocessDocument,
);

router.get(
  "/:documentId/quiz-history",
  validateRequest(documentIdParamForQuizSchema, "params"),
  getDocumentQuizHistory,
);

router.get(
  "/:id",
  validateRequest(documentIdParamSchema, "params"),
  getDocument,
);

router.patch(
  "/:id",
  validateRequest(documentIdParamSchema, "params"),
  validateRequest(updateDocumentSchema),
  updateDocument,
);

router.delete(
  "/:id",
  validateRequest(documentIdParamSchema, "params"),
  deleteDocument,
);

export default router;
