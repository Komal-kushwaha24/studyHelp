# StudyHelp RAG — AI / GenAI Engineer Interview Preparation

> **Honesty Boundary (`2026-12-29`):** **Phases 1–9 are implemented and verified** (`183 / 183` backend tests, live Supabase `pgvector 0.8.2` + composite-FK DB checks, real `17`-Q retrieval eval, `8`-Q generation eval, **`3 / 3` live prompt-injection fixtures**, `EXPLAIN (ANALYZE, BUFFERS)` benchmark, frontend ESLint & Vite build exit `0`). Only an optional manual `Ctrl+C` process-kill restart test remains unexecuted. See [phases/phase-09-testing-and-evaluation.md](phases/phase-09-testing-and-evaluation.md) for the complete 60–90s portfolio pitch.

## 1. Core Fundamentals

### Q1. What is RAG and why not send the entire PDF to Gemini?
- RAG retrieves only the Top-K relevant chunks so every answer is lower cost, lower latency, less affected by "lost-in-the-middle" degradation, and carries precise page provenance. Tiny 2-page PDFs can fit full context cheaply; textbooks and multi-turn tutoring need RAG.

### Q2. How do embeddings and cosine similarity work?
- Embeddings map text to dense vectors where semantic similarity corresponds to directional closeness. `pgvector`'s `<=>` computes cosine distance (`1 - cosine_similarity`), ignoring document-length magnitude differences. Document and query vectors **must** use the exact same model and dimensions (`gemini-embedding-001` at `1536`).

### Q3. Why exact vector search first instead of immediately creating an HNSW index? *(Measured in Phase 9!)*
- Most students' queries filter down to **one PDF (`~20–500` chunks)**. In our **live Supabase `pgvector 0.8.2` benchmark (`vector(1536)`)**, filtered exact search stayed **`0.32–0.37 ms` (`p95`)** with **`100%` recall** at both `500` and `2,000` rows — and even with a **`16 MB` HNSW index** (`3,150 ms` build) present, PostgreSQL's planner still picked B-tree + Sort! Meanwhile global HNSW (`ef_search=40`) dropped to **`40%` Recall@5** on uniform random 1536-dim vectors. We keep `vector(1536)` HNSW-compatible (`<= 2,000` dims) and add HNSW **only after real scale benchmarks show exact `p95` breaching budget**.

### Q4. What is the difference between citation provenance and answer faithfulness? *(Revised — Issue 2)*
- **Citation provenance** verifies that `[C1]` truly belongs to the retrieved DB chunk map and copies document title/pages straight from PostgreSQL.
- **Answer faithfulness** checks whether the *claims written in the prose* are genuinely supported by `[C1]`'s text.
- An LLM can emit a **valid** `[C1]` yet still misquote it or sneak in outside knowledge — so provenance validation alone **never** proves zero hallucinations! We combine abstention prompts, low temp, provenance validation, uncertainty messaging, and separate Phase 9 claim-level faithfulness evaluation.

### Q5. Are XML `<document_context>` delimiters enough to stop prompt injection? *(Revised — Issue 3)*
- **No!** Uploaded PDFs are untrusted input. Models read `systemInstruction` and retrieved text in the same attention window, so delimiters reduce confusion rather than guarantee immunity. Real security comes from **blast-radius containment**: separate system role, zero tools/secrets/DB privileges exposed to the LLM, strict server-side citation validation, and adversarial PDF tests. Never claim 100% prompt-injection prevention.

### Q6. Why `pgvector` on Supabase vs Pinecone/Qdrant/FAISS?
- Keeps metadata, ownership FKs, ACID transactions, cascade deletes, and vector search inside **one database** — zero dual-write sync bugs and \$0 extra infrastructure. Migrate to a dedicated vector cluster only at tens of millions of chunks or heavy concurrent QPS.

### Q7. Why Node.js ES modules instead of Python initially?
- StudyHelp's Basic RAG is **I/O-bound** (remote Gemini HTTPS API + Postgres `pgvector`), not CPU/GPU ML training. One runtime means shared auth, Zod, `pg` pool, and `node --test`. Introduce Python later only for heavy local ML/OCR/layout models (`Docling`, `Marker`, local cross-encoder reranking).

---

## 2. Architecture, Reliability & Security Scenarios

