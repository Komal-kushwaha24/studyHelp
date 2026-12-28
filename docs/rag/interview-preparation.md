# StudyHelp RAG — AI / GenAI Engineer Interview Preparation

> **Honesty Boundary:** As of `2026-12-28` (`main` @ `6aa3796`), **Phase 1 (`storage.provider.js` + `pdfExtraction.service.js` backed by `unpdf@3.1.0`) is implemented and unit-tested (`148/148` backend tests)**, alongside Auth, PDF upload/CRUD/signed URLs, Study Sessions, and React UI shell. **Phases 2–9 are NOT implemented yet.** See [phases/phase-01-pdf-extraction.md](phases/phase-01-pdf-extraction.md) for the Phase 1 60–90s interview pitch.

## 1. Core Fundamentals

### Q1. What is RAG and why not send the entire PDF to Gemini?
- RAG retrieves only the Top-K relevant chunks so every answer is lower cost, lower latency, less affected by "lost-in-the-middle" degradation, and carries precise page provenance. Tiny 2-page PDFs can fit full context cheaply; textbooks and multi-turn tutoring need RAG.

### Q2. How do embeddings and cosine similarity work?
- Embeddings map text to dense vectors where semantic similarity corresponds to directional closeness. `pgvector`'s `<=>` computes cosine distance (`1 - cosine_similarity`), ignoring document-length magnitude differences. Document and query vectors **must** use the exact same model and dimensions (`gemini-embedding-001` at `1536`).

### Q3. Why exact vector search first instead of immediately creating an HNSW index? *(Revised — Issue 1)*
- Most students' queries filter down to **one PDF (`~20–500` chunks estimated)**. Exact scan over hundreds of vectors is *expected* to be fast (hypothesis — **not yet benchmarked**; verify with Phase 9 `EXPLAIN (ANALYZE, BUFFERS)`), gives **100% recall**, uses **zero index RAM/build/write overhead**, and avoids filtered-HNSW recall drops (where tight `WHERE user_id = $1 AND document_id = $2` selectivity can starve HNSW graph traversal). We keep `vector(1536)` HNSW-compatible (`<= 2,000` dims) and add HNSW **only after benchmarking shows exact `p95` breaching budget**.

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
- Separate **retrieval** (`Recall@K`, `Precision@K`, `MRR`), **provenance** (valid IDs + exact page numbers), and **generation** (claim-level **Faithfulness**, **Answer Relevance**, **Refusal Accuracy**). Change one parameter at a time (`400` vs `700` tokens, `K=3` vs `5`, threshold sweep) and record actual numbers — never treat `700`/`100` as magic truths.
