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
  generateNotes,
  getNotes,
  updateNotes,
} from "../controllers/notes.controller.js";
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
import {
  generateNotesBodySchema,
  updateNotesBodySchema,
  updateNotesParamSchema,
} from "../validation/notes.schema.js";
import { documentIdParamForQuizSchema } from "../validation/quiz.schema.js";

const router = Router();

// Protect Gemini embedding quota per authenticated user on ingestion triggers.
const ingestionRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 15,
  message: "Too many document processing requests. Please wait a minute and try again.",
  keyGenerator: (req) => req.user?.id || req.ip || "unknown",
});

// Protect Gemini generation quota per authenticated user on chapter notes generation.
const notesGenerateRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 12,
  message: "Too many AI Notes generation requests. Please wait a minute and try again.",
  keyGenerator: (req) => req.user?.id || req.ip || "unknown",
});

// Protect memoryStorage PDF upload capacity and Supabase Storage quota per user.
const uploadRateLimiter = createRateLimiter({
  windowMs: 15 * 60_000,
  maxRequests: 20,
  message: "Too many PDF upload requests. Please wait and try again.",
  keyGenerator: (req) => req.user?.id || req.ip || "unknown",
});

// Every document endpoint requires a verified Bearer JWT; ownership is derived from req.user.id.
router.use(authenticate);

// Run uploadSinglePdf before validateRequest so multipart text fields are parsed into req.body first.
router.post(
  "/",
  uploadRateLimiter,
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
  "/:id/notes",
  validateRequest(documentIdParamSchema, "params"),
  getNotes,
);

router.post(
  "/:id/notes/generate",
  notesGenerateRateLimiter,
  validateRequest(documentIdParamSchema, "params"),
  validateRequest(generateNotesBodySchema),
  generateNotes,
);

router.patch(
  "/:id/notes/:chapterKey",
  validateRequest(updateNotesParamSchema, "params"),
  validateRequest(updateNotesBodySchema),
  updateNotes,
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
