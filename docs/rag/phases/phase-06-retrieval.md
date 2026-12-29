# Phase 6 — Safe Ingestion State Machine, Heartbeat Lease & Exact Cosine Retrieval

**Status:** Done, unit-tested (`176 / 176` backend tests), and **live DB integration-verified** (`8 / 8` rolled-back checks, `2026-12-29`)

---

## 1. What this phase does (in plain English)

Phase 6 connects Phases 1–5 together into one safe, real pipeline:
1. **Ingestion (`ingestion.service.js` + `document.repository.js` + `chunk.repository.js`):**
   Downloads a PDF from Storage → extracts pages → cleans text → chunks text → embeds batches via Gemini → saves chunks safely under a private `ingestion_id` → swaps them live atomically.
2. **Safe endpoints (`ragIngestion.controller.js` + `document.routes.js`):**
   - `POST /api/documents/:id/process` — starts processing an **`uploaded`** PDF only.
   - `POST /api/documents/:id/retry` — retries a **`failed`** initial ingestion only (up to `3` attempts).
   - `POST /api/documents/:id/reprocess` — reprocesses an already-**`ready`** PDF safely (old chunks stay live until the new run finishes!).
   - `GET /api/documents/:id/status` — returns safe progress/error metadata (hides `storage_path` and `user_id`).
3. **Automatic stale-job recovery (`server.js`):**
   Cleans up interrupted jobs whose heartbeat stopped updating — once on backend startup and every `5` minutes in the background.
4. **Exact cosine retrieval (`retrieval.service.js`):**
   Turns a student's question into a `1536`-dim query vector and returns the Top-K closest **live** chunks from that owned PDF.

```text
POST /process | /retry | /reprocess
  -> atomic SQL claim (explicit allowed-state WHERE)
  -> 202 Accepted immediately (runs async in background, max 2 concurrent)
     ├── 30s heartbeat keeps lease alive
     ├── Download -> Extract -> Clean -> Chunk -> Embed (NO open DB transaction!)
     ├── Fenced batch INSERT (checks processing_attempt_id before every batch)
     └── Atomic swap commit (active_ingestion_id = attemptId, delete old rows)

Student Question
  -> retrieval.service.js: embedQuery (RETRIEVAL_QUERY)
  -> exact cosine search WHERE user_id, document_id, status='ready', ingestion_id = active_ingestion_id
  -> Top-K chunks with similarity scores and pageStart..pageEnd
```

---

## 2. Why strict endpoint separation & atomic SQL claims?

| Endpoint | Allowed state | Why separate? |
| --- | --- | --- |
| `POST /:id/process` | `uploaded` (`active_ingestion_id IS NULL`, `processing_attempt_id IS NULL`) | First-time run only — accidental double-clicks return `409 Conflict` immediately. |
| `POST /:id/retry` | `failed` initial (`active_ingestion_id IS NULL`, `processing_attempts < 3`) | Retries failed first runs without infinite quota-burning loops. |
| `POST /:id/reprocess` | `ready` (`active_ingestion_id IS NOT NULL`, `processing_attempt_id IS NULL`) | Re-indexes a working PDF while keeping existing answers 100% live until the swap succeeds. |

**Why not just check `if (doc.status === 'uploaded')` in JavaScript?**
Two requests arriving at the same millisecond would both pass the JS check and process the same PDF twice! Putting the allowed state directly inside the PostgreSQL `UPDATE ... WHERE ...` makes the database lock the row so **only one caller wins (`202`)** and the second gets `0` rows (**`409`**).

---

## 3. Why **heartbeat lease + fencing token + staging swap**?

