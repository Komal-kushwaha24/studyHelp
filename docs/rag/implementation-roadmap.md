# StudyHelp — Revised Basic RAG Implementation Roadmap

**Baseline:** `main` @ `6aa3796` (`2026-12-28`) · **Status:** **Phases 1–9 Completed & Verified (`2026-12-29`)**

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
| Phase 4 | Gemini Embedding Integration | **Completed, unit-tested (`169/169`) & live-verified (`2026-12-29`)** — [phase-04-embeddings.md](phases/phase-04-embeddings.md) | Phase 3 + `GEMINI_API_KEY` |
| Phase 5 | PostgreSQL + `pgvector` Schema (Exact-First, Composite FKs, Lease Columns) | **Completed & live DB verified (`2026-12-29`)** — [phase-05-pgvector.md](phases/phase-05-pgvector.md) | Live DB verified + Phase 4 |
| Phase 6 | Safe Ingestion State Machine, Heartbeat Lease & Exact Cosine Retrieval | **Completed (`176/176` tests + `8/8` live DB checks, `2026-12-29`)** — [phase-06-retrieval.md](phases/phase-06-retrieval.md) | Phases 1–5 |
| Phase 7 | Grounded Context Builder, Generation & Citation Provenance Validator | **Completed & live-verified (`181/181` tests, `2026-12-29`)** — [phase-07-generation.md](phases/phase-07-generation.md) | Phase 6 |
| Phase 8 | Composite-FK Chat History, Citations & Frontend Wiring | **Completed & live-DB verified (`182/182` backend + `4/4` DB + frontend lint/build, `2026-12-29`)** — [phase-08-chat-and-citations.md](phases/phase-08-chat-and-citations.md) | Phase 7 + `MissT Tutor` confirmed |
| Phase 9 | Integration Tests, Exact-vs-HNSW Benchmark, Faithfulness & Security Eval | **Completed (`183/183` backend + real eval + `pgvector` benchmark, `2026-12-29`)** — [phase-09-testing-and-evaluation.md](phases/phase-09-testing-and-evaluation.md) | Phase 8 |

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

### Phase 4 — Gemini Embedding Integration *(Completed & Live-Verified `2026-12-29`)*
- **Objective:** Wrap `@google/genai@1.52.0` (`ai.models.embedContent`, **not** `batchEmbedContents`) behind `gemini.provider.js` using explicit verified config.
- **Implemented:** Extended [rag.js](../../backend/src/config/rag.js) (`gemini-embedding-001`, `1536`, batch `16`, timeout `30s`, retries `3`, `gemini-flash-latest`) + `.env.example` + [gemini.provider.js](../../backend/src/providers/gemini.provider.js) + `7` tests in [gemini-provider.test.js](../../backend/test/gemini-provider.test.js).
- **Verified:**
  - `backend npm test`: **`169 / 169` passed (`0` fail, `5.15s`)**.
  - Live smoke test: `docDims: [1536, 1536]`, `queryDim: 1536`, `docNorm: 0.6923`, `tokenCount: 10`, `simDeadlock: 0.7487` vs `simBtree: 0.4834`.
  - Live model check caught `gemini-2.5-flash` `404` for new users → switched default to `gemini-flash-latest` (also verified `gemini-3-flash-preview`, `gemini-3.1-flash-lite`); `countTokens` defaults to `gemini-embedding-001`.
- **DB/API:** None.
- **Docs:** [phase-04-embeddings.md](phases/phase-04-embeddings.md), `ADR-004` marked **Accepted & Live-Verified**.

