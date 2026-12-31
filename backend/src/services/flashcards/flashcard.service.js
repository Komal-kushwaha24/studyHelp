import { createInFlightGuard } from "../ai/helpers.js";
import { flashcardRepository } from "../../repositories/flashcard.repository.js";
import { flashcardGenerationService } from "./flashcardGeneration.service.js";

export class FlashcardServiceError extends Error {
  constructor(message, { code = "FLASHCARD_ERROR", statusCode = 400 } = {}) {
    super(message);
    this.name = "FlashcardServiceError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

/**
 * Create the Flashcards application service coordinating document-grounded
 * generation, atomic PostgreSQL persistence, ownership checks, and CRUD.
 */
export function createFlashcardService({
  flashcardRepo = flashcardRepository,
  generationSvc = flashcardGenerationService,
  inFlightGuard = createInFlightGuard(),
} = {}) {
  async function generateAndSaveDeck({
    userId,
    documentId,
    studySessionId = null,
    totalCards,
  }) {
    const guardKey = `${userId}:${documentId}:flashcards`;
    if (!inFlightGuard.tryAcquire(guardKey)) {
      throw new FlashcardServiceError(
        "Flashcard generation is already in progress for this document. Please wait.",
        { code: "FLASHCARD_GENERATION_IN_PROGRESS", statusCode: 409 },
      );
    }

    try {
      if (studySessionId) {
        const session = await flashcardRepo.findOwnedStudySession({
          userId,
          studySessionId,
        });
        if (!session) {
          throw new FlashcardServiceError("Study session not found.", {
            code: "STUDY_SESSION_NOT_FOUND",
            statusCode: 404,
          });
        }
        const linked = await flashcardRepo.isDocumentInStudySession({
          studySessionId,
          documentId,
        });
        if (!linked) {
          throw new FlashcardServiceError(
            "Selected document is not linked to this study session.",
            { code: "DOCUMENT_NOT_IN_SESSION", statusCode: 400 },
          );
        }
      }

      const generated = await generationSvc.generateFlashcardsFromDocument({
        userId,
        documentId,
        totalCards,
      });

      const persisted = await flashcardRepo.createDeckWithCards({
        userId,
        documentId,
        studySessionId: studySessionId ?? null,
        sourceIngestionId: generated.sourceIngestionId ?? null,
        title: generated.title,
        flashcards: generated.flashcards,
      });

      return {
        deckId: persisted.deck.id,
        deck: {
          ...persisted.deck,
          documentTitle: generated.document.title,
        },
        flashcards: persisted.flashcards,
      };
    } finally {
      inFlightGuard.release(guardKey);
    }
  }

  async function listUserDecks({ userId, studySessionId = null }) {
    if (studySessionId) {
      const session = await flashcardRepo.findOwnedStudySession({
        userId,
        studySessionId,
      });
      if (!session) {
        throw new FlashcardServiceError("Study session not found.", {
          code: "STUDY_SESSION_NOT_FOUND",
          statusCode: 404,
        });
      }
    }

    const decks = await flashcardRepo.listDecksForUser({
      userId,
      studySessionId: studySessionId ?? null,
    });
    return { decks };
  }

  async function getDeckForUser({ userId, deckId }) {
    const record = await flashcardRepo.findOwnedDeckWithCards({ userId, deckId });
    if (!record) {
      throw new FlashcardServiceError("Flashcard deck not found.", {
        code: "DECK_NOT_FOUND",
        statusCode: 404,
      });
    }
    return record;
  }

  async function renameDeck({ userId, deckId, title }) {
    const updated = await flashcardRepo.renameOwnedDeck({ userId, deckId, title });
    if (!updated) {
      throw new FlashcardServiceError("Flashcard deck not found.", {
        code: "DECK_NOT_FOUND",
        statusCode: 404,
      });
    }
    return { deck: updated };
  }

  async function updateCard({ userId, cardId, front, back }) {
    const updated = await flashcardRepo.updateOwnedCard({
      userId,
      cardId,
      front,
      back,
    });
    if (!updated) {
      throw new FlashcardServiceError("Flashcard not found.", {
        code: "CARD_NOT_FOUND",
        statusCode: 404,
      });
    }
    return { card: updated };
  }

  async function deleteCard({ userId, cardId }) {
    const deleted = await flashcardRepo.deleteOwnedCard({ userId, cardId });
    if (!deleted) {
      throw new FlashcardServiceError("Flashcard not found.", {
        code: "CARD_NOT_FOUND",
        statusCode: 404,
      });
    }
    return deleted;
  }

  async function deleteDeck({ userId, deckId }) {
    const deleted = await flashcardRepo.deleteOwnedDeck({ userId, deckId });
    if (!deleted) {
      throw new FlashcardServiceError("Flashcard deck not found.", {
        code: "DECK_NOT_FOUND",
        statusCode: 404,
      });
    }
    return deleted;
  }

  return {
    generateAndSaveDeck,
    listUserDecks,
    getDeckForUser,
    renameDeck,
    updateCard,
    deleteCard,
    deleteDeck,
  };
}

export const flashcardService = createFlashcardService();
