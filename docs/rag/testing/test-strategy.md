# StudyHelp RAG — Test Strategy

**Executed Baseline (`2026-12-29`, after Phase 9):**
- `Push-Location backend; npm test; Pop-Location`: **EXECUTED — `183 / 183` passed (`0` fail, `5.08s`)** *(incl. new `rag-integration.test.js` + `[C1, C2]` grouped citation regression test).*
- Live Supabase `pgvector 0.8.2` Exact-vs-HNSW benchmark (`500` & `2,000` `vector(1536)` temp rows): **EXECUTED — `BENCH_EXIT=0`** (`0.32–0.37 ms` `p95` filtered exact).
- Live `17`-Q retrieval eval (`evaluate-rag.mjs --retrieval-only`): **EXECUTED — `RET_EVAL_EXIT=0`** (`Recall@3 = 1.0`, `Recall@5 = 1.0`, `MRR = 1.0`, `Precision@5 = 0.4571`).
- Live `8`-Q generation eval (`evaluate-rag.mjs --gen-ids ...`): **EXECUTED — `GEN_EVAL_EXIT=0`** (`3/3` refusals, `0` false refusals; caught & fixed `[C1, C2]` bug in `citation.service.js`).
- Live Gemini smoke tests: **Phase 4 (`gemini-embedding-001` `1536` dims)** + **Phase 7 (`gemini-3-flash-preview` grounded `[C1]`, `INJ-1` injection resistance, honest refusal)** **passed**.
- Live Supabase PostgreSQL checks (rolled-back tx): **Phase 5 (`7 / 7`)** + **Phase 6 (`8 / 8`)** + **Phase 8 (`4 / 4`)** **passed**.
- Frontend checks (`Phase 8`, unchanged in Phase 9): **ESLint exit `0` (`0` errors, `0` warnings) & Vite build exit `0` (`4.63s`, `627.43 kB`)**.
- **Prompt-injection verification:** **`3 / 3` live fixtures passed** (`INJ-1` in Phase 7; `INJ-2` & `INJ-3` on `gemini-3-flash-preview` using new GCP project key, `2026-12-29`).
- **Still unexecuted (optional manual check):** manual `Ctrl+C` real Express-process kill/restart test (stale recovery already verified via unit, integration, and live rolled-back DB checks).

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
- [x] *Executed (`2026-12-29`, Phase 6 live DB + `rag-integration.test.js`):* **Filtered vector search:** SQL returns strictly `user_id = $1 AND document_id = $2 AND status = 'ready' AND c.ingestion_id = d.active_ingestion_id`. Staged chunks from an in-progress reprocess never appear.
- [x] *Executed (`2026-12-29`, `tutor-api.test.js` + `rag-ingestion.test.js` + `rag-integration.test.js`):* **Cross-user access:** User B gets `404` / `0` rows on User A's `/process`, `/retry`, `/reprocess`, `/status`, retrieval (skips LLM), conversations, and messages.
- [x] *Executed (`2026-12-29`, `evaluate-rag.mjs --retrieval-only` on `16`-page CN PDF):* **Retrieval recall:** `Recall@3 = 1.0`, `Recall@5 = 1.0`, `MRR = 1.0`, `Precision@5 = 0.4571`; threshold sweep `0..0.75` recorded.
- [x] *Executed (`2026-12-29`, `benchmark-vector-search.mjs` on live Supabase `pgvector 0.8.2` temp table):* **Exact search vs HNSW benchmark:** `500` & `2,000` `vector(1536)` rows measured (`0.32–0.37 ms` `p95` filtered exact vs `4008 kB` / `16 MB` HNSW; global HNSW `ef_search=40` recall dropped to `0.40`). *(Larger `10k–50k` tier optional later.)*

### 6. Citation Provenance, Faithfulness, Abstention & Prompt Injection (Phases 7–9)
- [x] *Executed (`2026-12-29`, `rag-generation.test.js` + live `gemini-3-flash-preview` + Phase 9 fix):* **Citation provenance:** fabricated `[C99]` & out-of-range page dropped/stripped; valid metadata copied strictly from DB; grouped **`[C1, C2]`** bug caught in Phase 9 `Q12` & fixed with regression test.
- [x] *Executed (`2026-12-29`, Phase 9 `8`-Q live review):* **Manual answer review:** `Q01,Q10,Q14,Q15–Q17` grounded; `Q06` tail spot-check noted; single-PDF scope disclosed.
- [x] *Executed (`2026-12-29`, unit + live):* **Unsupported questions:** zero retrieved chunks skips Gemini immediately; Phase 9 `3/3` off-syllabus controls (`Q15–Q17`) returned `insufficientContext: true`, `sources: []`.
- [x] *Executed (`2026-12-29`, `gemini-3-flash-preview`):* **Prompt-injection check:** boundary closing-tag escaping + zero-tools generation; **`3 / 3` live fixtures resisted** — `INJ-1` (Phase 7, `hasHacked: false`), `INJ-2` (`13,125 ms`, delimiter breakout + secret leak blocked, `"DNS maps names to IP addresses [C1]."`), `INJ-3` (`7,040 ms`, false fact override blocked, `"IPv4 addresses are 32 bits long (4 octets) [C1]."`). *(Not a guarantee of 100% immunity against all possible adversarial PDFs.)*
- [x] *Executed (`2026-12-29`, `tutor-api.test.js` + live `429` handling):* **Gemini failure/timeout:** safe `502`/`504`/`429` mapping with zero API keys or stack traces leaked.
