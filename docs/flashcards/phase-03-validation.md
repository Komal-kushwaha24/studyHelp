# Phase 3: Flashcard Zod Validation & Generation Reliability

**Status:** Phase 3 Implemented & Unit-Tested (mocked Gemini SDK; awaiting approval for Phase 4)

---

## 1. Files Created & Modified

1. **Created [flashcard.schema.js](../../backend/src/validation/flashcard.schema.js):**
   - Strict Zod request/param schemas (`.strict()` rejects unexpected keys and any `difficulty` field):
     - `generateFlashcardsRequestSchema` (`documentId` UUID, `totalCards` in `10 | 15 | 20 | 30`)
     - `deckIdParamSchema` (`deckId` UUID)
     - `cardIdParamSchema` (`cardId` UUID)
     - `renameDeckSchema` (`title` trimmed `1–120` chars)
     - `updateFlashcardSchema` (`front` trimmed `1–1000` chars, `back` trimmed `1–2000` chars)
   - `validateGeneratedFlashcardsPayload(rawPayload, { totalCards, chunkMap, fallbackTitle })`:
     - Validates root/item `.strict()` shape (rejects unsupported fields such as `difficulty`).
     - Enforces exact `totalCards` count, non-empty `front`/`back`, valid `sourceChunkId` provenance in `chunkMap`, and normalized duplicate `front` stem detection within the same deck.
     - Maps symbolic `C1`..`Ck` labels to real PostgreSQL `sourceChunkId` UUIDs and `sourcePageStart`/`sourcePageEnd` snapshots.
2. **Updated [flashcardGeneration.service.js](../../backend/src/services/flashcards/flashcardGeneration.service.js):**
   - Wired `validateGeneratedFlashcardsPayload` into `generateFlashcards`.
   - Added bounded corrective retry (`DEFAULT_MAX_FLASHCARD_VALIDATION_RETRIES = 1`) for malformed JSON and validation failures, accumulating real nullable `usageMetadata` across attempts and reporting exact `retries`.
   - Throws `502` (`MALFORMED_FLASHCARD_JSON` or `INVALID_FLASHCARD_OUTPUT`) if output remains invalid after retries so unvalidated or partial decks are never saved.
3. **Created [flashcard-validation.test.js](../../backend/test/flashcard-validation.test.js):**
   - Tests all request/param/update schemas, valid & fallback-title payloads, count/blank/provenance/duplicate/difficulty rejections, bounded retry recovery with token summation, and stopping after `maxValidationRetries`.

---

## 2. Verification & Next Step

- **Next phase (Phase 4):** Implement full CRUD repository methods (`createDeckWithCards`, `listDecksForUser`, `findOwnedDeckWithCards`, `renameOwnedDeck`, `updateOwnedCard`, `deleteOwnedCard`, `deleteOwnedDeck`), `flashcard.service.js`, `flashcard.controller.js`, `flashcard.routes.js` (with `/cards/:cardId` before `/:deckId`), mount `/api/flashcards` in `server.js`, and add `flashcard-api.test.js`.
