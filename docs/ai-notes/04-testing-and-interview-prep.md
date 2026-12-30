# 04 — Testing, Live Verification Results & Interview Preparation

Unit/API test suite: [backend/test/notes.test.js](../../backend/test/notes.test.js)

---

## 1. Automated & Live Verification Recorded (`2026-12-30`)

### A. Backend Automated Tests (`npm test`)
- **Result:** **`195 / 195` passed, `0` failed** (`6.25s`, includes `9` tests in `notes.test.js`).
- Covered in `notes.test.js`:
  1. `resolveNotesConfig()` reuses `RAG-FIX-005` generation defaults (`4096`, `"LOW"`, `0.2`).
  2. `detectChapters()` groups by extracted `sectionHeading` and falls back to token-budgeted page-range sections when headings are `null`.
  3. `batchChunksByTokenBudget()` packs consecutive chunks by token budget and never drops an oversized chunk.
  4. `parseAndVerifyBatchSections()` maps real PostgreSQL UUIDs and computes `pageNumbers`, stripping fake `C99` IDs and ignoring model-supplied `pageNumbers`.
  5. Single sub-batch retry on `MAX_TOKENS` resolves cleanly when split succeeds.
  6. Single-chunk batch still hitting `MAX_TOKENS` persists `truncated: true`.
  7. Edit protection (`409 USER_EDITS_EXIST`), staleness detection (`sourceIngestionId !== activeIngestionId`), concurrency conflict (`409 GENERATION_IN_PROGRESS`), failure preserving edits, and confirmed overwrite clearing edits.
  8. Strict Zod validation rejecting invalid `chapterKey`, blank edits, and unknown fields (`pageNumbers`).
  9. Controller HTTP status mapping (`401`, `404`, `409 USER_EDITS_EXIST`, `409 GENERATION_IN_PROGRESS`, `502`).

### B. Live Supabase Migration & Security/Concurrency Checks
- **Migration applied inside a transaction:** `21` columns, `RLS: true`, `UNIQUE (user_id, document_id, chapter_key)`, composite FK `FOREIGN KEY (user_id, document_id) REFERENCES documents(user_id, id) ON DELETE CASCADE`, `6` CHECK constraints, `document_notes_set_updated_at` trigger, `document_notes_user_doc_page_idx`.
- **Composite FK cross-user insert test:** Rejected by PostgreSQL (`23503`).
- **Concurrent claim race (`Promise.all` of 2 claims):** Exactly **`1` winner** (`true`).
- **Fenced commit test:** Losing attempt returned `null`; winning attempt committed `status = 'ready'`.
- **Edit overwrite lock test:** Unconfirmed claim on edited row returned `null`.
- Synthetic test rows deleted afterward.

### C. Live Gemini Chapter Generation (Both Real PDFs)
| PDF | Chapter | Chunks / Tokens | Batches | Time | Model | Truncated | Verified Sections |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `Computer_Networking_Notes_for_Tech_Placements` (`16` pages) | `pages-1-5` | `4` chunks / `1982` tok | `1` | `34,590 ms` | `gemini-3-flash-preview` | `false` | **`5 / 5`** (`[1,2]`, `[1,2,3]`, `[3,4]`, `[3,4,5]`, `[4,5]`) |
| `CN_Notes` (`39` pages) | `pages-23-28` | `5` chunks / `2139` tok | `2` | `9,348 ms` | `gemini-3-flash-preview` | `false` | **`7 / 7`** (`[23–25]`, `[24–26]`, `[26–27]`, `[28]×4`) |

- Both rows re-read from PostgreSQL confirmed persisted (`isStale: false`, all pages within `1..page_count`).

### D. Live Chrome Browser Verification (`http://localhost:5173`, Dark Theme)
- **Passed end-to-end:** Auth refresh restore (`200`), 4-chapter rail (`Section 1` `Ready`, `Section 2–4` `New`), 5 rendered cards + `Page: 2` jump (`#page=2` in `PdfViewer`), `Explain More` clean prose handoff into `MissT Tutor`, `Edit` toolbar + `Undo`/`Redo` + `Save` (`PATCH` `200`, `"Notes saved."` toast, `Edited` badge), reload persistence (`GET .../notes` `200`), `View AI sections` / `View my edits` toggle, `"Overwrite edited notes?"` modal (`Keep my edits`), `Revert to AI` (`PATCH` `200`, `"Reverted to generated AI notes."` toast), `Export .md`, `Listen` button presence, and `Section 2` empty state.
- **Transient environment issues noted honestly:** During testing, a temporary local DNS drop (`ENOTFOUND` to Supabase PostgreSQL) caused `500`s until connectivity returned, and one empty `text/plain` `500` on Vite proxy succeeded `200` on immediate retry.

### E. Frontend Checks
- `npm run lint`: **`0` errors, `0` warnings** (`LINT_EXIT=0`).
- `npm run build`: **Passed** (`2728` modules, `5.25s`, `dist/assets/index-CKDQV2PJ.js 653.09 kB`, `BUILD_EXIT=0`).

