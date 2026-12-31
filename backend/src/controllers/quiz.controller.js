import {
  GeminiApiError,
  GeminiConfigError,
} from "../providers/gemini.provider.js";
import { QuizContextError } from "../services/quiz/contextSelection.service.js";
import { QuizGenerationError } from "../services/quiz/quizGeneration.service.js";
import { QuizServiceError, quizService } from "../services/quiz/quiz.service.js";
import {
  quizHistoryQuerySchema,
  quizResultQuerySchema,
} from "../validation/quiz.schema.js";

function requireUserId(req, res) {
  const userId = req.user?.id;
  if (typeof userId !== "string" || userId.trim() === "") {
    res.status(401).json({
      success: false,
      message: "Authentication required.",
    });
    return null;
  }
  return userId;
}

function handleKnownQuizError(res, error) {
  if (error instanceof GeminiConfigError) {
    return res.status(503).json({
      success: false,
      message: "AI quiz service is not configured right now.",
    });
  }
  if (error instanceof GeminiApiError) {
    if (error.code === "GEMINI_RATE_LIMITED" || error.statusCode === 429) {
      return res.status(429).json({
        success: false,
        message: "AI service is temporarily busy. Please try again shortly.",
      });
    }
    if (error.code === "GEMINI_TIMEOUT" || error.statusCode === 504) {
      return res.status(504).json({
        success: false,
        message: "Quiz generation timed out. Please try again.",
      });
    }
    return res.status(502).json({
      success: false,
      message: "AI quiz generation failed. Please try again.",
    });
  }
  if (
    error instanceof QuizServiceError ||
    error instanceof QuizGenerationError ||
    error instanceof QuizContextError
  ) {
    return res.status(error.statusCode || 400).json({
      success: false,
      code: error.code,
      message: error.message,
    });
  }
  return null;
}

/**
 * Create Express HTTP handlers for StudyHelp Quiz endpoints.
 * Reads `req.query` directly with Zod `.safeParse` for Express 5 compatibility.
 */
export function createQuizControllers({ quizSvc = quizService } = {}) {
  async function generateQuiz(req, res, next) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return undefined;

      const result = await quizSvc.generateAndSaveQuiz({
        userId,
        documentId: req.body.documentId,
        studySessionId: req.body.studySessionId ?? null,
        totalQuestions: req.body.totalQuestions,
        questionTypes: req.body.questionTypes,
        difficulty: req.body.difficulty,
      });

      return res.status(201).json({
        success: true,
        ...result,
      });
    } catch (error) {
      const handled = handleKnownQuizError(res, error);
      if (handled) return handled;
      return next(error);
    }
  }

  async function getQuiz(req, res, next) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return undefined;

      const quiz = await quizSvc.getQuizForUser({
        userId,
        quizId: req.params.quizId,
      });

      return res.status(200).json({
        success: true,
        quiz,
      });
    } catch (error) {
      const handled = handleKnownQuizError(res, error);
      if (handled) return handled;
      return next(error);
    }
  }

  async function submitQuiz(req, res, next) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return undefined;

      const outcome = await quizSvc.submitQuizAttempt({
        userId,
        quizId: req.params.quizId,
        answers: req.body.answers,
      });

      return res.status(outcome.duplicate ? 200 : 201).json({
        success: true,
        ...outcome,
      });
    } catch (error) {
      const handled = handleKnownQuizError(res, error);
      if (handled) return handled;
      return next(error);
    }
  }

  async function getQuizResult(req, res, next) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return undefined;

      const parsedQuery = quizResultQuerySchema.safeParse(req.query ?? {});
      if (!parsedQuery.success) {
        return res.status(400).json({
          success: false,
          message: parsedQuery.error.issues[0]?.message || "Invalid query parameters.",
        });
      }

      const result = await quizSvc.getQuizResult({
        userId,
        quizId: req.params.quizId,
        attemptId: parsedQuery.data.attemptId,
      });

      return res.status(200).json({
        success: true,
        ...result,
      });
    } catch (error) {
      const handled = handleKnownQuizError(res, error);
      if (handled) return handled;
      return next(error);
    }
  }

  async function getDocumentQuizHistory(req, res, next) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return undefined;

      const parsedQuery = quizHistoryQuerySchema.safeParse(req.query ?? {});
      if (!parsedQuery.success) {
        return res.status(400).json({
          success: false,
          message: parsedQuery.error.issues[0]?.message || "Invalid query parameters.",
        });
      }

      const history = await quizSvc.getDocumentQuizHistory({
        userId,
        documentId: req.params.documentId,
        studySessionId: parsedQuery.data.studySessionId ?? null,
      });

      return res.status(200).json({
        success: true,
        ...history,
      });
    } catch (error) {
      const handled = handleKnownQuizError(res, error);
      if (handled) return handled;
      return next(error);
    }
  }

  return {
    generateQuiz,
    getQuiz,
    submitQuiz,
    getQuizResult,
    getDocumentQuizHistory,
  };
}

export const {
  generateQuiz,
  getQuiz,
  submitQuiz,
  getQuizResult,
  getDocumentQuizHistory,
} = createQuizControllers();
