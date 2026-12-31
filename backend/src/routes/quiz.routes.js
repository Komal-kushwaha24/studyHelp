import { Router } from "express";
import {
  generateQuiz,
  getQuiz,
  getQuizResult,
  submitQuiz,
} from "../controllers/quiz.controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { createRateLimiter } from "../middleware/rateLimit.js";
import { validateRequest } from "../middleware/validate.js";
import {
  generateQuizRequestSchema,
  quizIdParamSchema,
  submitQuizAnswersSchema,
} from "../validation/quiz.schema.js";

const router = Router();

// Protect Gemini quiz generation quota per authenticated user.
const quizGenerateRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 10,
  message: "Too many quiz generation requests. Please wait a minute and try again.",
  keyGenerator: (req) => req.user?.id || req.ip || "unknown",
});

// All quiz endpoints require a verified Bearer JWT; ownership comes from req.user.id.
router.use(authenticate);

router.post(
  "/generate",
  quizGenerateRateLimiter,
  validateRequest(generateQuizRequestSchema),
  generateQuiz,
);

router.get(
  "/:quizId",
  validateRequest(quizIdParamSchema, "params"),
  getQuiz,
);

router.post(
  "/:quizId/submit",
  validateRequest(quizIdParamSchema, "params"),
  validateRequest(submitQuizAnswersSchema),
  submitQuiz,
);

router.get(
  "/:quizId/result",
  validateRequest(quizIdParamSchema, "params"),
  getQuizResult,
);

export default router;