---

## 2. Known Limitations

- **Synchronous HTTP generation:** Each chapter request awaits Gemini directly (up to `60s` timeout). Fine for v1; large multi-chapter `"Generate All"` queues would justify background jobs later.
- **No detected headings on existing PDFs:** All `38` live chunks currently have `section_heading: null`, so token-budgeted fallback page-range sections (`Auto section`) are used.
- **Deferred UX/features:** Light-theme browser pass not executed yet; multi-PDF combined notes, generated Mermaid diagrams, extracted PDF figures, and `Quiz Me` selection button are v2.
- **No semantic faithfulness score yet:** `hasVerifiedSource` guarantees citation **provenance**, not sentence-level entailment.

---

## 3. MCA Placement Interview Questions & Answers

### Q1. Why did you reuse `document_chunks` instead of re-parsing the PDF for AI Notes?
Because PDF extraction, cleaning, and chunking are already completed once during ingestion and stored with exact `page_start`/`page_end` metadata in PostgreSQL. Reading `document_chunks` (`ingestion_id = active_ingestion_id`, omitting the `1536`-float `embedding` column) eliminates redundant Storage egress, avoids duplicate parsing bugs, and guarantees AI Notes and MissT Tutor reference the exact same page provenance.

### Q2. Why `UNIQUE (user_id, document_id, chapter_key)` instead of `UNIQUE (user_id, document_id)`?
With a single row per document, regenerating one chapter locks the whole PDF, risks blowing output token limits on a 39-page book, and threatens user edits in unrelated sections. Chapter-key uniqueness isolates generation state, retries, staleness, errors, and edits per chapter.

### Q3. How do you stop two simultaneous "Generate" clicks from corrupting a chapter's notes?
An atomic PostgreSQL `INSERT ... ON CONFLICT ... DO UPDATE` claims `status = 'generating'` with a fresh UUID `generation_attempt_id` only if no unexpired lease exists (and `is_user_edited = false` or `confirmOverwrite = true`). Row-level locking lets exactly one request win (`409 GENERATION_IN_PROGRESS` for the loser). Commit and fail queries both check `WHERE generation_attempt_id = $attemptId` (fencing token), so a slow crashed/expired worker can never overwrite a newer worker's result.

### Q4. How do you prevent LLM hallucinated page numbers in AI Notes?
The prompt passes ephemeral labels (`C1`, `C2`, ...) and asks Gemini to return `chunkIds` only. On the backend, Zod validates the JSON shape, unknown IDs are dropped, any model-emitted `pageNumbers` are ignored, and final `pageNumbers` are computed strictly from the real PostgreSQL `page_start..page_end` columns of the matched chunks.

### Q5. Why batch chunks by token budget instead of "4 chunks per call"?
Chunk lengths vary widely (for example, `256` tokens vs. `688` tokens). Fixed counts unpredictably blow prompt/output limits or under-utilize context. Token-budgeted batching (`RAG_NOTES_BATCH_INPUT_TOKENS = 2200`) keeps latency and output size predictable, and if a batch still hits `MAX_TOKENS`, splitting in half and retrying once recovers cleanly without silently shipping truncated notes.

### Q6. Why keep `edited_markdown` separate from `sections` and `markdown`?
So students can freely edit notes without losing the structured AI-generated section cards and verified PostgreSQL page citations. They can toggle between both views, revert cleanly with `PATCH { editedMarkdown: null }`, and never lose edits to a silent regeneration or PDF reprocessing (`source_ingestion_id` triggers a stale warning instead).

### Q7. Why a custom Markdown editor + `MarkdownMessage` instead of Tiptap?
Zero extra npm dependencies, smaller bundle, full control over safe React rendering (**no `dangerouslySetInnerHTML`**), instant Undo/Redo stack (`60` states), and identical Markdown source between editor, preview, and `.md` export.

### 60–90 Second Pitch
> "In StudyHelp, AI Notes v1 generates persistent, chapter-wise, page-cited study notes straight from each PDF's indexed `document_chunks` — no re-parsing or new dependencies. We enforce `UNIQUE (user_id, document_id, chapter_key)` and composite ownership foreign keys in PostgreSQL with RLS enabled. Concurrency is handled by an atomic `ON CONFLICT` lease claim and fenced `generation_attempt_id` commits so duplicate clicks or stale workers can't overwrite notes. Chunks are batched by token budget using our verified `4096`-token `LOW`-thinking Gemini config; if a batch hits `MAX_TOKENS`, it splits and retries once, otherwise marks `truncated: true` honestly. Every cited chunk label is verified against PostgreSQL to compute real page numbers — never trusting model-printed pages. User edits live independently in `edited_markdown` with Undo/Redo, overwrite confirmation, staleness warnings via `source_ingestion_id`, browser TTS `Listen`, `.md` export, and direct `Explain More` handoff into MissT Tutor."
