# StudyHelp — RAG Architecture Audit & Revised Design

**Initial Audit Baseline:** `main` @ `6aa3796` (`2026-12-28`) · **Current RAG Status (`2026-12-29`):** **Phases 1–9 Implemented & Verified** (`183 / 183` backend tests, live Supabase `pgvector 0.8.2` + composite FKs, live `17`-Q eval, `3 / 3` live injection fixtures, frontend ESLint & Vite build exit `0`)

---

## 1. Repository Audit Summary (Initial `2026-12-28` Baseline → Final `2026-12-29` State)

### 1.1 Verified Local Facts
- **Branch:** `main` tracking `origin/main` @ `6aa3796` (PR #6 merged).
- **Pre-existing unstaged changes (untouched):** `backend/package-lock.json` (`+1` `"peer": true`), `frontend/package-lock.json` (`+10` `"peer": true`).
- **Runtime & packages:** Node.js `v25.2.1`, npm `11.6.2`; backend has `@google/genai@1.52.0`, `@supabase/supabase-js@2.120.0`, `pg@8.23.1`, `express@^5.0.0`, `multer@2.5.0`, `file-type@22.3.0`, `zod@4.6.7`, and **`unpdf@3.1.0`** *(added in Phase 1)*.
- **SDK check (`backend/node_modules/@google/genai/dist/genai.d.ts`):** `batchEmbedContents` does **NOT** exist (`hasBatchEmbedContents: false`). Batching uses `ai.models.embedContent({ model, contents: [...], config })`. `ai.models.countTokens(...)` exists.
- **Verified baseline tests (from `2026-12-28` audit — NOT re-run during docs-only revision):** `backend npm test` passed `140 / 140` (`0` fail); `frontend npm run lint` passed with `0` errors, `0` warnings.
- **Env key presence (`backend/.env`, values never read):** `GEMINI_API_KEY`, `SMTP_USER`, `SMTP_PASS` are **`EMPTY/PLACEHOLDER`**; all other auth/Supabase/DB keys are `SET`.
- **Live PostgreSQL check (`2026-12-28`):** Returned `Connection terminated unexpectedly`. Earlier read-only audit (`2026-12-19`) observed role `postgres` (`rolsuper: false`, `rolbypassrls: true`) and `vector 0.8.2` available (`installed_version: null`) — **must be re-verified** once live DB connects.

### 1.2 Implementation Status Matrix

| Area | Status | Evidence |
| --- | --- | --- |
| Auth (JWT, refresh rotation, reuse detection, reset password, delete account) | **Implemented** | `backend/src/routes/auth.routes.js`, PR #3, PR #6 |
| PDF Upload/List/Get/Rename/Delete/Signed URL (`900s`, raised from `60s` in Phase 8 live fix) | **Implemented & verified** | `controllers/document.controller.js`, `middleware/upload.js`, `config/supabase.js` |
| Study Sessions many-to-many (`study_sessions` + `study_session_documents`) | **Implemented & live DB verified** | `20261221115000_create_study_sessions_tables.sql`, `routes/studySession.routes.js` |
| Frontend `DocumentsProvider`, `StudySessionsProvider`, `PdfViewer`, `MissTAIPanel` (**`MissT Tutor`**) | **Implemented & wired to `/api/tutor/*` + `/api/documents/*`** | `frontend/src/components/notewise/*`, `frontend/src/lib/tutor-api.js` |
| PDF extraction (`unpdf@3.1.0`), cleaning, chunking, embeddings (`gemini-embedding-001` `1536`), `pgvector 0.8.2`, exact retrieval, generation (`gemini-3-flash-preview`), composite-FK tutor tables, eval & benchmark | **Implemented & verified (Phases 1–9)** | `docs/rag/phases/phase-01`..`phase-09`, `backend/test/` (`183/183`) |

### 1.3 Naming & Status Decisions (Finalized)
- **Assistant visible label:** Locked to **`MissT Tutor`** across visible UI (`misst-ai-panel.jsx`, `course-pages.jsx`); internal identifiers (`MissTAIPanel`, `/misst-ai`) kept untouched.
- **Document status constraint:** Existing `documents_status_valid` enforces `status IN ('uploaded', 'processing', 'ready', 'failed')`. Keep **`'ready'`** (do not introduce `'completed'`).
- **Existing `workspace-api.js`:** Still lists stale `/api/courses` from pre-PR #6; live API is `/api/study-sessions`.

---

## 2. Three Strictly Separated Categories (Issue 7 Resolution)

Do **NOT** mix unrelated repo cleanup into RAG implementation PRs:

### A. Existing Backend Maintenance Recommendations (Non-RAG — Separate Tasks/PR)
1. `backend/src/config/database.js`: `?sslmode=require` strips `ssl.ca` in `pg@8.23.1` (verified empirically: `withSslmode: {}`).
2. `backend/src/middleware/errorHandler.js` (L19–24): maps **every** `23505` unique violation globally to `"Email is already registered."` *(recommend scoping before Phase 5 adds `UNIQUE` constraints on `document_chunks`, but track as a separate maintenance commit/PR)*.
3. `backend/src/controllers/document.controller.js` (`deleteDocument`): holds PostgreSQL transaction open during external Supabase Storage HTTP delete, and `withTransaction()` masks `storageError.statusCode`.
4. `docs/study-sessions/01-study-sessions-api.md` & `docs/setup.md`: doc drift vs actual SQL (`text CHECK` vs `varchar(120)`, `added_at` vs `position`/`attached_at`, `0` RLS policies, outdated Supabase status note).
5. `public.study_session_documents`: currently relies on controller transaction ownership checks rather than composite FKs.

### B. RAG-Specific Requirements (In Scope for Phases 1–9)
Modular Node.js services (`pdfExtraction`, `textCleaning`, `chunking`, `ingestion`, `retrieval`, `promptBuilder`, `citation`, `rag`), `gemini.provider.js` + `storage.provider.js`, `document_chunks` (`vector(1536)` + composite FK + `active_ingestion_id` swap), safe reprocessing + heartbeat lease recovery, exact cosine similarity retrieval, grounded generation + provenance verification, `tutor_conversations` / `tutor_messages` with composite FKs, testing & retrieval/faithfulness evaluation.

### C. Optional Future Improvements (Out of Scope Now)
- HNSW index (only after benchmarking shows exact search exceeds latency budget)
- Dedicated background worker process + Redis + BullMQ (or `pg-boss`)
- Separate Python ML microservice (`Docling`, `Marker`, local cross-encoder reranking)
- Hybrid search (`tsvector` + BM25 + RRF), reranking, query rewriting, HyDE, OCR
- Multi-PDF cross-document chat (`study_session_documents`), dedicated non-`BYPASSRLS` Postgres role, streaming SSE responses

---

## 3. Modular Node.js RAG Architecture

```mermaid
flowchart TD
    UI["React 19 + Vite Frontend\n(PdfViewer, MissTAIPanel, SourceCitations)"]
    AUTH["Express 5 Middleware\nauthenticate (JWT req.user.id) + validateRequest (Zod) + rateLimit"]

    subgraph CTRL["Controllers (HTTP Only)"]
        DC["document.controller.js\n(existing CRUD + /process, /retry, /reprocess, /status)"]
        RC["rag.controller.js\n(/api/tutor/* conversations & grounded Q&A)"]
    end

    subgraph SVC["Modular RAG Services (Worker-Extractable ES Modules)"]
        ING["ingestion.service.js\n(claim lease, heartbeat, stage chunks, atomic swap)"]
        EXT["pdfExtraction.service.js\n(per-page extraction + limits)"]
        CLN["textCleaning.service.js\n(page-aware cleanup)"]
        CHK["chunking.service.js\n(recursive splitter + metadata)"]
        RET["retrieval.service.js\n(query embed + exact cosine Top-K + threshold)"]
        PRM["promptBuilder.service.js\n(system role + <document_context> + budget)"]
        CIT["citation.service.js\n(provenance & metadata check — NOT faithfulness!)"]
        RAG["rag.service.js\n(query orchestration + abstention)"]
    end

    subgraph PROV["Providers (External SDK Wrappers)"]
        ST["storage.provider.js\n(wraps config/supabase.js)"]
        GM["gemini.provider.js\n(wraps @google/genai embedContent, countTokens, generateContent)"]
    end

    subgraph REPO["Repositories (Parameterized SQL Only)"]
        DR["document.repository.js"]
        CR["chunk.repository.js"]
        TR["tutor.repository.js"]
    end

    DB[("Supabase PostgreSQL + pgvector\n(exact cosine search first; HNSW-ready)")]
    STG[("Supabase Storage\nprivate bucket: study-materials")]
    API["Gemini API\n(gemini-embedding-001 + Gemini Flash)"]

    UI --> AUTH --> CTRL
    DC --> ING
    ING --> ST & EXT & CLN & CHK & GM & DR & CR
    RC --> RAG
    RAG --> RET & PRM & GM & CIT & TR
    RET --> GM & CR
    ST --> STG
    GM --> API
    REPO --> DB
```

---

## 4. Safe Document Processing & Reprocessing State Machine (Issue 4 & 5)

**What was wrong before:** The earlier design only allowed claiming `status IN ('uploaded', 'failed')`, blocking `ready` documents from being reprocessed (e.g., after changing chunk size or embedding model) and proposing `DELETE old chunks` before verifying new embeddings/inserts succeeded.

**Revised Design — Zero-Loss Atomic Staging Swap (Keeps Existing 4-State `CHECK` Constraint!):**
- Keep `documents.status IN ('uploaded', 'processing', 'ready', 'failed')` so existing PR #5 UI badges and `documents_status_valid` stay intact.
- Add **job lease + active-generation columns** on `public.documents`:
  - `active_ingestion_id uuid NULL` — points to the currently live, valid chunk generation (set **only** when a run commits).
  - `processing_attempt_id uuid NULL` — unique fencing token owned by the currently running job (`NULL` when idle).
  - `processing_started_at timestamptz NULL` — when the current attempt started (for observability/UI elapsed time).
  - `processing_heartbeat_at timestamptz NULL` — updated every `~30s` by the running job so stale detection never kills an active long-PDF job.
  - `processing_attempts int NOT NULL DEFAULT 0` — capped by `MAX_PROCESSING_ATTEMPTS` (e.g., `3` automatic/consecutive failures before requiring explicit user reset/retry).
  - `last_processing_error text NULL` — stores the safe failure reason of a **reprocess** attempt without overwriting a valid `ready` document!
- *(Alternative evaluated: adding a 5th status `'reprocessing'` to `documents_status_valid` — clear for UI badges, but forces a constraint migration and UI changes while still needing `active_ingestion_id` and `processing_attempt_id` anyway. Defer `'reprocessing'` label unless UI needs a distinct badge beyond `status: 'ready' + isReprocessing: true` derived from `processing_attempt_id IS NOT NULL`.)*

```mermaid
stateDiagram-v2
    [*] --> uploaded: POST /api/documents (existing)

    uploaded --> processing: POST /process ONLY\n(status='uploaded', active_ingestion_id IS NULL,\nprocessing_attempt_id IS NULL)
    failed --> processing: POST /retry ONLY\n(status='failed', active_ingestion_id IS NULL,\nprocessing_attempt_id IS NULL, attempts < max)

    processing --> ready: Atomic commit (fencing token matches)\nsets active_ingestion_id = attempt_id,\nclears attempt_id/heartbeat, updates counts
    processing --> failed: Permanent error OR startup/periodic stale recovery\n(matching attempt_id)\ndeletes ONLY staged attempt chunks, clears attempt_id

    state ready {
        [*] --> idle_ready: processing_attempt_id IS NULL\n(old active_ingestion_id serves queries)
        idle_ready --> reprocess_running: POST /reprocess ONLY\n(status='ready', active_ingestion_id IS NOT NULL,\nprocessing_attempt_id IS NULL; old chunks STAY LIVE!)
        reprocess_running --> idle_ready: Success -> atomic swap\nactive_ingestion_id = attempt_id,\ndeletes old ingestion_id rows, clears attempt_id
        reprocess_running --> idle_ready: Failure / stale recovery (matching attempt_id)\ndeletes ONLY failed staged chunks,\nsets last_processing_error, OLD CHUNKS REMAIN LIVE!
    }
```

### Exact Rules
1. **Explicit allowed-state atomic claims (never a generic `WHERE processing_attempt_id IS NULL`!):**
   - **Initial processing (`POST /api/documents/:id/process`):**
     ```sql
     UPDATE public.documents
     SET status = 'processing',
         processing_attempt_id = $attemptId,
         processing_started_at = now(),
         processing_heartbeat_at = now(),
         processing_attempts = processing_attempts + 1,
         error_message = NULL
     WHERE id = $id
       AND user_id = $userId
       AND status = 'uploaded'
       AND active_ingestion_id IS NULL
       AND processing_attempt_id IS NULL
     RETURNING id, storage_path, processing_attempt_id, processing_attempts;
     ```
   - **Retry (`POST /api/documents/:id/retry`):** Same `UPDATE`, except `WHERE` requires **`status = 'failed' AND active_ingestion_id IS NULL AND processing_attempt_id IS NULL AND processing_attempts < $maxAttempts`**.
   - **Reprocessing (`POST /api/documents/:id/reprocess`):** Keeps `status = 'ready'` (does **NOT** overwrite `status` or `active_ingestion_id`), sets `processing_attempt_id = $attemptId`, timestamps, and `last_processing_error = NULL`, with `WHERE id = $id AND user_id = $userId AND status = 'ready' AND active_ingestion_id IS NOT NULL AND processing_attempt_id IS NULL`.
   - **Concurrent request handling:** PostgreSQL takes a row-level lock during `UPDATE`. Two simultaneous requests race on the same predicate; exactly **one** acquires the token and returns `202`, while the second matches `0` rows and receives **`409 Conflict`**. None of the HTTP endpoints steal an expired lease directly — stale recovery handles expired leases first.
2. **Fencing token protection for staged chunk writes, commit & rollback:**
   - **Staged batch insert:** Inside a short DB transaction (or `INSERT ... SELECT ... WHERE EXISTS (...)`), verify **`id = $docId AND user_id = $userId AND processing_attempt_id = $attemptId`** *before* writing each chunk batch. If `0` rows match (lease was reclaimed or cleared), abort the worker immediately without writing further batches.
   - **Heartbeat & commit:** Every heartbeat update and the final atomic swap commit (`active_ingestion_id = $attemptId`, delete old `ingestion_id` rows, clear lease columns) enforce **`AND processing_attempt_id = $attemptId`**. A delayed zombie worker affects `0` rows.
   - **Scoped rollback:** Failure cleanup deletes **only** `WHERE user_id = $userId AND document_id = $docId AND ingestion_id = $attemptId AND ($attemptId IS DISTINCT FROM $activeIngestionId)` — never touching live `active_ingestion_id` rows.
   - **Orphaned staging cleanup:** Same recovery sweep removes any `document_chunks` row where `(d.active_ingestion_id IS NULL OR c.ingestion_id <> d.active_ingestion_id) AND (d.processing_attempt_id IS NULL OR c.ingestion_id <> d.processing_attempt_id)`.
3. **Zero data loss on reprocessing:** Retrieval **always** filters `AND c.ingestion_id = d.active_ingestion_id`. New chunks stage under `newAttemptId`. Old chunks are deleted **only inside the commit transaction** that swaps `active_ingestion_id = newAttemptId`.
4. **Automatic stale job recovery (`recoverStaleProcessingJobs()`):**
   - **Does NOT run magically:** It runs (a) **on backend startup** (`backend/src/server.js`, wrapped in `try/catch` so temporary DB errors log safely without crashing unrelated auth routes) and (b) **optionally on a lightweight periodic `setInterval`** (e.g., every `5 min`, `.unref()`'d so graceful shutdown/tests exit cleanly, cleared on `SIGTERM`/`SIGINT`).
   - **Lease rule:** Only jobs where `processing_attempt_id IS NOT NULL AND processing_heartbeat_at < now() - interval '5 minutes'` (while active workers send `30s` heartbeats) are eligible — long-running active PDFs are **not** falsely marked failed.
   - **Idempotency & transaction boundary:** Process candidates in small batches (e.g., `LIMIT 20`) inside **one transaction per document** using `FOR UPDATE SKIP LOCKED`, re-checking `AND processing_attempt_id = $observedAttemptId AND processing_heartbeat_at < now() - $staleLeaseInterval`.
     - **Initial failure (`active_ingestion_id IS NULL`):** delete staged chunks for `$observedAttemptId`, clear lease columns, set `status = 'failed'`, `error_message = 'Processing was interrupted before completion. Please retry.'` (respects `MAX_PROCESSING_ATTEMPTS`).
     - **Reprocess failure (`active_ingestion_id IS NOT NULL`):** delete staged chunks for `$observedAttemptId`, clear lease columns, keep `status = 'ready'` + old `active_ingestion_id` **intact**, and record `last_processing_error = 'Reprocessing was interrupted before completion.'`.
   - Running recovery twice or concurrently is safe and idempotent.

---

## 5. Revised Database Schema & Ownership Consistency (Issue 6)

> Additive migrations only — never edit already-applied migrations (`20261213*`, `20261215*`, `20261216*`, `20261221*`).

```mermaid
erDiagram
    users ||--o{ documents : owns
    users ||--o{ study_sessions : owns
    study_sessions ||--o{ study_session_documents : groups
    documents ||--o{ study_session_documents : linked
    documents ||--o{ document_chunks : "composite FK (user_id, document_id)"
    users ||--o{ tutor_conversations : owns
    documents ||--o{ tutor_conversations : "composite FK (user_id, document_id)"
    tutor_conversations ||--o{ tutor_messages : "composite FK (user_id, conversation_id)"

    documents {
        uuid id PK
        uuid user_id FK "UNIQUE (user_id, id) added in Phase 5"
        text status "uploaded|processing|ready|failed"
        text error_message "initial failure message"
        text last_processing_error "NEW nullable: latest reprocess failure"
        uuid active_ingestion_id "NEW nullable: live chunk generation"
        uuid processing_attempt_id "NEW nullable: active lease fencing token"
        timestamptz processing_started_at "NEW nullable"
        timestamptz processing_heartbeat_at "NEW nullable"
        int processing_attempts "NEW default 0"
        int page_count "NEW nullable"
        int chunk_count "NEW nullable"
        text embedding_model "NEW nullable"
        int embedding_dimensions "NEW nullable"
        timestamptz processed_at "NEW nullable"
    }
    document_chunks {
        uuid id PK
        uuid user_id "part of composite FK"
        uuid document_id "part of composite FK"
        uuid ingestion_id "matches active_ingestion_id or staged attempt"
        int chunk_index "UNIQUE(document_id, ingestion_id, chunk_index)"
        int page_start "1-indexed"
        int page_end "1-indexed >= page_start"
        int token_count
        text section_heading "nullable"
        text content
        vector_1536 embedding "pgvector vector(1536) — NO HNSW yet!"
        timestamptz created_at
    }
    tutor_conversations {
        uuid id PK
        uuid user_id "UNIQUE (user_id, id)"
        uuid document_id "composite FK (user_id, document_id) ON DELETE CASCADE"
        text title
        timestamptz created_at
        timestamptz updated_at
    }
    tutor_messages {
        uuid id PK
        uuid user_id "part of composite FK"
        uuid conversation_id "composite FK (user_id, conversation_id) ON DELETE CASCADE"
        text role "user|assistant"
        text content
        jsonb sources "provenance-verified citations snapshot"
        boolean insufficient_context
        boolean ungrounded_warning
        timestamptz created_at
    }
```

### Why Every Composite FK Exists (No Redundant Constraints)
- **`documents`: `UNIQUE (user_id, id)`** — Required target for composite FKs (PostgreSQL requires a `UNIQUE`/`PK` on the referenced columns).
- **`document_chunks`: `FOREIGN KEY (user_id, document_id) REFERENCES public.documents(user_id, id) ON DELETE CASCADE`** — **Replaces** separate single-column FKs to `users` and `documents`. Mathematically prevents inserting a chunk owned by User B under User A's document.
- **`document_chunks`: `UNIQUE (document_id, ingestion_id, chunk_index)`** — Updated from `(document_id, chunk_index)` so **staged reprocessing chunks (`new_attempt_id`) can coexist safely alongside live chunks (`active_ingestion_id`)** without unique collisions!
- **`tutor_conversations`: `UNIQUE (user_id, id)` + `FOREIGN KEY (user_id, document_id) REFERENCES public.documents(user_id, id) ON DELETE CASCADE`** — Prevents User B from creating a conversation attached to User A's PDF.
- **`tutor_messages`: `FOREIGN KEY (user_id, conversation_id) REFERENCES public.tutor_conversations(user_id, id) ON DELETE CASCADE`** — **Replaces** standalone `conversation_id` FK. Mathematically prevents User B's message from referencing User A's conversation!
- **B-tree index for Phase 5:** `(user_id, document_id, ingestion_id)` supports fast exact vector pre-filtering + atomic swap deletes. **No HNSW index created initially** (see Section 6).

---

## 6. Indexing & Retrieval Strategy (Issue 1)

- **Phase 5–6 Initial Strategy:** **Exact cosine similarity search** (`1 - (c.embedding <=> $3::vector) AS similarity`) pre-filtered by `WHERE c.user_id = $1 AND c.document_id = $2 AND d.status = 'ready' AND c.ingestion_id = d.active_ingestion_id`, ordered `ASC` by `<=> LIMIT $4` (`RAG_TOP_K`, starting at `4`, range `3–5`).
- **Why exact first (measured in Phase 9, `2026-12-29`):** On live Supabase `pgvector 0.8.2` (`TEMP TABLE`, `vector(1536)`, `50` chunks/doc), filtered exact search stayed **`0.32–0.37 ms` (`p95`)** at both `500` and `2,000` rows with **`100%` exact recall** — even with a `16 MB` HNSW index (`3,150 ms` build) present, PostgreSQL still picked B-tree + Sort! Meanwhile global HNSW (`ef_search=40`) dropped to **`40%` Recall@5** on uniform `1536`-dim vectors.
- **Keeping HNSW open:** Column stays `vector(1536)` (safely under pgvector's `2,000`-dim HNSW cap). Add HNSW **only** when candidate pools grow large and measured exact-scan `p95` exceeds target budget (e.g., `50–100 ms`). See [ADR-005](decisions/ADR-005-vector-database.md) and [ADR-006](decisions/ADR-006-retrieval-strategy.md).

---

## 7. Citation Provenance vs. Answer Faithfulness (Issue 2)

| Dimension | Citation Provenance (Automated in `citation.service.js`) | Answer Faithfulness (Evaluation & Prompting) |
| --- | --- | --- |
| **Question answered** | *Did `[C1]` really come from the retrieved DB rows, with accurate document title & page numbers?* | *Is every factual claim in the generated answer actually supported by `[C1]`'s text?* |
| **How enforced** | Match LLM chunk IDs against the current turn's retrieved `Map`; copy `documentId`, `documentName`, `pageStart`, `pageEnd`, `excerpt` **strictly from PostgreSQL** (never trust LLM-printed titles/pages); validate `1 <= pageStart <= pageEnd <= page_count`; drop unknown IDs. | Strict system prompt instructing abstention + explicit uncertainty phrases when evidence is weak; **separate Phase 9 evaluation** scoring claim-to-source support (manual `0–2` rubric + optional LLM-as-judge checked manually). |
| **What it CANNOT guarantee** | Does **not** prove prose matches `[C1]` semantically! | Cannot promise **zero** hallucinations — only reduces risk and measures it honestly. |

---

## 8. API Contracts (All Behind `authenticate`)

| Method | Endpoint | Purpose | Key Status Codes |
| --- | --- | --- | --- |
| `POST` | `/api/documents/:id/process` | Initial ingestion for **`uploaded` documents ONLY** (`active_ingestion_id IS NULL`, `processing_attempt_id IS NULL`) | `202` accepted, `404`, `409` on `processing`/`failed`/`ready` |
| `POST` | `/api/documents/:id/retry` | Retry **`failed` initial ingestion ONLY** (`status = 'failed'`, `active_ingestion_id IS NULL`, `processing_attempt_id IS NULL`, `processing_attempts < MAX_PROCESSING_ATTEMPTS`) | `202` accepted, `404`, `409` on `uploaded`/`processing`/`ready` or attempts exhausted |
| `POST` | `/api/documents/:id/reprocess` | Safe reprocessing for **`ready` documents ONLY** (`status = 'ready'`, `active_ingestion_id IS NOT NULL`, `processing_attempt_id IS NULL`; old chunks stay live!) | `202` accepted, `404`, `409` on `uploaded`/`processing`/`failed` or active reprocess |
| `GET` | `/api/documents/:id/status` | Poll `status`, `isReprocessing`, `error_message`, `last_processing_error`, `processing_started_at`, `page_count`, `chunk_count`, `processed_at` | `200`, `404` |
| `GET` | `/api/tutor/conversations?documentId=...` | List user's conversations for an owned PDF | `200`, `404` |
| `POST` | `/api/tutor/conversations` | Create conversation for an owned `ready` PDF | `201`, `404`, `409` if not `ready` |
| `GET` | `/api/tutor/conversations/:id/messages` | Load ordered messages + stored provenance-verified `sources` | `200`, `404` |
| `POST` | `/api/tutor/conversations/:id/messages` | Embed → exact cosine retrieve → abstain OR generate → verify provenance → persist | `200`, `400`, `404`, `409`, `429`, `502`/`504` |
| `DELETE` | `/api/tutor/conversations/:id` | Delete owned conversation (cascades messages) | `200`, `404` |

*(Security details, prompt-injection limits, privacy/egress, and rate limits: see [security.md](security.md).)*

---

## 9. Scalability Roadmap (Current vs. Future)
- **Now (Phases 1–9):** React + Vite → Node.js/Express modular RAG services → in-process async worker (`concurrency = 2`, heartbeat lease + fencing token) → Supabase PostgreSQL (`pgvector`, exact search) + Supabase Storage + Gemini API. Zero Redis/queues, zero Python, zero LangChain/LlamaIndex.
- **Future Triggers (Only When Measured):**
  - **HNSW index:** Filtered candidate pool grows large / exact `p95` latency breaches target.
  - **Worker process + Redis + BullMQ (or `pg-boss`):** `>= 2` backend instances, large-PDF queues affecting HTTP latency, or durable crash-proof retries/DLQ required.
  - **Python ML service:** OCR/scanned PDFs (`Docling`/`Marker`), local cross-encoder reranking, or local embeddings.
  - **Hybrid search (`tsvector` + RRF) / reranking / query rewriting:** Phase 9 Recall@K exposes specific keyword or ranking gaps.
