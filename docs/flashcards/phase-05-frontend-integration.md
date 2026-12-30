# Phase 5: Flashcards Frontend Integration & Study Interface

**Status:** Phase 5 Implemented & Verified (ESLint + Vite production build + API client unit tests pass; live full-stack browser run pending Supabase migration & running backend; awaiting approval for Phase 6)

---

## 1. Files Created & Modified

1. **Created [flashcard-api.js](../../frontend/src/lib/flashcard-api.js):**
   - Reuses `authFetch` and relative `/api/flashcards` routes with zero separate token storage.
   - Exports `FLASHCARD_COUNTS = [10, 15, 20, 30]`, `DEFAULT_FLASHCARD_COUNT = 10`, `formatFlashcardApiError` (`401`, `404`, `409`, `422`, `429`, `502`/`503`/`504`), `formatFlashcardDate`, non-mutating Fisher-Yates `shuffleCards`, and wrappers for all 7 Phase 4 backend endpoints.
2. **Created [flashcard-study.jsx](../../frontend/src/components/notewise/flashcard-study.jsx):**
   - Single-card interactive study view (`/flashcards/:deckId`) reusing StudyHelp's `.flip-card` / `.flip-card.flipped` styling.
   - Supports click-to-flip (`front` ↔ `back`), `Previous` / `Next` navigation, progress bar, client-side `Shuffle`, deck rename modal, card edit modal (`front`/`back`), destructive delete confirmation modals for cards and decks, empty-deck state, source page citation badge, and completion screen with **Study Again**.
3. **Updated [flashcards-page.jsx](../../frontend/src/components/notewise/flashcards-page.jsx):**
   - Clean two-column `FlashcardsHub` (shared by `FlashcardsPage` and `CourseFlashcardsTab`):
     - Left: **Create Deck** (ready PDFs from `useDocuments()`, pill selector `10 / 15 / 20 / 30`, no difficulty controls, request-locked loading & error recovery, redirects to `/flashcards/:deckId` on success).
     - Right: **Saved Decks** library (`GET /api/flashcards`) showing title, source PDF name, live `cardCount`, creation date, `Study` link, and confirmed `Delete` action.
   - `FlashcardStudyRoute` mounts `<FlashcardStudy key={decodedId} deckId={decodedId} />`.
4. **Created [flashcard-api.test.js](../../frontend/test/flashcard-api.test.js):**
   - Unit tests for constants, non-mutating `shuffleCards`, HTTP error mapping, and all 7 API endpoint calls against mocked `authFetch`.

---

## 2. Design & Security Notes

- **Zero mock data or difficulty controls:** Only backend-persisted decks and cards are rendered; no `difficulty` UI exists anywhere in Flashcards.
- **Confirmation before destructive actions:** Deleting a card or deck requires confirming inside a `<Modal>`.
- **Clean, minimal UI:** Reuses StudyHelp tokens, `.flip-card`, `Badge`, `Progress`, `Modal`, and `EmptyState` without unnecessary muted filler captions.
- **Unmodified:** No backend, RAG, Auth, or Quiz files were modified in Phase 5.
