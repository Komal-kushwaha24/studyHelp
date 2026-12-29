# StudyHelp — Revised Basic RAG Implementation Roadmap

**Baseline:** `main` @ `6aa3796` (`2026-12-28`) · **Status:** **PLANNING ONLY — NO RAG CODE IMPLEMENTED**

## Track A — Existing Backend Maintenance Recommendations (Separate from RAG!)

> Track these independently (separate PR/commit) so RAG PRs stay focused and clean. **None modified yet.**

| ID | File / Area | Issue | Priority |
| --- | --- | --- | --- |
| `M-1` | `backend/src/config/database.js` | `?sslmode=require` strips `ssl.ca` in `pg@8.23.1` | High (before prod deploy) |
| `M-2` | `backend/src/middleware/errorHandler.js` | Global `23505` returns `"Email is already registered."` for every unique constraint *(recommend doing before Phase 5 live tests!)* | High (before Phase 5 unique constraints) |
| `M-3` | `backend/src/controllers/document.controller.js` | `deleteDocument` holds DB tx open during Storage HTTP delete; `withTransaction` loses `statusCode` | Medium |
| `M-4` | `docs/study-sessions/01-study-sessions-api.md`, `docs/setup.md` | Doc drift vs actual SQL (`text CHECK`, `added_at`, `0` RLS policies, Supabase usage note) | Low |
| `M-5` | `supabase/migrations/` (`study_session_documents`) | Optional future composite ownership FK hardening (currently checked in controller tx) | Low |

---

## Track B — RAG Pipeline Phases (One Phase at a Time, Stop for Review)

| Phase | Title | Status | Depends On |
| --- | --- | --- | --- |
| Phase 0 | Audit, Architecture Revision & Sign-off | **Docs revised & approved to start Phase 1** *(Phase 4/5 still need `GEMINI_API_KEY` + live DB)* | — |
| Phase 1 | PDF Text Extraction & Page Metadata | **Completed & unit-tested (`148/148` backend tests, `2026-12-28`)** — [phase-01-pdf-extraction.md](phases/phase-01-pdf-extraction.md) | Phase 0 sign-off |
| Phase 2 | Text Cleaning & Normalization | **Completed & unit-tested (`155/155` backend tests, `2026-12-28`)** — [phase-02-text-cleaning.md](phases/phase-02-text-cleaning.md) | Phase 1 |
| Phase 3 | Chunking Strategy & Chunk Metadata | **Completed & unit-tested (`162/162` backend tests, `2026-12-28`)** — [phase-03-chunking.md](phases/phase-03-chunking.md) | Phase 2 |
| Phase 4 | Gemini Embedding Integration | Not started | Phase 3 + `GEMINI_API_KEY` |
| Phase 5 | PostgreSQL + `pgvector` Schema (Exact-First, Composite FKs, Lease Columns) | Not started | Live DB verified + `M-2` recommended + Phase 4 |
| Phase 6 | Safe Ingestion State Machine, Heartbeat Lease & Exact Cosine Retrieval | Not started | Phases 1–5 |
| Phase 7 | Grounded Context Builder, Generation & Citation Provenance Validator | Not started | Phase 6 |
| Phase 8 | Composite-FK Chat History, Citations & Frontend Wiring | Not started | Phase 7 + label confirmation |
| Phase 9 | Integration Tests, Exact-vs-HNSW Benchmark, Faithfulness & Security Eval | Not started | Phase 8 |

---

### Phase 0 — Sign-off & External Prerequisites (RAG Scope Only)
- **User actions:** Confirm Supabase live DB connectivity (`2026-12-28` check returned `Connection terminated unexpectedly`), verify `20261221115000_create_study_sessions_tables.sql` status, add `GEMINI_API_KEY` to `backend/.env`, approve revised ADRs (`ADR-001`–`ADR-010`), and confirm visible label (`MissT Tutor` vs `MissT AI`).
- **Acceptance:** Live DB lists `vector 0.8.2` available; `GEMINI_API_KEY : SET`; all ADRs signed off.

