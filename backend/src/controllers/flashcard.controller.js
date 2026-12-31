import {
  GeminiApiError,
  GeminiConfigError,
} from "../providers/gemini.provider.js";
import { FlashcardGenerationError } from "../services/flashcards/flashcardGeneration.service.js";
import {
  FlashcardServiceError,
  flashcardService,
} from "../services/flashcards/flashcard.service.js";
import { listFlashcardsQuerySchema } from "../validation/flashcard.schema.js";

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

function handleKnownFlashcardError(res, error) {
  if (error instanceof GeminiConfigError) {
    return res.status(503).json({
      success: false,
      message: "AI flashcard service is not configured right now.",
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
        message: "Flashcard generation timed out. Please try again.",
      });
    }
    return res.status(502).json({
      success: false,
      message: "AI flashcard generation failed. Please try again.",
    });
  }
  if (
    error instanceof FlashcardServiceError ||
    error instanceof FlashcardGenerationError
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
 * Create Express HTTP handlers for all StudyHelp Flashcards endpoints.
 */
export function createFlashcardControllers({ flashcardSvc = flashcardService } = {}) {
  async function generateFlashcards(req, res, next) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return undefined;

      const result = await flashcardSvc.generateAndSaveDeck({
        userId,
        documentId: req.body.documentId,
        studySessionId: req.body.studySessionId ?? null,
        totalCards: req.body.totalCards,
      });

      return res.status(201).json({
        success: true,
        ...result,
      });
    } catch (error) {
      const handled = handleKnownFlashcardError(res, error);
      if (handled) return handled;
      return next(error);
    }
  }

  async function listDecks(req, res, next) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return undefined;

      const parsedQuery = listFlashcardsQuerySchema.safeParse(req.query ?? {});
      if (!parsedQuery.success) {
        return res.status(400).json({
          success: false,
          message: parsedQuery.error.issues[0]?.message || "Invalid query parameters.",
        });
      }

      const result = await flashcardSvc.listUserDecks({
        userId,
        studySessionId: parsedQuery.data.studySessionId ?? null,
      });
      return res.status(200).json({
        success: true,
        ...result,
      });
    } catch (error) {
      const handled = handleKnownFlashcardError(res, error);
      if (handled) return handled;
      return next(error);
    }
  }

  async function getDeck(req, res, next) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return undefined;

      const result = await flashcardSvc.getDeckForUser({
        userId,
        deckId: req.params.deckId,
      });
      return res.status(200).json({
        success: true,
        ...result,
      });
    } catch (error) {
      const handled = handleKnownFlashcardError(res, error);
      if (handled) return handled;
      return next(error);
    }
  }

  async function renameDeck(req, res, next) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return undefined;

      const result = await flashcardSvc.renameDeck({
        userId,
        deckId: req.params.deckId,
        title: req.body.title,
      });
      return res.status(200).json({
        success: true,
        ...result,
      });
    } catch (error) {
      const handled = handleKnownFlashcardError(res, error);
      if (handled) return handled;
      return next(error);
    }
  }

  async function updateCard(req, res, next) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return undefined;

      const result = await flashcardSvc.updateCard({
        userId,
        cardId: req.params.cardId,
        front: req.body.front,
        back: req.body.back,
      });
      return res.status(200).json({
        success: true,
        ...result,
      });
    } catch (error) {
      const handled = handleKnownFlashcardError(res, error);
      if (handled) return handled;
      return next(error);
    }
  }

  async function deleteCard(req, res, next) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return undefined;

      const result = await flashcardSvc.deleteCard({
        userId,
        cardId: req.params.cardId,
      });
      return res.status(200).json({
        success: true,
        ...result,
      });
    } catch (error) {
      const handled = handleKnownFlashcardError(res, error);
      if (handled) return handled;
      return next(error);
    }
  }

  async function deleteDeck(req, res, next) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return undefined;

      const result = await flashcardSvc.deleteDeck({
        userId,
        deckId: req.params.deckId,
      });
      return res.status(200).json({
        success: true,
        ...result,
      });
    } catch (error) {
      const handled = handleKnownFlashcardError(res, error);
      if (handled) return handled;
      return next(error);
    }
  }

  return {
    generateFlashcards,
    listDecks,
    getDeck,
    renameDeck,
    updateCard,
    deleteCard,
    deleteDeck,
  };
}

export const {
  generateFlashcards,
  listDecks,
  getDeck,
  renameDeck,
  updateCard,
  deleteCard,
  deleteDeck,
} = createFlashcardControllers();
