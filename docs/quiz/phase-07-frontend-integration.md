# Phase 7: Frontend Integration of Quiz Generation

**Status:** Phase 7 Implemented & Verified (ESLint + Vite production build pass; API client unit-tested; live full-stack browser run pending live backend/DB verification)

---

## 1. Existing UI & Architecture Inspected

Before modifying code, we inspected:
- [quizzes-page.jsx](../../frontend/src/components/notewise/quizzes-page.jsx) — previously pure UI scaffolding showing placeholder notice, `5`-question option, and question-type toggles.
- [documents-context.jsx](../../frontend/src/components/notewise/documents-context.jsx) — manages per-user uploaded PDFs hydrated from `GET /api/documents`, exposed via `useDocuments()`.
- [auth-context.jsx](../../frontend/src/components/notewise/auth-context.jsx) & [auth-api.js](../../frontend/src/lib/auth-api.js) — in-memory Bearer token (`accessToken`) and `authFetch` (`fetchWithAuth`) with single-flight HttpOnly cookie refresh on expiry/401.
- [App.jsx](../../frontend/src/App.jsx) — already registers `/quizzes`, `/quizzes/:quizId`, and `/courses/:courseId/quizzes` inside `<ProtectedRoute>`.
- [ui/index.js](../../frontend/src/components/ui/index.js) & [globals.css](../../frontend/src/styles/globals.css) — reusable `Badge`, `EmptyState`, `ErrorState`, `LoadingState`, `Modal`, `Progress`, `.segmented-control`, `.type-chip`, and `.quiz-option` styles.

---

## 2. Files Created & Modified

1. **Created [quiz-api.js](../../frontend/src/lib/quiz-api.js):**
   - Uses `authFetch` and relative `/api` paths (`/api/quizzes` and `/api/documents`), keeping auth tokens solely in `AuthProvider` memory and relying on the existing Vite `/api` proxy in development.
   - Exports `QUIZ_QUESTION_COUNTS = [10, 15, 20, 25, 30]`, `QUIZ_QUESTION_TYPES = ['mcq', 'true_false']`, `QUIZ_DIFFICULTY_OPTIONS` (`easy`, `medium`, `hard`), `formatQuizApiError`, `formatQuizDate`, `formatDifficultyLabel`, and five API functions matching the Phase 6 contract:
     - `generateQuiz(authFetch, { documentId, totalQuestions, questionTypes, difficulty })` -> `POST /api/quizzes/generate` (`['mcq']`, `['true_false']`, or both)
     - `getQuiz(authFetch, quizId)` -> `GET /api/quizzes/:quizId`
     - `submitQuiz(authFetch, quizId, answers)` -> `POST /api/quizzes/:quizId/submit`
     - `getQuizResult(authFetch, quizId, attemptId)` -> `GET /api/quizzes/:quizId/result`
     - `getDocumentQuizHistory(authFetch, documentId)` -> `GET /api/documents/:documentId/quiz-history`
   - Maps HTTP `401`, `404`, `409`, `422`, `429`, and `502`/`503`/`504` responses via `formatQuizApiError` into clear, safe UI messages.
2. **Created [quiz-runner.jsx](../../frontend/src/components/notewise/quiz-runner.jsx):**
   - **`QuizAttemptView`** (`/quizzes/:quizId`):
     - Loads sanitized quiz questions (`GET /api/quizzes/:quizId`) without ever accessing `correctAnswer` or `explanation`.
     - Renders one question at a time (`Multiple Choice` and `True / False`), `Previous` and `Next` navigation, question progress bar, answered/unanswered badges, and a numbered step navigator.
     - Stores selected answers in component state keyed by question ID (`answers[questionId]`), preserving selections across navigation and supporting optional selection clearing.
     - Opens a confirmation `<Modal>` displaying answered and unanswered counts before `POST /api/quizzes/:quizId/submit`, locks controls while submitting to prevent accidental double submissions, and navigates to `?view=result&attemptId=...` on completion.
   - **`QuizResultView`** (`/quizzes/:quizId?view=result`):
     - Loads canonical backend scoring via `GET /api/quizzes/:quizId/result` (`attempt.score`, `attempt.totalQuestions`, `attempt.correctCount`, `attempt.incorrectCount`, `attempt.unansweredCount`, `attempt.percentage`, and `questions` review items). React performs zero independent score calculations.
     - Displays summary metric cards, a saved-attempts switcher when retakes exist, question-by-question option highlights (`.quiz-option.correct` / `.quiz-option.wrong`), backend `explanation`, source page citations, and a `Retake Quiz` button that opens `/quizzes/:quizId` in clean attempt mode without overwriting prior attempts.
