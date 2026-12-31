# StudyHelp — Flashcards Architecture & Complete Flow

This document summarizes the complete end-to-end architecture of the **StudyHelp Flashcards** feature across PostgreSQL, Express, the shared RAG pipeline, Gemini structured JSON generation, and React.

For project-wide issues and resolutions, see [Central Troubleshooting Documentation](../troubleshooting.md).

---

## 1. End-to-End Flow

```mermaid
flowchart TD
    UI["Flashcards Hub & Study UI (flashcards-page.jsx / flashcard-study.jsx)"] -->|"authFetch /api/flashcards/*"| Express["Express Server (server.js)"]
    Express -->|"Bearer JWT"| Auth["authenticate Middleware"]
    Auth -->|"Rate limit + Zod .strict()"| Ctrl["flashcard.controller.js"]
    Ctrl --> Svc["flashcard.service.js"]
    Svc --> Gen["flashcardGeneration.service.js"]

    Gen -->|"Ownership + status='ready'"| DocRepo["document.repository.js"]
    Gen -->|"active_ingestion_id chunks"| Repo["flashcard.repository.js"]
    Repo -->|"Ordered chunks"| Context["contextSelection.service.js (Section/Page Round-Robin)"]
    Context -->|"<= FLASHCARD_CONTEXT_TOKEN_BUDGET (4500) + C1..Ck"| Gemini["gemini.provider.js (generateStructuredJson)"]
    Gemini -->|"JSON + usageMetadata"| ZodVal["flashcard.schema.js"]
    ZodVal -->|"Invalid? Max 1 retry"| Gemini
    ZodVal -->|"Validated + Ck -> UUID"| Tx["flashcard.repository.js (withTransaction)"]
    Tx -->|"HTTP 201 { deckId, deck, flashcards }"| UI

    UI -->|"GET /api/flashcards"| List["Saved Decks + live cardCount"]
    UI -->|"GET /api/flashcards/:deckId"| Study["Flip Study + Client Shuffle"]
    UI -->|"PATCH /:deckId / /cards/:cardId"| Edit["Rename Deck / Edit Card"]
    UI -->|"DELETE /cards/:cardId / /:deckId"| Del["Delete Card / Cascade Delete Deck"]
```

---

## 2. Source File Map

| Layer | Files | Responsibility |
|---|---|---|
| **Database** | [20261230122000_create_flashcard_tables.sql](../../supabase/migrations/20261230122000_create_flashcard_tables.sql) | Two tables (`flashcard_decks`, `flashcards`), composite ownership FK, `ON DELETE SET NULL` + page snapshot, RLS, indexes |
| **Validation** | [flashcard.schema.js](../../backend/src/validation/flashcard.schema.js) | `FLASHCARD_COUNTS` (`10, 15, 20, 30`), `.strict()` request/param/update schemas, duplicate-stem & provenance checks, no `difficulty` |
| **Generation** | [flashcardGeneration.service.js](../../backend/src/services/flashcards/flashcardGeneration.service.js) | Reuses `document.repository.js`, `contextSelection.service.js`, and `gemini.provider.js`; minimal `thinkingConfig`, bounded retry, nullable telemetry |
| **Repository** | [flashcard.repository.js](../../backend/src/repositories/flashcard.repository.js) | Active-ingestion chunk read, transactional deck+card creation, SQL ownership checks on all CRUD |
| **API Layer** | [flashcard.service.js](../../backend/src/services/flashcards/flashcard.service.js), [flashcard.controller.js](../../backend/src/controllers/flashcard.controller.js), [flashcard.routes.js](../../backend/src/routes/flashcard.routes.js), [server.js](../../backend/src/server.js) | 7 authenticated endpoints, rate limiter (`10 req/min/user`), `/cards/:cardId` mounted before `/:deckId` |
| **Frontend** | [flashcard-api.js](../../frontend/src/lib/flashcard-api.js), [flashcards-page.jsx](../../frontend/src/components/notewise/flashcards-page.jsx), [flashcard-study.jsx](../../frontend/src/components/notewise/flashcard-study.jsx) | Fetch wrappers, non-mutating shuffle, two-column Create/Library studio, flip-card study, edit/delete modals |
| **Tests** | [flashcard-generation.test.js](../../backend/test/flashcard-generation.test.js), [flashcard-validation.test.js](../../backend/test/flashcard-validation.test.js), [flashcard-api.test.js](../../backend/test/flashcard-api.test.js), [flashcard-api.test.js (frontend)](../../frontend/test/flashcard-api.test.js) | Generation, validation, retry, CRUD, rollback, auth, isolation, and frontend API client tests |

---

## 3. Phase Documentation Index

- [Phase 1: Architecture & Implementation Plan](phase-01-architecture.md)
- [Phase 2: Database Migration & Gemini Generation](phase-02-database-and-generation.md)
- [Phase 3: Zod Validation & Reliability](phase-03-validation.md)
- [Phase 4: Backend APIs & CRUD](phase-04-backend-api.md)
- [Phase 5: Frontend Integration & Study UI](phase-05-frontend-integration.md)
- [Phase 6: Verification & Interview Preparation](phase-06-verification.md)