### Phase 1 — PDF Text Extraction & Page Metadata *(Completed `2026-12-28`)*
- **Objective:** Per-page extraction (`1`-indexed) from private Supabase Storage buffers with typed errors and resource limits.
- **Implemented:** Installed `unpdf@3.1.0`; added `backend/src/providers/storage.provider.js` + `backend/src/services/rag/pdfExtraction.service.js` (`InvalidPdfError`, `EmptyPdfError`, `ScannedPdfError`, `PdfLimitError`, `DEFAULT_MAX_PDF_PAGES = 200`); `8` tests in `backend/test/pdf-extraction.test.js`.
- **DB/API:** None. *(Live Supabase Storage download wiring lands in Phase 6.)*
- **Verified:** `backend npm test` passed **`148 / 148`** (`0` fail, `6.86s`).
- **Docs:** [phase-01-pdf-extraction.md](phases/phase-01-pdf-extraction.md), `ADR-001` marked **Accepted**.

### Phase 2 — Text Cleaning & Normalization *(Completed `2026-12-28`)*
- **Objective:** Conservative page-aware cleaning preserving headings, formulas, code indentation, and `pageNumber`.
- **Implemented:** [textCleaning.service.js](../../backend/src/services/rag/textCleaning.service.js) (`NFC`, ligatures, control chars, safe hyphen wraps, zone-separated header/footer removal for `4+` pages at `>= 60%` frequency normalizing only real page-number patterns so `Theorem 1..4` stay intact) + `7` tests in [text-cleaning.test.js](../../backend/test/text-cleaning.test.js).
- **DB/API:** None.
- **Verified:** `backend npm test` passed **`155 / 155`** (`0` fail, `4.93s`).
- **Docs:** [phase-02-text-cleaning.md](phases/phase-02-text-cleaning.md), `ADR-002` marked **Accepted**.

### Phase 3 — Chunking Strategy & Chunk Metadata *(Completed `2026-12-28`)*
- **Objective:** Structure-aware recursive splitting (`600–800` tokens target, `80–120` overlap starting hypothesis) with `pageStart`, `pageEnd`, `chunkIndex`, `tokenCount`, optional `sectionHeading`.
- **Implemented:** [rag.js](../../backend/src/config/rag.js) (`700`/`100`/`4` defaults + safe env parsing) + [chunking.service.js](../../backend/src/services/rag/chunking.service.js) (recursive boundary splitter, heading propagation, word/sentence-aligned overlap, hard char fallback, no duplicate trailing overlap) + `7` tests in [chunking.test.js](../../backend/test/chunking.test.js).
- **DB/API:** None.
- **Verified:** `backend npm test` passed **`162 / 162`** (`0` fail, `5.71s`).
- **Docs:** [phase-03-chunking.md](phases/phase-03-chunking.md), `ADR-003` marked **Accepted**.

### Phase 4 — Gemini Embedding Integration
- **Objective:** Wrap `@google/genai@1.52.0` (`ai.models.embedContent`, **not** `batchEmbedContents`) behind `gemini.provider.js` using explicit verified config.
- **Tasks:** Add `backend/src/providers/gemini.provider.js` (SDK-compatible batching, `RETRIEVAL_DOCUMENT` / `RETRIEVAL_QUERY`, timeout via `AbortSignal.timeout`, bounded retry on `429`/`5xx`, runtime dimension & finite-number guard); `.env.example` non-secret defaults; mocked unit tests + conditional live smoke test.
- **Acceptance criteria:**
  - [ ] Exact embedding model ID (`gemini-embedding-001` planned) recorded in `config/rag.js` and **verified against live Gemini API** once `GEMINI_API_KEY` is configured *(do NOT claim live verification if key is unavailable)*.
  - [ ] Supported output dimensionality (`outputDimensionality: 1536` planned) explicitly configured and verified in actual returned vector length.
  - [ ] Asymmetric task types wired explicitly (`RETRIEVAL_DOCUMENT` for chunks, `RETRIEVAL_QUERY` for user questions).
  - [ ] Runtime guard validates `Array.isArray(vec) && vec.length === configuredDimensions && vec.every(Number.isFinite)` before returning.
  - [ ] SDK-compatible batching via `ai.models.embedContent({ model, contents: [...], config })` (never non-existent `batchEmbedContents`).
  - [ ] Exact generation model ID (`GEMINI_LLM_MODEL`) verified against the live Gemini API before Phase 7 implementation (never assumed without live check).
  - [ ] Mocked unit tests verify dimension mismatch, `NaN`/`Infinity`, `400`/`401` fast-fail, `429` backoff, and timeout abort.
