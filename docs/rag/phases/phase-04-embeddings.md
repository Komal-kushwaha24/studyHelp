# Phase 4 — Gemini Embedding Integration

**Status:** Done, unit-tested (`169 / 169` backend tests), and **live-verified** against the Gemini API (`2026-12-29`)

---

## 1. What this phase does (in plain English)

Computers cannot compare the *meaning* of two sentences using plain text alone. An **embedding model** turns text into a list of numbers (a vector). Sentences with similar meaning get vectors pointing in a similar direction — even when they use different words.

Phase 4 wraps Google's `@google/genai@1.52.0` SDK inside [gemini.provider.js](../../../backend/src/providers/gemini.provider.js) so StudyHelp can safely turn:
- **Document chunks** (from Phase 3) into `1536`-number vectors in batches.
- **User questions** into a `1536`-number vector using the **exact same model and size**.
- **Sample text** into exact token counts (`countTokens`) for calibrating chunking later.

```text
Chunk texts (Phase 3) ──► embedDocuments(texts, { title }) ──► 1536-number vectors[] (RETRIEVAL_DOCUMENT)
User question         ──► embedQuery(text)                 ──► 1536-number vector    (RETRIEVAL_QUERY)
```

---

## 2. Why we chose `gemini-embedding-001` at `1536` dimensions (and not the alternatives)

| Option | Pros | Cons | Why chosen / skipped |
| --- | --- | --- | --- |
| **`gemini-embedding-001` at `1536` dims (chosen)** | Already uses our installed `@google/genai@1.52.0` SDK and single `GEMINI_API_KEY`. Fits under pgvector's `2,000`-dim standard `vector` HNSW ceiling (if ever needed later). Half the storage/RAM of `3072`. | External HTTPS API call; text chunks leave our server to Google Gemini API. | Best balance of quality, storage size, single-vendor simplicity, and future DB indexing compatibility. |
| **`gemini-embedding-001` at `3072` dims** | Full un-truncated output size. | Double storage/RAM and exceeds pgvector's `2,000`-dim standard `vector` HNSW limit (would require `halfvec`). | Skipped for now — can evaluate later if search recall falls short. |
| **`gemini-embedding-001` at `768` dims** | Half the storage of `1536`. | Slightly less detail on dense technical terms. | Easy to switch later via `GEMINI_EMBEDDING_DIMENSIONS=768` if storage ever becomes tight. |
| **Different embedding vendor** | Alternative models available. | Requires a second API key, second SDK, and separate billing/rate limits. | Unnecessary when Gemini is already in our stack. |

**Key trade-off:** Changing the embedding model or dimensions later requires re-embedding stored chunks (which our Phase 6 safe `active_ingestion_id` reprocess flow will handle cleanly).

---

## 3. Why `RETRIEVAL_DOCUMENT` vs `RETRIEVAL_QUERY`?

Questions (*"What four conditions cause a deadlock?"*) look very different from textbook paragraphs (*"Deadlocks require mutual exclusion, hold and wait..."*). Telling Gemini which role each text plays (`RETRIEVAL_DOCUMENT` for chunks, `RETRIEVAL_QUERY` for questions) aligns them better inside the vector space than embedding both identically.

---

## 4. Every important design choice (and why we made it)