3. **Updated [quizzes-page.jsx](../../frontend/src/components/notewise/quizzes-page.jsx):**
   - **`QuizzesHub`** (used by both `/quizzes` and `/courses/:courseId/quizzes`):
     - Populates the document selector exclusively with `status === 'ready'` PDFs from `useDocuments()` (and informs users cleanly when non-ready PDFs exist or when no ready PDFs are available).
     - Enforces backend-supported counts (`10`, `15`, `20`, `25`, `30` — `5` removed), difficulty segmented selector (`Easy`, `Medium` default, `Hard`) with concise hints, and **Multiple Choice / True / False** checkboxes (at least one required; selects 100% of a single checked type or balanced mix when both are checked).
     - Disables inputs and guards submission with a ref lock during `POST /api/quizzes/generate`, preserves form state and displays error alerts on failure for immediate recovery, and navigates to `/quizzes/:quizId` on creation.
     - Connects the **Quiz History & Attempts** section to `GET /api/documents/:documentId/quiz-history`, showing document name, difficulty, question count, latest score/percentage (or `Not attempted`), completion/creation date, `View Result`, and `Retake Quiz` / `Attempt Quiz` links, with loading, empty, and retryable error states.
   - **`QuizRunnerRoute`:** Reads `:quizId` via `useParams()` and renders `<QuizRunner quizId={decodedId} />`.

---

## 3. State Management & Security Decisions

| Decision | Implementation | Why |
|---|---|---|
| **Single source of truth for scoring** | All scores, percentages, and correctness flags come strictly from `POST /submit` & `GET /result` backend responses. | Prevents frontend tampering and eliminates client/server rounding discrepancies. |
| **Attempt vs. Result isolation** | `QuizRunner` separates `QuizAttemptView` (`GET /api/quizzes/:quizId`) and `QuizResultView` (`GET /api/quizzes/:quizId/result`) via route query `?view=result` and distinct React keys. | Guarantees active attempt state never caches solutions from previous review screens and retakes start cleanly with empty answers. |
| **Token & isolation hygiene** | Every quiz request uses `authFetch` from `useAuth()`, never persisting tokens in storage and letting the backend enforce user/document/quiz ownership. | Preserves existing StudyHelp in-memory JWT + HttpOnly refresh cookie architecture. |
| **React Compiler / Hooks v7 compliance** | `useEffect` fetchers initialize state in `'loading'` or track `(docId, reloadNonce)` identity rather than calling `setState` synchronously inside effects. | Avoids redundant re-renders and satisfies strict `eslint-plugin-react-hooks` checks. |

---

## 4. Verification Performed

- **Frontend ESLint (`npm --prefix studyHelp/frontend run lint`):** Verified clean pass with 0 errors.
- **Frontend Production Build (`npm --prefix studyHelp/frontend run build`):** Verified clean Vite production bundle with 0 errors.
- **Quiz API Client Unit Tests ([quiz-api.test.js](../../frontend/test/quiz-api.test.js)):** `3/3` tests pass verifying `quiz-api.js` constants (`[10, 15, 20, 25, 30]`, mandatory `['mcq', 'true_false']`, default `'medium'`), `formatQuizApiError` (`401`, `404`, `409`, `422`, `429`, `503`), and request construction (`POST /api/quizzes/generate`, `GET /api/quizzes/:quizId`, `POST /api/quizzes/:quizId/submit`, `GET /api/quizzes/:quizId/result`, `GET /api/documents/:documentId/quiz-history`) against mocked `authFetch`.
- **Scope note:** No backend, RAG, authentication, or unrelated workspace/dashboard files were modified in Phase 7. Live end-to-end testing in a running browser session against PostgreSQL + Gemini remains to be exercised after Phase 7 / in Phase 8 verification.