- **DB/API:** None.
- **Docs:** `docs/rag/phases/phase-04-embeddings.md`, mark `ADR-004` Accepted.

### Phase 5 — PostgreSQL + `pgvector` Schema (Exact-First, Composite FKs, Lease Columns)
- **Objective:** Additive, reversible migration enabling `pgvector`, adding lease/generation columns on `public.documents`, and creating `public.document_chunks` with composite ownership FK + B-tree index (**NO HNSW index yet**).
- **Tasks:** Write `supabase/migrations/<ts>_create_pgvector_document_chunks.sql`:
  - `CREATE EXTENSION IF NOT EXISTS vector;`
  - `ALTER TABLE public.documents`: add `UNIQUE (user_id, id)` + nullable `active_ingestion_id`, `processing_attempt_id`, `processing_started_at`, `processing_heartbeat_at`, `processing_attempts DEFAULT 0`, `last_processing_error`, `page_count`, `chunk_count`, `embedding_model`, `embedding_dimensions`, `processed_at`.
  - `CREATE TABLE public.document_chunks`: composite FK `(user_id, document_id) -> documents(user_id, id) ON DELETE CASCADE`, `ingestion_id uuid NOT NULL`, `UNIQUE (document_id, ingestion_id, chunk_index)`, `embedding vector(1536)`, `ENABLE ROW LEVEL SECURITY`, B-tree index `(user_id, document_id, ingestion_id)`.
  - Include rollback SQL note in comment. Apply & verify read-only.
- **Acceptance:** Cross-user chunk insert rejected by composite FK; staged & live `ingestion_id` rows coexist without unique collision; deleting a document cascades chunks; `vector(1536)` remains HNSW-ready for future migration.
- **Docs:** `docs/rag/phases/phase-05-pgvector.md`, mark `ADR-005` Accepted.

