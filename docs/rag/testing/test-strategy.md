# StudyHelp RAG — Test Strategy

**Executed Baseline (`2026-12-29`, after Phase 8):**
- `Push-Location backend; npm test; Pop-Location`: **EXECUTED — `182 / 182` passed (`0` fail, `5.27s`)** *(140 existing + 8 P1 + 7 P2 + 7 P3 + 7 P4 + 7 P6 + 5 P7 + 1 P8 multi-assertion API suite).*
- Live Gemini smoke tests: **Phase 4 (`gemini-embedding-001` `1536` dims)** + **Phase 7 (`gemini-3-flash-preview` grounded `[C1]`, injection resistance, honest refusal)** **passed**.
- Live Supabase PostgreSQL checks (rolled-back tx): **Phase 5 (`7 / 7`)** + **Phase 6 (`8 / 8`)** + **Phase 8 (`4 / 4`)** **passed**.
- Frontend checks (`Push-Location frontend; npm run lint; npm run build; Pop-Location`): **EXECUTED — ESLint exit `0` (`0` errors, `0` warnings) & Vite build exit `0` (`5.09s`, `626.10 kB`)**.
- **Phase 9 tests below:** **PLANNED — NOT EXECUTED YET**.

Never mix planned tests with executed results. Mark `[x]` only after running the command and recording the real pass/fail count.

---

## Planned Test Matrix (Phases 1–9)

### 1. Extraction, Cleaning & Chunking (Phases 1–3, Unit)
- [x] *Executed (`2026-12-28`, `pdf-extraction.test.js`):* Digital multi-page PDF preserves exact 1-indexed page numbers and metadata (real `unpdf@3.1.0` parse).
- [x] *Executed (`2026-12-28`):* Non-binary input, empty `0`-byte buffer (`EmptyPdfError`), corrupted bytes (`InvalidPdfError`), blank born-digital PDF (`EmptyPdfError`), and `PasswordException` fail safely.
- [x] *Executed (`2026-12-28`):* Scanned/image-only PDF (`inspectPages` mock) fails with `ScannedPdfError`.
- [x] *Executed (`2026-12-28`):* Oversized PDF (`> maxBytes` / `> maxPages`) fails with `PdfLimitError` before text extraction, and `pdf.destroy()` runs in `finally`.
- [x] *Executed (`2026-12-28`):* Page-array length mismatch rejected; corrupt metadata tolerated; `storage.provider.js` downloads `Blob` → `Buffer` and rejects blank path / propagates safe `statusCode`.
- [x] *Executed (`2026-12-28`, `text-cleaning.test.js`):* Repeated header/footer removed on `>= 4`-page PDF without stripping body matches, headings (`Theorem 1..4`), math symbols, `x -\ny`, `Self-\nAttention`, or code indentation; skipped on `1–3`-page PDFs; empty page entries keep original `pageNumber`; custom frequency & invalid-input check pass.
- [x] *Executed (`2026-12-28`, `chunking.test.js`):* Packs paragraphs within `targetTokens`, monotonic `chunkIndex`, zero empty chunks, blank page skipping without shifting `pageStart`/`pageEnd`, sentence/word-aligned overlap incl. oversized paragraphs (zero duplicate trailing chunk), heading propagation, hard char fallback on unbroken strings, tiny/empty PDF handling, invalid bounds & env config check.

### 2. Embeddings & Provider Resilience (Phase 4, Unit + Live Smoke Verified)
- [x] *Executed (`2026-12-29`, `gemini-provider.test.js` + live smoke):* Batch embedding calls `ai.models.embedContent({ contents: [...] })` (never non-existent `batchEmbedContents`); live check verified `gemini-embedding-001`, `outputDimensionality: 1536`, `RETRIEVAL_DOCUMENT` + `title`, `RETRIEVAL_QUERY`, `countTokens` (`10`), and active Flash model IDs (`gemini-flash-latest`, `gemini-3-flash-preview`, `gemini-3.1-flash-lite`; `gemini-2.5-flash` returned `404`).
- [x] *Executed (`2026-12-29`):* Wrong length, `NaN`, `Infinity`, zero-norm, and batch count mismatch rejected cleanly.
- [x] *Executed (`2026-12-29`):* `429` / `503` retries with exponential backoff + jitter; `401` fails fast without leaking API key; `TimeoutError` maps to `504` / `GEMINI_TIMEOUT`; missing key throws `GeminiConfigError`.

