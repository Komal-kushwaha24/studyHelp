# Phase 4: Flashcard Backend APIs, Repository, Service & CRUD

**Status:** Phase 4 Implemented & Unit-Tested (mocked PostgreSQL + Gemini; live Supabase execution requires applying the Phase 2 migration; awaiting approval for Phase 5)

---

## 1. Endpoints Implemented

All 7 endpoints are mounted under `/api/flashcards` in [server.js](../../backend/src/server.js) behind [authenticate](../../backend/src/middleware/authenticate.js) (`userId = req.user.id`). Card routes (`/cards/:cardId`) are mounted **before** `/:deckId` in [flashcard.routes.js](../../backend/src/routes/flashcard.routes.js) so Express never shadows card endpoints.

| Method | Endpoint | Middleware | Purpose |
|---|---|---|---|
| `POST` | `/api/flashcards/generate` | `authenticate`, `flashcardGenerateRateLimiter` (10 req/min/user), `validateRequest(generateFlashcardsRequestSchema)` | Generate & atomically save a deck + cards (`201`) |
| `GET` | `/api/flashcards` | `authenticate` | List user's saved decks with live `cardCount` & `documentTitle` (`200`) |
| `GET` | `/api/flashcards/:deckId` | `authenticate`, `validateRequest(deckIdParamSchema, "params")` | Return deck metadata & ordered cards (`card_index ASC`); supports empty decks (`200`) |
| `PATCH` | `/api/flashcards/:deckId` | `authenticate`, `deckIdParamSchema`, `renameDeckSchema` | Rename an owned deck (`200`) |
| `PATCH` | `/api/flashcards/cards/:cardId` | `authenticate`, `cardIdParamSchema`, `updateFlashcardSchema` | Edit `front`/`back` of an owned card via parent deck join (`200`) |
| `DELETE` | `/api/flashcards/cards/:cardId` | `authenticate`, `cardIdParamSchema` | Delete one owned card and return updated `cardCount` (`200`) |
| `DELETE` | `/api/flashcards/:deckId` | `authenticate`, `deckIdParamSchema` | Delete an owned deck; FK `ON DELETE CASCADE` removes all its cards (`200`) |

---

## 2. Security, Ownership & Transactions

- **SQL-level ownership enforcement:** Every query in [flashcard.repository.js](../../backend/src/repositories/flashcard.repository.js) filters by `user_id = $userId` directly in SQL (joining `public.flashcard_decks` for `PATCH /cards/:cardId` and `DELETE /cards/:cardId`). Missing or unowned resources return `404` (`DECK_NOT_FOUND` / `CARD_NOT_FOUND`).
- **Transaction safety:**
  - `createDeckWithCards` wraps deck + batch card inserts in `withTransaction` so any failure rolls back the deck completely (zero orphan decks).
  - `updateOwnedCard` and `deleteOwnedCard` update parent `flashcard_decks.updated_at` inside the same transaction and compute the live `cardCount` directly from `public.flashcards`.
- **Gap-tolerant ordering:** Deleting a card leaves remaining `card_index` values intact and ordered via `ORDER BY card_index ASC, id ASC`, avoiding `UNIQUE (deck_id, card_index)` collisions during deletes.
- **No difficulty fields / extra tables:** Every schema and response omits difficulty labels, review scheduling, and analytics.

---

## 3. Files Created & Modified

- **Modified:** [flashcard.repository.js](../../backend/src/repositories/flashcard.repository.js), [server.js](../../backend/src/server.js)
- **Created:** [flashcard.service.js](../../backend/src/services/flashcards/flashcard.service.js), [flashcard.controller.js](../../backend/src/controllers/flashcard.controller.js), [flashcard.routes.js](../../backend/src/routes/flashcard.routes.js), [flashcard-api.test.js](../../backend/test/flashcard-api.test.js)

---

## 4. Verification Scope

- Covered in [flashcard-api.test.js](../../backend/test/flashcard-api.test.js): `401` auth checks across all 7 routes, strict Zod validation (`400`), ownership isolation (`404`), document readiness (`409`), transactional generation + rollback (`500`), ordering, empty decks (`cardCount: 0, flashcards: []`), rename deck, edit/delete card with live `cardCount`, and cascade deck delete.
- Live PostgreSQL/Supabase testing requires applying [20261230122000_create_flashcard_tables.sql](../../supabase/migrations/20261230122000_create_flashcard_tables.sql) first.