### Phase 6 — Safe Ingestion State Machine, Heartbeat Lease & Exact Cosine Retrieval
- **Objective:** Implement atomic staging/swap ingestion (`uploaded`, `failed`, and safe `ready` reprocessing), fencing-token heartbeat lease + stale recovery, and parameterized **exact cosine** Top-K retrieval.
- **Tasks:**
  1. `document.repository.js`: **separate explicit-state atomic claim methods** (`claimInitialProcessing` for `uploaded`, `claimRetryProcessing` for `failed` with no `active_ingestion_id` and `processing_attempts < max`, `claimReprocessing` for `ready` with `active_ingestion_id IS NOT NULL`), `updateHeartbeat(id, userId, attemptId)`, `commitIngestionSwap(...)`, `failIngestionAttempt(...)`, and idempotent `recoverStaleProcessingJobs()` (`FOR UPDATE SKIP LOCKED`, one tx per doc, matches observed expired `processing_attempt_id`).
  2. `chunk.repository.js`: **fenced staged chunk insert** (verifies `processing_attempt_id = $attemptId` inside SQL/tx before every batch write!), scoped rollback deleting only non-live `$attemptId` chunks, orphan-staging cleanup helper, and **exact** cosine query filtering `c.user_id = $1 AND c.document_id = $2 AND d.status = 'ready' AND c.ingestion_id = d.active_ingestion_id`.
  3. `ingestion.service.js`: concurrency cap (`2`), `30s` heartbeat interval, external calls outside DB transactions; wire `recoverStaleProcessingJobs()` into `backend/src/server.js` startup hook (+ optional `.unref()`'d periodic interval cleared on shutdown).
  4. `retrieval.service.js`: query embedding + Top-K (`3–5`, default `4`) + configurable `RAG_MIN_SIMILARITY`.
  5. Mount `POST /api/documents/:id/process` (`uploaded` only), `POST /api/documents/:id/retry` (`failed` initial only), `POST /api/documents/:id/reprocess` (`ready` only), `GET /api/documents/:id/status`.
  6. Tests: wrong-state `409` on all 3 endpoints, concurrent claim (`409`), fenced batch-insert rejection for zombie workers, failed reprocess preserves old live chunks, startup/periodic stale recovery idempotency vs active heartbeating job, orphan staging cleanup, cross-user `0` rows.
- **Docs:** `docs/rag/phases/phase-06-retrieval.md`, mark `ADR-006` & `ADR-009` Accepted.

### Phase 7 — Grounded Context Builder, Generation & Citation Provenance Validator
- **Objective:** Assemble bounded context safely (prompt-injection blast-radius controls + `<document_context>` + separate `systemInstruction`), generate grounded answers via Gemini, handle uncertainty/abstention, and validate **citation provenance** (clearly separated from answer faithfulness).
- **Tasks:** Extend `gemini.provider.js` (`generateGroundedAnswer`); add `promptBuilder.service.js`, `citation.service.js` (ID + metadata + `1 <= pageStart <= pageEnd <= page_count` checks), `rag.service.js`; unit tests (empty retrieval skips LLM, unknown `[C99]` dropped, prompt-injection text treated as data, Gemini timeout/5xx safe errors).
- **Docs:** `docs/rag/phases/phase-07-generation.md`, mark `ADR-007` Accepted.

### Phase 8 — Composite-FK Chat History, Citations & Frontend Wiring
- **Objective:** Persist conversations & messages with composite ownership FKs, expose `/api/tutor/*`, and connect existing `MissTAIPanel` + `SourceCitations` + `PdfViewer` status/retry/reprocess controls without redesigning theme.
- **Tasks:**
  1. Migration `supabase/migrations/<ts>_create_tutor_tables.sql`: `tutor_conversations` (`UNIQUE (user_id, id)`, composite FK `(user_id, document_id)`), `tutor_messages` (composite FK `(user_id, conversation_id) ON DELETE CASCADE`, `sources jsonb`, `insufficient_context`, RLS enabled).
  2. `tutor.repository.js`, `tutor.schema.js`, `rag.controller.js`, `tutor.routes.js` (rate-limited `/messages`), mount `/api/tutor` in `server.js`.
  3. Frontend: `documents-api.js` (`process`, `retry`, `reprocess`, `status`), `tutor-api.js`, wire `documents-context.jsx`, `pdf-viewer.jsx` (`#page=N` jump + status/reprocess/retry), `misst-ai-panel.jsx` (replace L183 echo; update visible label per confirmation).
  4. Tests: cross-user message insert blocked by DB composite FK, cross-user HTTP `404`, cascade delete, reload persistence, frontend `lint` + `build`.
- **Docs:** `docs/rag/phases/phase-08-chat-and-citations.md`, mark `ADR-008` Accepted.

### Phase 9 — Integration Testing, Exact-vs-HNSW Benchmark & Evaluation
- **Objective:** Measure real retrieval quality, **answer faithfulness**, prompt-injection resilience, and exact-vs-HNSW latency/recall on realistic textbook PDFs.
- **Tasks:** Run `15–30` question eval dataset + unanswerable + prompt-injection fixtures; measure **Recall@K**, **Precision@K**, **MRR**, **Citation Provenance Accuracy**, **Page Accuracy**, **Answer Faithfulness**, **Refusal Accuracy**; sweep `chunkSize`/`overlap`/`topK`/`RAG_MIN_SIMILARITY`; run `EXPLAIN ANALYZE` benchmarking exact search vs temporary/test HNSW index; simulate server-restart stale lease recovery; update `testing/retrieval-evaluation.md`, `troubleshooting.md`, `interview-preparation.md`.
- **Acceptance:** Actual numbers recorded honestly; zero cross-user leaks; `backend npm test`, `frontend npm run lint`, `frontend npm run build` pass.
- **Docs:** `docs/rag/phases/phase-09-testing-and-evaluation.md`.
