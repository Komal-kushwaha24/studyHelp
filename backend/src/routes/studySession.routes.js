import { Router } from "express";
import {
  attachDocumentToStudySession,
  createStudySession,
  deleteStudySession,
  detachDocumentFromStudySession,
  getDashboardStats,
  getStudySession,
  listStudySessions,
  updateStudySession,
} from "../controllers/studySession.controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { validateRequest } from "../middleware/validate.js";
import {
  attachStudySessionDocumentSchema,
  createStudySessionSchema,
  studySessionDocumentParamsSchema,
  studySessionIdParamSchema,
  updateStudySessionSchema,
} from "../validation/studySession.schema.js";

const router = Router();

// Every study-session route requires an authenticated user; ownership uses req.user.id.
router.use(authenticate);

router.get("/", listStudySessions);

// Mount /stats before /:id so Express never treats "stats" as a session UUID.
router.get("/stats", getDashboardStats);

router.post(
  "/",
  validateRequest(createStudySessionSchema),
  createStudySession,
);

router.get(
  "/:id",
  validateRequest(studySessionIdParamSchema, "params"),
  getStudySession,
);

router.patch(
  "/:id",
  validateRequest(studySessionIdParamSchema, "params"),
  validateRequest(updateStudySessionSchema),
  updateStudySession,
);

router.delete(
  "/:id",
  validateRequest(studySessionIdParamSchema, "params"),
  deleteStudySession,
);

router.post(
  "/:id/documents",
  validateRequest(studySessionIdParamSchema, "params"),
  validateRequest(attachStudySessionDocumentSchema),
  attachDocumentToStudySession,
);

router.delete(
  "/:id/documents/:documentId",
  validateRequest(studySessionDocumentParamsSchema, "params"),
  detachDocumentFromStudySession,
);

export default router;