### Phase 5 — PostgreSQL + `pgvector` Schema *(Completed & Live-Verified `2026-12-29`)*
- **Objective:** Additive, reversible migration enabling `pgvector`, adding lease/generation columns on `public.documents`, and creating `public.document_chunks` with composite ownership FK + B-tree index (**NO HNSW index yet**).
- **Implemented:** [20261229125500_create_pgvector_document_chunks.sql](../../supabase/migrations/20261229125500_create_pgvector_document_chunks.sql) (includes rollback reference block).
- **Verified (live DB, rolled-back test tx — zero fake rows left):** `vector 0.8.2` installed, RLS enabled (`0` policies), `7/7` checks passed (cross-user composite FK `23503`, staged/live coexistence, duplicate `23505`, page range `23514`, vector dim `22000`, exact cosine excludes staged & orders, cascade delete clears chunks); live counts intact (`users: 7`, `documents: 5`, `document_chunks: 0`).
- **Docs:** [phase-05-pgvector.md](phases/phase-05-pgvector.md), `ADR-005` marked **Accepted & Live-Verified**.

### Phase 6 — Safe Ingestion State Machine, Heartbeat Lease & Exact Cosine Retrieval *(Completed `2026-12-29`)*
- **Implemented:** Extended [rag.js](../../backend/src/config/rag.js) + `.env.example`; added [document.repository.js](../../backend/src/repositories/document.repository.js), [chunk.repository.js](../../backend/src/repositories/chunk.repository.js), [ingestion.service.js](../../backend/src/services/rag/ingestion.service.js), [retrieval.service.js](../../backend/src/services/rag/retrieval.service.js), [ragIngestion.controller.js](../../backend/src/controllers/ragIngestion.controller.js); wired `/status`, `/process`, `/retry`, `/reprocess` (rate-limited) in [document.routes.js](../../backend/src/routes/document.routes.js) and startup/periodic recovery in [server.js](../../backend/src/server.js); `7` tests in [rag-ingestion.test.js](../../backend/test/rag-ingestion.test.js).
- **Verified:** `backend npm test` passed **`176 / 176`** (`0` fail, `5.51s`); live rolled-back PostgreSQL integration check passed **`8 / 8`** (atomic claim, heartbeat fencing, `FOR SHARE` zombie block, commit swap, live isolation during reprocess, failed reprocess preserves live chunks, idempotent stale recovery, safe orphan cleanup; `document_chunks: 0` live).
- **Docs:** [phase-06-retrieval.md](phases/phase-06-retrieval.md), `ADR-006` & `ADR-009` marked **Accepted & Live-DB Verified**.

### Phase 7 — Grounded Context Builder, Generation & Citation Provenance Validator *(Completed & Live-Verified `2026-12-29`)*
- **Implemented:** Extended [rag.js](../../backend/src/config/rag.js), [.env.example](../../.env.example), and [gemini.provider.js](../../backend/src/providers/gemini.provider.js) (`generateGroundedAnswer`, zero tools, `DEFAULT_LLM_MODEL = 'gemini-3-flash-preview'`); added [promptBuilder.service.js](../../backend/src/services/rag/promptBuilder.service.js), [citation.service.js](../../backend/src/services/rag/citation.service.js), [rag.service.js](../../backend/src/services/rag/rag.service.js), and `5` tests in [rag-generation.test.js](../../backend/test/rag-generation.test.js).
- **Verified:** `backend npm test` passed **`181 / 181`** (`0` fail); live `gemini-3-flash-preview` smoke test passed grounded `[C1]` citation, resisted embedded `HACKED [C99]` prompt injection (`hasHacked: false`, `dropped: []`), and refused off-syllabus Olympics question (`insufficient: true`).
- **Docs:** [phase-07-generation.md](phases/phase-07-generation.md), `ADR-007` marked **Accepted & Live-Verified**.