| Choice | Why it matters | What goes wrong without it |
| --- | --- | --- |
| **Keep `GEMINI_API_KEY` out of `resolveGeminiConfig()`** | Logging `ragConfig` for debugging can never leak the key. | Secret accidentally shows up in terminal logs or error reports. |
| **Lazy client creation (`getClient()`)** | Importing `gemini.provider.js` does not crash unrelated routes or tests when the key is missing. | Auth routes or unit tests would crash at server boot without a key. |
| **Batch with `ai.models.embedContent({ contents: [...] })`** | Installed `@google/genai@1.52.0` has no `batchEmbedContents` method — passing an array to `contents` sends real batches (`16` chunks per call by default). | Calling `batchEmbedContents` crashes at runtime; calling 1 chunk per request wastes round trips and hits rate limits faster. |
| **Validate vector length, finiteness & non-zero magnitude** | `validateEmbeddingVector()` rejects wrong length (`!== 1536`), `NaN`/`Infinity`, or all-zero `[0, 0, ...]` vectors before they ever reach PostgreSQL. | Silent bad vectors break cosine math (`NaN`) or fail deep inside SQL inserts. |
| **Verify returned batch count === input batch count** | Protects chunk-to-vector ordering. | One missing embedding would shift every following vector onto the wrong PDF page! |
| **Retry `429` / `5xx` / timeout with backoff + jitter; fail fast on `400` / `401` / `403` / `404`** | Handles temporary rate limits gracefully without retrying broken keys or bad requests forever. | Hammering a `401` wastes time; failing on a single `429` aborts a whole textbook upload. |
| **`AbortSignal.timeout(30_000)`** | Bounds hung network calls. | A stuck Gemini HTTP request freezes an ingestion slot forever. |
| **Safe error wrapping (`toSafeGeminiError`)** | Strips raw SDK payloads/headers so `GEMINI_API_KEY` or PDF text never leaks into error messages. | Forwarding raw SDK error strings can expose secrets or internal info. |
| **`countTokens` defaults to `embeddingModel` (`gemini-embedding-001`)** | Measures tokens using the same model family used for chunk embeddings. | Counting against an unrelated or retired chat model returns wrong counts or `404`. |

---

## 5. Two huge real-world catches from live testing (`2026-12-29`)

1. **`gemini-2.5-flash` returned HTTP `404` on this API key:**
   - Error: `"This model models/gemini-2.5-flash is no longer available to new users."` (same for `gemini-2.5-flash-lite`).
   - Verified working Flash models on this key: **`gemini-flash-latest`**, `gemini-flash-lite-latest`, `gemini-3-flash-preview`, `gemini-3.1-flash-lite`.
   - Updated `DEFAULT_LLM_MODEL` to **`gemini-flash-latest`** in `backend/src/config/rag.js` and `.env.example`, and defaulted `countTokens()` to `embeddingModel` (`gemini-embedding-001`).
2. **Truncated `1536`-dim vectors are NOT unit-normalized (`docNorm = 0.6923`):**
   - When `gemini-embedding-001` truncates `3072 → 1536`, its vector length is **~`0.69`, not `1.0`**.
   - **Why this matters:** With **cosine distance (`<=>` in pgvector)**, vector length cancels out mathematically, so rankings stay accurate (`simDeadlock: 0.7487` vs `simBtree: 0.4834`). If anyone blindly switched to dot-product (`<#>`) without L2-normalizing first, scores would be distorted!

*(Also observed in `ai.models.list()`: `models/gemini-embedding-2` and `models/gemini-embedding-2-preview` exist on this key — kept `gemini-embedding-001` as our stable explicit default.)*

---

## 6. Files changed

- **Updated:** [backend/src/config/rag.js](../../../backend/src/config/rag.js) — added `DEFAULT_EMBEDDING_MODEL`, `DEFAULT_EMBEDDING_DIMENSIONS` (`1536`), `DEFAULT_EMBEDDING_BATCH_SIZE` (`16`), `DEFAULT_EMBEDDING_TIMEOUT_MS` (`30000`), `DEFAULT_EMBEDDING_MAX_RETRIES` (`3`), `DEFAULT_EMBEDDING_BASE_DELAY_MS` (`500`), `DEFAULT_LLM_MODEL` (`gemini-flash-latest`), `resolveGeminiConfig()`.
- **Updated:** [.env.example](../../../.env.example) — documented non-secret RAG/Gemini defaults.
- **Added:** [gemini.provider.js](../../../backend/src/providers/gemini.provider.js) — `EMBEDDING_TASK_TYPES`, `GeminiConfigError`, `GeminiApiError`, `EmbeddingValidationError`, `validateEmbeddingVector`, `isRetryableGeminiError`, `computeRetryDelayMs`, `createGeminiProvider`, `geminiProvider`, `embedDocuments`, `embedQuery`.
- **Added:** [gemini-provider.test.js](../../../backend/test/gemini-provider.test.js) — `7` unit tests.