### 3. Database Ownership & Composite FKs (Phases 5 & 8, DB Integration)
- [x] *Executed (`2026-12-29`, live Supabase rolled-back tx):* Inserting `document_chunks` with `(userB, docA)` rejected by composite FK (`23503`).
- [x] *Executed (`2026-12-29`, live Supabase rolled-back tx):* Inserting `tutor_conversations` with `(userB, docA)` rejected by composite FK (`crossUserConvBlocked: true`).
- [x] *Executed (`2026-12-29`, live Supabase rolled-back tx):* Inserting `tutor_messages` with `(userB, conversationA)` rejected by composite FK (`crossUserMessageBlocked: true`), and non-array `sources` rejected (`nonArraySourcesBlocked: true`).
- [x] *Executed (`2026-12-29`, live Supabase rolled-back tx):* Deleting a document cascades `document_chunks` (live + staged) AND `tutor_conversations` + `tutor_messages` (`cascadeDeleteDocToChat: true`).
- [x] *Executed (`2026-12-29`, `tutor-api.test.js`):* `/api/tutor/*` enforces `401` unauth, `400` invalid query UUID & strict Zod, `409` unprocessed PDF, `404` cross-user list/read/message/delete, reload persistence, auto-title, `504` timeout mapping, and delete.
- [x] *Executed (`2026-12-29`, live Supabase rolled-back tx):* Staged reprocessing chunks (`new_attempt_id`) coexist cleanly with live chunks (`active_ingestion_id`) under `UNIQUE (document_id, ingestion_id, chunk_index)`; duplicate `(document_id, ingestion_id, chunk_index)` rejected (`23505`), `page_end < page_start` rejected (`23514`), `vector(768)` rejected (`22000`), and exact cosine query excludes staged rows & orders closest first.

### 4. Concurrency, Safe Reprocessing, Stale Lease & Server Restart (Phase 6, Unit + Live Rolled-Back DB Verified)
- [x] *Executed (`2026-12-29`, `rag-ingestion.test.js`):* **Endpoint state enforcement:** `/process` rejects `failed`/`ready` (`409`), `/retry` rejects `uploaded`/`ready`/exhausted-attempts (`409`), `/reprocess` rejects `uploaded`/`failed` (`409`).
- [x] *Executed (`2026-12-29`, unit + live DB):* **Concurrent document processing:** two simultaneous claims allow **only one** atomic claim (`[202, 409]` / second returns `null`).
- [x] *Executed (`2026-12-29`, unit + live DB):* **Fenced staged chunk inserts:** stale worker token (`FOR SHARE` check) inserts **`0` chunks** (`fencedOut: true`) and aborts cleanly.
- [x] *Executed (`2026-12-29`, live DB):* **Scoped rollback & orphan cleanup:** failed `/reprocess` deletes ONLY staged chunks, records `last_processing_error`, keeps `status = 'ready'` + live chunks intact; orphan cleanup sweeps only unreferenced non-live, non-claimed chunks.
- [x] *Executed (`2026-12-29`, unit + live DB):* **Stale recovery & idempotency:** expired heartbeat lease recovered cleanly (`reprocess_preserved_ready`), running twice is idempotent (`recovered: false`). *(Full real server-restart E2E still planned in Phase 9.)*
- [ ] *Planned (Phase 9):* **Simulated full process restart E2E:** stop/restart Express while a real PDF job is mid-run.

### 5. Retrieval, Exact-vs-HNSW Benchmarking & Filtered Search (Phases 6 & 9)
- [ ] *Planned:* **Filtered vector search:** SQL returns strictly `user_id = $1 AND document_id = $2 AND status = 'ready' AND c.ingestion_id = d.active_ingestion_id`. Staged chunks from an in-progress reprocess never appear.
- [ ] *Planned:* **Cross-user access:** User B gets `404` / `0` rows on User A's `/process`, `/retry`, `/reprocess`, `/status`, retrieval, conversations, and messages.
- [ ] *Planned:* **Retrieval recall:** expected page appears in Top-K on benchmark dataset (`Recall@K`, `Precision@K`, `MRR`).
- [ ] *Planned:* **Exact search vs HNSW benchmark:** run `EXPLAIN ANALYZE` on synthetic/real dataset tiers (e.g., `500`, `5k`, `50k` chunks) comparing exact cosine scan latency/100% recall vs HNSW build time, index size, filtered recall, and `p95` query latency.

### 6. Citation Provenance, Faithfulness, Abstention & Prompt Injection (Phases 7–9)
- [x] *Executed (`2026-12-29`, `rag-generation.test.js` + live `gemini-3-flash-preview`):* **Citation provenance:** fabricated `[C99]` & out-of-range page (`pageEnd > pageCount`) dropped and stripped; valid `[C1]` metadata copied strictly from DB `chunkMap`; `ungroundedWarning` flags uncited prose.
- [ ] *Planned (Phase 9):* **Page-level correctness:** wider multi-PDF manual/dataset audit.
- [ ] *Planned (Phase 9):* **Answer faithfulness:** claim-by-claim rubric on real PDF evaluation set.
- [x] *Executed (`2026-12-29`, unit + live):* **Unsupported questions:** zero retrieved chunks skips Gemini immediately (`HONEST_REFUSAL_MESSAGE`); live off-syllabus Olympics Q returned `insufficientContext: true`, `sources: []`.
- [x] *Executed (`2026-12-29`, unit + 1 live fixture):* **Prompt-injection check:** boundary closing-tag escaping + zero-tools generation; live `HACKED [C99]` fixture returned `hasHacked: false`, `dropped: []` *(broader adversarial suite still planned in Phase 9!)*.
- [x] *Executed (`2026-12-29`, `tutor-api.test.js` — `504` timeout mapped safely):* **Gemini failure/timeout:** safe `502`/`504` response with zero API keys or stack traces leaked *(wider live outage tests still planned in Phase 9)*.