### Phase 8 — Composite-FK Chat History, Citations & Frontend Wiring *(Completed & Live-DB Verified `2026-12-29`)*
- **Implemented:**
  - Migration [20261229184000_create_tutor_tables.sql](../../supabase/migrations/20261229184000_create_tutor_tables.sql): `tutor_conversations` (`UNIQUE (user_id, id)`, composite FK `(user_id, document_id) ON DELETE CASCADE`), `tutor_messages` (composite FK `(user_id, conversation_id) ON DELETE CASCADE`, `sources jsonb` array check, `insufficient_context`, `ungrounded_warning`, RLS enabled `0` policies).
  - Backend: [tutor.repository.js](../../backend/src/repositories/tutor.repository.js), [tutor.schema.js](../../backend/src/validation/tutor.schema.js), [rag.controller.js](../../backend/src/controllers/rag.controller.js), [tutor.routes.js](../../backend/src/routes/tutor.routes.js) (`20 req/min` rate limit on `/messages`), mounted at `/api/tutor` in [server.js](../../backend/src/server.js); [tutor-api.test.js](../../backend/test/tutor-api.test.js).
  - Frontend (React JS/JSX, visible label kept **`MissT Tutor`**): [tutor-api.js](../../frontend/src/lib/tutor-api.js), updated [documents-api.js](../../frontend/src/lib/documents-api.js), [documents-context.jsx](../../frontend/src/components/notewise/documents-context.jsx), [pdf-viewer.jsx](../../frontend/src/components/notewise/pdf-viewer.jsx) (`Process PDF` / `Retry` / `Reprocess`, 3s polling while active, `#page=N` jump), [misst-ai-panel.jsx](../../frontend/src/components/notewise/misst-ai-panel.jsx), [documents-pages.jsx](../../frontend/src/components/notewise/documents-pages.jsx), [course-pages.jsx](../../frontend/src/components/notewise/course-pages.jsx).
- **Verified:** Live DB rolled-back checks **`4 / 4`** (`crossUserConvBlocked`, `crossUserMessageBlocked`, `nonArraySourcesBlocked`, `cascadeDeleteDocToChat`, RLS `true`/`0` policies, `0` residual rows); backend `npm test` **`182 / 182`** (`5.27s`); frontend `npm run lint` exit `0` & `npm run build` exit `0` (`5.09s`).
- **Docs:** [phase-08-chat-and-citations.md](phases/phase-08-chat-and-citations.md), `ADR-008` marked **Accepted & Live-DB Verified**.

### Phase 9 — Integration Testing, Exact-vs-HNSW Benchmark & Evaluation *(Completed `2026-12-29`)*
- **Implemented:** [cn-eval-dataset.json](../../backend/eval/cn-eval-dataset.json) (`17` Qs), [evaluate-rag.mjs](../../backend/scripts/evaluate-rag.mjs), [benchmark-vector-search.mjs](../../backend/scripts/benchmark-vector-search.mjs), [rag-integration.test.js](../../backend/test/rag-integration.test.js); fixed grouped **`[C1, C2]`** citation parser bug in [citation.service.js](../../backend/src/services/rag/citation.service.js) + regression test in [rag-generation.test.js](../../backend/test/rag-generation.test.js).
- **Verified:** Backend `npm test` **`183 / 183`** (`5.08s`); live `17`-Q retrieval eval (`Recall@3 = 1.0`, `Recall@5 = 1.0`, `MRR = 1.0`, `Precision@5 = 0.4571`, `0.55–0.60` candidate cutoff); live `8`-Q generation eval (`3/3` refusals, `0` false refusals); **`3 / 3` live adversarial prompt-injection fixtures** (`INJ-1` Phase 7 + `INJ-2` `13.1s` & `INJ-3` `7.0s` verified `2026-12-29` on new `GEMINI_API_KEY`); live Supabase `pgvector 0.8.2` benchmark (`0.32–0.37 ms` `p95` filtered exact vs `4008 kB` / `16 MB` HNSW, `0.40` global HNSW recall at `2,000` uniform vectors).
- **Docs:** [phase-09-testing-and-evaluation.md](phases/phase-09-testing-and-evaluation.md), updated [retrieval-evaluation.md](testing/retrieval-evaluation.md), [test-strategy.md](testing/test-strategy.md), `ADR-005`, `ADR-006`, [interview-preparation.md](interview-preparation.md).
