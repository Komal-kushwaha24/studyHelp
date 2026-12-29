# ADR-009: Background Processing, Safe Reprocessing State Machine & Stale Job Recovery

- **Status:** **Accepted & Live-DB Verified (`2026-12-29`, implemented in Phase 6)**
- **What Changed from Initial Draft:**
  1. Resolved the reprocessing contradiction: `ready` documents can now be safely reprocessed via **`POST /api/documents/:id/reprocess`** using **versioned staging + atomic swap (`active_ingestion_id`)** — previously valid chunks remain live until the new run succeeds!
  2. Replaced naive elapsed-time stale detection with a **heartbeat lease (`processing_heartbeat_at`, `30s` updates, `5 min` expiration) + fencing token (`processing_attempt_id`) + bounded `processing_attempts` (`3`)** so slow legitimate PDFs are never falsely killed and zombie attempts cannot overwrite newer commits.
- **Context:** StudyHelp runs on a single Node.js + Express backend with zero Redis/BullMQ/Kafka. Existing `documents.status` enforces `CHECK (status IN ('uploaded', 'processing', 'ready', 'failed'))`.
- **Problem:** Run slow ingestion asynchronously outside HTTP requests, prevent concurrent double-processing, support safe reprocessing of `ready` docs without deleting valid data prematurely, and recover from server restarts — **without adding a message queue yet**.
- **Options Considered:**
  1. **Synchronous inside `POST /api/documents`:** Risks HTTP timeouts and ties upload success to Gemini uptime.
  2. **In-process async + naive `WHERE status IN ('uploaded','failed')` + delete-then-insert:** Rejected — blocks reprocessing `ready` docs, risks wiping valid data on mid-run failure, and naive `started_at` timeout kills legitimate long PDFs.
  3. **In-process async behind worker-extractable `ingestion.service.js` + `active_ingestion_id` staging swap + `processing_attempt_id` fencing token + `processing_heartbeat_at` lease + concurrency cap (`2`).**
  4. **Redis + BullMQ / RabbitMQ / Kafka worker:** Durable distributed broker, DLQ, multi-instance safety — premature infra/cost/ops overhead for current single-node MVP.
- **Final Decision:** **Option 3 — In-process async with versioned atomic swap, heartbeat lease, fencing token, and bounded retries (no queue yet).**
- **Why This Decision Was Selected:** Keeps uploads fast and independent of Gemini, preserves 100% of previously valid chunks during failed reprocessing, protects against concurrent duplicates and zombie writes, reuses the existing 4-state `documents.status` constraint, and extracts cleanly into a BullMQ consumer later without rewriting RAG logic.
- **Advantages:** \$0 extra infra, zero data loss on failed reprocess, crash-recoverable stale leases, never falsely terminates actively heartbeating long jobs, clean separation from HTTP lifecycle.
- **Disadvantages:**
  - Server crash/restart kills in-flight Node promises (recovered on next startup/reclaim check once heartbeat lease expires).
  - Heavy PDF parsing shares Express CPU/RAM (bounded by `20 MB` cap, `MAX_PDF_PAGES=200`, concurrency cap `2`).
  - No distributed job coordination across `>= 2` backend instances.
- **Trade-offs:** Slightly lower crash durability and single-node throughput ceiling accepted for drastically lower operational complexity right now.
- **Consequences:**
  1. **Explicit-state atomic claims (strict endpoint separation):**
     - `POST /api/documents/:id/process` → `status = 'uploaded' AND active_ingestion_id IS NULL AND processing_attempt_id IS NULL` ONLY.
     - `POST /api/documents/:id/retry` → `status = 'failed' AND active_ingestion_id IS NULL AND processing_attempt_id IS NULL AND processing_attempts < MAX_PROCESSING_ATTEMPTS` ONLY.
     - `POST /api/documents/:id/reprocess` → `status = 'ready' AND active_ingestion_id IS NOT NULL AND processing_attempt_id IS NULL` ONLY (keeps `status = 'ready'`).
     - Concurrent requests race on PostgreSQL row-level locking; only one returns `202`, the other matches `0` rows → `409 Conflict`. HTTP endpoints never steal expired leases directly.
  2. **Fenced staged writes & orphan cleanup:** Every staged batch `INSERT` checks `EXISTS (SELECT 1 FROM documents WHERE id = $docId AND user_id = $userId AND processing_attempt_id = $attemptId)` inside PostgreSQL (aborting immediately on `0` rows); heartbeats and final atomic swap commit enforce `AND processing_attempt_id = $attemptId`; failure rollback deletes ONLY `ingestion_id = $attemptId AND ingestion_id IS DISTINCT FROM active_ingestion_id`. Orphan cleanup sweeps only rows matching neither `active_ingestion_id` nor `processing_attempt_id`.
  3. **Automatic startup & optional periodic recovery:** `recoverStaleProcessingJobs()` runs explicitly (a) on `backend/src/server.js` startup (`try/catch` guarded so DB blips never crash unrelated auth routes) and (b) optionally on a `.unref()`'d periodic `setInterval` (e.g., `5 min`, cleared on shutdown). Each expired-lease doc is processed idempotently in its own transaction using `FOR UPDATE SKIP LOCKED` + matching observed `processing_attempt_id`: initial failures transition to `'failed'`; reprocess failures keep `'ready'` + old `active_ingestion_id` intact with `last_processing_error`.
  4. All external calls (Storage download, Gemini embed) stay **outside** DB transactions. Retrieval filters `AND c.ingestion_id = d.active_ingestion_id`. *(Optional future UI polish: add explicit `'reprocessing'` status value only if a distinct DB status label is needed beyond derived `isReprocessing = status === 'ready' && processing_attempt_id !== null`.)*
- **Conditions That Could Justify Adding Redis + BullMQ (or `pg-boss`) Later:**
  - Running `>= 2` backend instances behind a load balancer.
  - Sustained large-textbook / batch-folder / OCR workloads impacting Express API latency.
  - Requirement for guaranteed durable retries, priority queues, scheduled jobs, or dead-letter observability.
