# Phase 2: Quiz Database Design & Migration

**Status:** Migration created ([20261230003000_create_quiz_tables.sql](../../supabase/migrations/20261230003000_create_quiz_tables.sql)); live execution in Supabase PostgreSQL pending.

---

## 1. Schema Overview (3 Core Tables)

```mermaid
erDiagram
    documents ||--o{ quizzes : "owns (user_id, document_id) ON DELETE CASCADE"
    quizzes ||--|{ quiz_questions : "quiz_id ON DELETE CASCADE"
    document_chunks ||--o{ quiz_questions : "source_chunk_id ON DELETE SET NULL"
    quizzes ||--o{ quiz_attempts : "(user_id, quiz_id) ON DELETE CASCADE"
```

### Table 1: `public.quizzes`
Stores one generated quiz instance for one user and one document.
- **Columns:** `id`, `user_id`, `document_id`, `total_questions`, `mcq_count`, `true_false_count`, `difficulty` (`easy | medium | hard`), `status` (`ready | failed`), `generation_metadata` (`jsonb`), `created_at`.
- **Ownership & Integrity:**
  - `UNIQUE (user_id, id)` serves as the composite FK target for `quiz_attempts`.
  - `FOREIGN KEY (user_id, document_id) REFERENCES public.documents (user_id, id) ON DELETE CASCADE` prevents creating a quiz for another user's PDF and cascades deletes automatically when a PDF or user account is deleted.
  - `CHECK` constraints enforce `total_questions IN (10, 15, 20, 25, 30)`, `mcq_count + true_false_count = total_questions`, and valid `difficulty`/`status`.
- **Index:** `quizzes_user_doc_created_idx (user_id, document_id, created_at DESC)` optimizes `GET /api/documents/:documentId/quiz-history`.

### Table 2: `public.quiz_questions`
Stores the immutable questions generated for a specific quiz so attempts, scoring, and post-submission review remain consistent.
- **Columns:** `id`, `quiz_id`, `question_index`, `question_text`, `question_type` (`mcq | true_false`), `options` (`jsonb`), `correct_answer`, `explanation`, `source_chunk_id`, `source_page_start`, `source_page_end`, `created_at`.
- **Constraints:**
  - `UNIQUE (quiz_id, question_index)` guarantees deterministic display order (`0..N-1`).
  - `CHECK` verifies MCQ rows have exactly `4` options and True/False rows have `2` options (`jsonb_array_length(options)`).
  - `source_chunk_id REFERENCES public.document_chunks (id) ON DELETE SET NULL` preserves historical quiz questions even if a document is later reprocessed and old chunks are cleaned up.
- **Index:** `quiz_questions_quiz_order_idx (quiz_id, question_index ASC)`.

### Table 3: `public.quiz_attempts`
Stores submitted student attempts and backend-calculated scoring snapshots.
- **Columns:** `id`, `quiz_id`, `user_id`, `answers` (`jsonb`), `score`, `total_questions`, `correct_count`, `incorrect_count`, `unanswered_count`, `percentage`, `completed_at`.
- **Ownership & Integrity:**
  - `FOREIGN KEY (user_id, quiz_id) REFERENCES public.quizzes (user_id, id) ON DELETE CASCADE` mathematically blocks inserting or reading an attempt for another user's quiz even under `BYPASSRLS`.
  - `CHECK` enforces `correct_count = score`, `correct_count + incorrect_count + unanswered_count = total_questions`, and `0 <= percentage <= 100`.
- **Index:** `quiz_attempts_owner_quiz_completed_idx (user_id, quiz_id, completed_at DESC)`.

### Security Posture (RLS)
`ENABLE ROW LEVEL SECURITY` is enabled on all three tables with zero public/browser policies, matching `users`, `documents`, `document_chunks`, and `tutor_*` tables so only the Express backend pool can query them.

---

## 2. Key Technical Decisions, Alternatives & Trade-Offs

### Decision 1: Persist questions per quiz rather than building a permanent question bank
- **What we chose:** Store `quiz_questions` scoped to `quiz_id` (`ON DELETE CASCADE`), with no global question-bank or cross-quiz duplicate-hash tables.
- **Why:** Matches on-demand generation, keeps scoring/review snapshots reproducible, and lets `DELETE /api/documents/:id` or `DELETE /api/auth/account` erase everything cleanly.
- **Alternatives considered:** A shared user/document question-bank table with question embeddings/hashes for cross-quiz deduplication.
- **Trade-offs & limitations:** Separate quizzes generated on the same PDF can repeat similar concepts; accepted in v1 to keep schema and LLM costs minimal.

### Decision 2: `ON DELETE SET NULL` (plus page snapshot) on `quiz_questions.source_chunk_id`
- **What we chose:** `FOREIGN KEY (source_chunk_id) REFERENCES public.document_chunks(id) ON DELETE SET NULL` alongside nullable `source_page_start` / `source_page_end`.
- **Why:** StudyHelp's RAG pipeline deletes superseded `document_chunks` rows during `reprocess`. Using `ON DELETE CASCADE` on `source_chunk_id` would silently delete questions inside completed quiz attempts; `SET NULL` preserves quiz reviews and page attribution.
- **Alternatives considered:** `ON DELETE CASCADE` or omitting a FK on `source_chunk_id`.
- **Trade-offs & limitations:** After reprocessing a PDF, `source_chunk_id` becomes `NULL` for old quizzes while `source_page_start`/`source_page_end` still remain accurate for that earlier PDF version.

### Decision 3: Store `generation_metadata` JSONB on `quizzes` instead of a 4th telemetry table
- **What we chose:** One `jsonb` column (`generation_metadata`) on `public.quizzes`.
- **Why:** Captures optional Gemini SDK usage metrics (`model`, `inputTokens`, `outputTokens`, `totalTokens`, `latencyMs`, `retries`) while strictly adhering to the 3-table schema design.
- **Alternatives considered:** Creating a separate `quiz_generation_logs` table.
- **Trade-offs & limitations:** Adequate for per-quiz cost inspection; if organization-wide billing dashboards were ever needed later, a dedicated usage table could aggregate across features.

### Decision 4: Precomputed summary counts + percentage on `quiz_attempts`
- **What we chose:** Store `score`, `total_questions`, `correct_count`, `incorrect_count`, `unanswered_count`, and `percentage` calculated by the backend on submission.
- **Why:** Prevents frontend tampering and avoids recomputing historical attempt cards across quiz-history lists.
- **Alternatives considered:** Storing only `answers` JSONB and recalculating on every read.
- **Trade-offs:** Slightly wider `quiz_attempts` row (~4 extra numeric columns) in exchange for `O(1)` quiz-history rendering and database `CHECK` invariants.