### Q8. How do you safely reprocess an already-`ready` PDF without breaking live queries? *(Revised — Issue 4)*
- Use **versioned staging + atomic swap** instead of deleting old chunks first:
  - Keep `documents.status = 'ready'` while assigning a new `processing_attempt_id`.
  - Stage new chunks under `ingestion_id = newAttemptId`. Retrieval filters `AND c.ingestion_id = d.active_ingestion_id`, so old valid chunks keep serving queries!
  - On success: one DB transaction swaps `active_ingestion_id = newAttemptId`, deletes old `ingestion_id` chunks, clears claim columns.
  - On failure: delete ONLY staged `newAttemptId` rows, write `last_processing_error`, and **leave all old valid chunks live**.

### Q9. How do you recover stuck background jobs after a server restart without falsely killing a slow legitimate job? *(Revised — Issue 5)*
- Use a **heartbeat lease + fencing token** (`processing_attempt_id` + `processing_heartbeat_at`):
  - Active job updates `processing_heartbeat_at` every `30s` between batches.
  - A job is stale only when `now() - processing_heartbeat_at > 5 min` — NOT just because total elapsed time passed 10 min (which would kill a legitimate 180-page PDF!).
  - Every staged batch `INSERT`, heartbeat, commit, and rollback checks `AND processing_attempt_id = $attemptId` (fencing token) — a delayed zombie attempt inserts/updates `0` rows and aborts immediately if another recovery/worker reclaimed the document.
  - `recoverStaleProcessingJobs()` runs explicitly on `server.js` startup (+ optional `.unref()`'d periodic `5 min` interval) using `FOR UPDATE SKIP LOCKED`, one transaction per expired doc, matching the observed expired token so recovery is idempotent; orphan cleanup removes only non-live, non-claimed `ingestion_id` chunks.
  - Bounded `processing_attempts` prevents infinite retry loops; endpoints stay strictly separated (`/process` = `uploaded`, `/retry` = initial `failed`, `/reprocess` = `ready`).

### Q10. How do you guarantee at the database layer that User B's message can never attach to User A's conversation? *(Revised — Issue 6)*
- Add `UNIQUE (user_id, id)` on `public.tutor_conversations` and replace the standalone `conversation_id` FK on `public.tutor_messages` with a **composite foreign key**: `FOREIGN KEY (user_id, conversation_id) REFERENCES public.tutor_conversations(user_id, id) ON DELETE CASCADE`. Same pattern between `public.documents` and `document_chunks` / `tutor_conversations`. PostgreSQL itself rejects any cross-user link — even if application code has a bug or connects as a `BYPASSRLS` role!

### Q11. What happens if Gemini embedding fails halfway through a PDF?
- All embeddings run outside DB transactions; chunk staging + atomic commit happen safely under `new_attempt_id`. Partial failures leave zero broken chunks live, roll back staged rows, record safe error message, and support bounded retries.

### Q12. When would you move from in-process async to Redis + BullMQ?
- When running `>= 2` backend instances behind a load balancer, processing heavy concurrent PDF/OCR queues that starve the Express event loop, or needing durable crash-proof retries, priority scheduling, and dead-letter queues.

### Q13. How do you distinguish real RAG requirements from unrelated backend tech debt? *(Revised — Issue 7)*
- During our `2026-12-28` audit we kept unrelated existing bugs (`database.js` `?sslmode=require` stripping `ssl.ca`, `errorHandler.js` global `23505` email message, `deleteDocument` HTTP call inside `withTransaction`, and PR #6 doc drift) in a **separate maintenance track** rather than tangling them into RAG feature PRs!

### Q14. How do you evaluate chunk size, overlap, and retrieval quality experimentally?
- Separate **retrieval** (`Recall@K`, `Precision@K`, `MRR`), **provenance** (valid IDs + exact page numbers), and **generation** (manual **Faithfulness**, **Answer Relevance**, **Refusal Accuracy**). On our 16-page CN PDF (`700/100`, `K=5`), we measured `Recall@3 = 1.0`, `Recall@5 = 1.0`, `MRR = 1.0`, `Precision@5 = 0.4571`, `3/3` off-syllabus refusals, and a clear top-1 similarity gap (`0.42–0.52` vs `0.65–0.72`). **Real catch:** automated provenance reported `1.0`, yet manual reading of `Q12` caught a silent regex bug dropping grouped `[C1, C2]` citations — now fixed and regression-tested!
