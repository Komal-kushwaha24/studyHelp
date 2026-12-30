import { Router } from "express";
import {
  deleteCard,
  deleteDeck,
  generateFlashcards,
  getDeck,
  listDecks,
  renameDeck,
  updateCard,
} from "../controllers/flashcard.controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { createRateLimiter } from "../middleware/rateLimit.js";
import { validateRequest } from "../middleware/validate.js";
import {
  cardIdParamSchema,
  deckIdParamSchema,
  generateFlashcardsRequestSchema,
  renameDeckSchema,
  updateFlashcardSchema,
} from "../validation/flashcard.schema.js";

const router = Router();

// Protect Gemini flashcard generation quota per authenticated user.
const flashcardGenerateRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 10,
  message:
    "Too many flashcard generation requests. Please wait a minute and try again.",
  keyGenerator: (req) => req.user?.id || req.ip || "unknown",
});

// All flashcard endpoints require a verified Bearer JWT; ownership comes from req.user.id.
router.use(authenticate);

router.post(
  "/generate",
  flashcardGenerateRateLimiter,
  validateRequest(generateFlashcardsRequestSchema),
  generateFlashcards,
);

router.get("/", listDecks);

// Mount /cards/:cardId before /:deckId so Express never shadows card routes.
router.patch(
  "/cards/:cardId",
  validateRequest(cardIdParamSchema, "params"),
  validateRequest(updateFlashcardSchema),
  updateCard,
);

router.delete(
  "/cards/:cardId",
  validateRequest(cardIdParamSchema, "params"),
  deleteCard,
);

router.get(
  "/:deckId",
  validateRequest(deckIdParamSchema, "params"),
  getDeck,
);

router.patch(
  "/:deckId",
  validateRequest(deckIdParamSchema, "params"),
  validateRequest(renameDeckSchema),
  renameDeck,
);

router.delete(
  "/:deckId",
  validateRequest(deckIdParamSchema, "params"),
  deleteDeck,
);

export default router;