| Problem | How Phase 6 solves it |
| --- | --- |
| **Long 180-page PDF takes > 5 minutes** | Worker sends a lightweight heartbeat every `30s` (`processing_heartbeat_at`). Recovery only treats a job as stale when the heartbeat stops for `> 5 min` — active jobs are **never** killed falsely. |
| **Server crashes mid-job** | `recoverStaleProcessingJobs()` runs on `server.js` startup (+ `.unref()`'d 5-min timer) using `FOR UPDATE SKIP LOCKED`, one isolated transaction per doc, matching the observed expired token. |
| **Delayed "zombie" worker wakes up after lease expired** | Every staged batch `INSERT` checks `SELECT id ... WHERE processing_attempt_id = $3 FOR SHARE`, and commit/failure/heartbeat all check `AND processing_attempt_id = $3`. A zombie writes **`0` rows** and exits cleanly! |
| **Reprocess fails halfway (e.g., Gemini `429`)** | Failed chunks are staged under the new `attemptId`, so rollback deletes **only** those staged rows, sets `last_processing_error`, and keeps `status = 'ready'` + all old `active_ingestion_id` chunks **untouched**! |
| **External HTTP calls stalling Postgres** | Storage download, PDF parsing, and Gemini embeddings run **outside** DB transactions. |

---

## 4. Why exact cosine search + `minSimilarity = 0` default right now?

- Exact cosine search (`1 - (c.embedding <=> $3::vector)`) pre-filtered by `(user_id, document_id, status='ready', active_ingestion_id)` guarantees **100% exact recall** and zero leakage of other users' PDFs or staged chunks.
- `DEFAULT_RAG_MIN_SIMILARITY` is intentionally **`0`** (no guessed cutoff!) until Phase 9 measures real textbook vs off-topic questions and picks an evidence-backed threshold.
- `rateLimiter` (`15 req/min` per user) protects Gemini embedding quota on `/process`, `/retry`, and `/reprocess`.

---

## 5. Files created & modified

- **Updated:** [rag.js](../../../backend/src/config/rag.js) & [.env.example](../../../.env.example) — added `resolveIngestionConfig()`, `resolveRetrievalConfig()`, non-secret defaults.
- **Added:** [document.repository.js](../../../backend/src/repositories/document.repository.js) — `toPublicDocumentStatus()`, 3 explicit-state claims, heartbeat, atomic swap commit, safe failure rollback, stale-job recovery.
- **Added:** [chunk.repository.js](../../../backend/src/repositories/chunk.repository.js) — `formatVectorLiteral()`, fenced `insertStagedChunkBatch()`, `cleanupOrphanedStagedChunks()`, `searchSimilarChunksExact()`.
- **Added:** [ingestion.service.js](../../../backend/src/services/rag/ingestion.service.js) — worker-extractable `runClaimedJob()`, concurrency cap (`2`), `30s` heartbeat, `recoverStaleProcessingJobs()`, safe error mapper.
- **Added:** [retrieval.service.js](../../../backend/src/services/rag/retrieval.service.js) — `retrieveRelevantChunks()`.
- **Added:** [ragIngestion.controller.js](../../../backend/src/controllers/ragIngestion.controller.js) — 4 protected HTTP handlers.
- **Updated:** [document.routes.js](../../../backend/src/routes/document.routes.js) — mounted `/status`, `/process`, `/retry`, `/reprocess` (with rate limiter, before `/:id`).
- **Updated:** [server.js](../../../backend/src/server.js) — wired startup `runSafeStaleRecovery()` (`try/catch` guarded) + `.unref()`'d periodic sweep cleared on `SIGTERM`/`SIGINT`.
- **Added:** [rag-ingestion.test.js](../../../backend/test/rag-ingestion.test.js) — `7` unit/route tests.

---

## 6. Actual verification (`2026-12-29`)

### Unit & Route Tests (`Push-Location backend; npm test; Pop-Location`)
- **`176 / 176` passed, `0` failed (`5.51s`)** (`169` previous + `7` new Phase 6 tests):
  - `toPublicDocumentStatus` hides private keys and derives `isReprocessing`
  - Strict state enforcement (`409`), cross-user (`404`), concurrent race (`[202, 409]`), exhausted retry attempts (`409`), status DTO (`200`)
  - Fenced-out staged insert aborts cleanly without committing or failing the doc
  - `recoverStaleProcessingJobs` counts initial/reprocess/skipped recoveries and orphan cleanup
  - `chunkRepository` `FOR SHARE` blocks zombie writes; exact cosine SQL pre-filters owner/doc/ready/active generation; `NaN` rejected
  - `retrievalService` embeds query & returns rounded similarity + page range
  - `documentRepository` SQL uses explicit allowed-state predicates; safe error mapper strips secrets

### Live Supabase PostgreSQL Integration Check (rolled-back tx — zero test rows left!)
- **8 / 8 checks passed (`true`):**
  - `initialClaimOnce: true`
  - `heartbeatFenced: true`
  - `fencedInsert: true`
  - `commitReady: true`
  - `reprocessLiveIsolation: true` *(old live chunks served while staged chunks exist; cross-user returns `0` rows!)*
  - `failedReprocessPreservedLive: true`
  - `staleRecoveryIdempotent: true`
  - `orphanCleanupSafe: true`
- **Live row counts after rollback:** `users: 7`, `documents: 5`, `document_chunks: 0`.

---

## 7. Trade-offs & honest limitations

- **In-process background execution:** A sudden crash/restart interrupts running promises until startup/periodic recovery reclaims the expired lease (`5 min`).
- **Concurrency cap is per-process (`2`):** Works cleanly on a single Express instance; returns `503` when busy so jobs don't silently pile up in RAM.
- **No answer generation or chat UI yet:** `retrieval.service.js` returns chunks — Phase 7 builds grounded Gemini answers + citation provenance, and Phase 8 wires `/api/tutor/*` + React UI.
- **Similarity cutoff not calibrated yet:** `RAG_MIN_SIMILARITY = 0` until Phase 9 sweeps real textbook questions.

---

## 8. Quick interview recap (60–90 seconds)

> *"In Phase 6, I connected extraction, cleaning, chunking, embeddings, and `pgvector` into a safe modular ingestion and retrieval pipeline. Instead of generic status checks in JS, I used three explicit-state atomic SQL `UPDATE` claims—`/process` for `uploaded`, `/retry` for `failed` initial runs under a retry cap, and `/reprocess` for `ready` documents—so concurrent clicks produce one `202` and one `409`. All heavy I/O runs outside database transactions with a `30s` heartbeat lease, a `processing_attempt_id` fencing token checked inside `FOR SHARE` on every staged chunk batch insert, and an atomic swap commit that deletes old chunks only after the new generation succeeds. On failure or server restart, recovery runs explicitly on startup and on a `.unref()`'d periodic sweep using `FOR UPDATE SKIP LOCKED`, preserving live chunks during failed reprocessing. Retrieval runs exact cosine search pre-filtered strictly by owner, document, `ready`, and `active_ingestion_id`. All 176 backend tests and 8/8 live rolled-back PostgreSQL checks passed."*