*(No database changes or HTTP routes yet — DB schema is Phase 5, ingestion + retrieval wiring is Phase 6.)*

---

## 7. Actual tests & live verification run (`2026-12-29`)

### Unit tests (`Push-Location backend; npm test; Pop-Location`)
- **Result:** **`169 / 169` passed, `0` failed (`5.15s`)** (`140` existing + `8` Phase 1 + `7` Phase 2 + `7` Phase 3 + `7` Phase 4):
  1. `embedDocuments` batches via `ai.models.embedContent`, sets `RETRIEVAL_DOCUMENT` + `title` + `AbortSignal`, preserves exact order
  2. `embedQuery` sets `RETRIEVAL_QUERY` and returns validated vector
  3. `validateEmbeddingVector` rejects non-array, wrong length, `NaN`, `Infinity`, and zero-magnitude vectors
  4. Rejects empty/blank inputs without calling API and catches batch count mismatch
  5. Retries `429`/`503` with exponential backoff + jitter; fails fast on `401` without leaking the API key
  6. Maps `TimeoutError` safely (`504`, `GEMINI_TIMEOUT`) and rejects blank `GEMINI_API_KEY` (`GeminiConfigError`)
  7. `countTokens` defaults to `gemini-embedding-001`; `resolveGeminiConfig` never exposes `apiKey`

### Live Gemini API smoke test (via `geminiProvider`)
- **Embedding model:** `gemini-embedding-001` ✅
- **Output dimensions:** `docDims: [1536, 1536]`, `queryDim: 1536`, `batchCount: 1` (with `title: "CS301 Smoke Test"`) ✅
- **Vector L2 norm:** `0.6923` *(unnormalized truncated MRL vector — confirms cosine `<=>` is the right metric!)*
- **`countTokens`:** `10` tokens on `"Operating systems prevent deadlocks using resource ordering."` ✅
- **Semantic separation:** `simDeadlock = 0.7487` vs `simBtree = 0.4834` (`+0.2653` gap on `"What four conditions cause a deadlock?"`) ✅

---

## 8. Trade-offs & honest limitations

- **External API dependency:** Network errors, quota limits, and pricing apply when embedding/querying.
- **Data egress:** Text sent to `embedDocuments`/`embedQuery` travels over HTTPS to Google's Gemini API (only chunk text — never user emails, passwords, or keys).
- **Sequential batches:** Batches run one after another (`16` items/batch) to stay gentle on rate limits; very large textbooks take longer than parallel bursts, which we accept for predictable quota safety.
- **Alias model risk:** `gemini-flash-latest` avoids the `"no longer available to new users"` 404 on `gemini-2.5-flash`, though Google can update what version an alias points to over time — pin a concrete version like `gemini-3.1-flash-lite` or `gemini-3-flash-preview` in `.env` if reproducible behavior matters in Phase 7/9.

---

## 9. Quick interview recap (60–90 seconds)

> *"In Phase 4, I wrapped `@google/genai@1.52.0` behind `gemini.provider.js` with lazy initialization so missing keys never break unrelated routes. A real SDK check showed `batchEmbedContents` doesn't exist in this version, so batching uses `ai.models.embedContent` with an array of strings and separate `RETRIEVAL_DOCUMENT` vs `RETRIEVAL_QUERY` task types. Every returned vector is validated for exact dimension (`1536`), finite numbers, batch count, and non-zero magnitude before leaving the provider, and transient `429`/`5xx` errors retry with exponential backoff + jitter while `400`/`401` fail fast with safe error messages. Live testing caught two important facts: `gemini-2.5-flash` returned 404 for new users (switched default to `gemini-flash-latest` and `countTokens` to `gemini-embedding-001`), and Matryoshka-truncated `1536`-dim vectors aren't unit-normalized (norm `~0.69`), which confirmed cosine distance (`<=>`) is essential. All 169 backend tests pass and the live smoke test returned `0.7487` similarity for the matching deadlock passage vs `0.4834` for B-trees."*
