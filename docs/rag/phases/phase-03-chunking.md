# Phase 3 — Chunking Strategy & Chunk Metadata

**Status:** Done and unit-tested (`2026-12-28`, `162 / 162` backend tests passing)

---

## 1. What this phase does (in plain English)

An embedding model and an LLM work best with **medium-sized focused pieces of text ("chunks")**, not an entire 80-page textbook stuffed into one vector.

Phase 3 takes the cleaned pages from [Phase 2](phase-02-text-cleaning.md) and splits them into **meaningful overlapping chunks** while keeping track of:
- which chunk came first (`chunkIndex`: `0, 1, 2...`),
- which pages it covers (`pageStart`..`pageEnd`),
- which heading it belongs to (`sectionHeading`, when detectable),
- how big it is (`tokenCount` estimate & `charCount`).

```text
Phase 2 output (cleaned pages)
  -> chunking.service.js (config from backend/src/config/rag.js)
  -> {
       chunks: [
         { chunkIndex: 0, pageStart: 1, pageEnd: 2, sectionHeading: "1. Deadlocks", tokenCount: 680, charCount: 2720, content: "..." },
         ...
       ],
       stats: { totalChunks, avgTokenCount, minTokenCount, maxTokenCount, totalInputPages, nonEmptyPages, targetTokens, overlapTokens }
     }
```

---

## 2. Why we need chunking (and why chunk size is a trade-off)

- **If chunks are too small (e.g., 1 sentence / 50 tokens):** Each vector misses the surrounding explanation, example, or formula — retrieval may grab a definition without its meaning.
- **If chunks are too large (e.g., 5 pages / 4,000 tokens):** One vector mixes 5 different topics together — similarity search becomes blurry, and sending big chunks to the LLM wastes tokens and money.
- **Why overlap (`100` tokens around a `700`-token target)?** If an important explanation starts at the end of Chunk 0 and finishes at the start of Chunk 1, repeating the last ~100 tokens inside Chunk 1 keeps the idea intact on both sides.
- **Important:** `700` target (`600–800`) and `100` overlap (`80–120`) are **starting hypotheses** stored in `config/rag.js` — we will test and tune them experimentally on real PDF questions in Phase 9.

---

## 3. Why structure-aware recursive chunking (and not the alternatives)

| Approach | How it works | Pros | Cons | Why chosen / skipped |
| --- | --- | --- | --- | --- |
| **Structure-aware recursive (chosen)** | Tries splitting by natural breaks in order: **paragraph (`\n\n`) → line (`\n`) → sentence (`. ! ?`) → word → hard char slice** (safety fallback). Packs pieces back up to `targetTokens`. | Fast, free (\$0 API cost), deterministic, rarely cuts sentences or formulas in half, tracks exact pages cleanly. | Token count uses a `~4 chars/token` heuristic (can drift slightly on code/math); very weird tables may still split awkwardly. | Best accuracy-to-simplicity ratio for academic PDFs without extra API cost. |
| **Fixed-size character splitting** | Slices blindly every `N` characters (`text.slice(0, 2800)`). | Easiest 5-line function to write. | Cuts right through the middle of words, sentences, code blocks, and equations — hurting both embedding quality and readable answers. | Skipped because breaking academic sentences hurts retrieval clarity for very little code saved. |
| **Semantic (embedding/LLM) chunking** | Embeds every sentence or calls an LLM to detect topic shifts before grouping. | Can detect subtle topic changes inside long walls of prose. | Much slower and costs extra API calls on every PDF upload; adds complexity before we even know our basic baseline score. | Skipped for now — can revisit only if Phase 9 evaluation proves topic mixing hurts recall. |

**Key trade-off:** `100`-token overlap adds roughly ~14% extra chunk text (slightly more storage and embedding calls), which we accept to avoid slicing explanations in half at chunk boundaries.

---

## 4. Before vs. After example

**Input (2 pages, `targetTokens = 30`, `overlapTokens = 10`):**
- Page 1: `"## Deadlocks\n\nA deadlock happens when processes wait forever. Circular wait is one of four required conditions."`
- Page 2: `"Removing any single condition prevents the deadlock. Lock ordering breaks circular wait cleanly."`

**Output chunks:**
- **Chunk 0** (`pageStart: 1, pageEnd: 1, sectionHeading: "Deadlocks"`):
  `"## Deadlocks\n\nA deadlock happens when processes wait forever. Circular wait is one of four required conditions."`
- **Chunk 1** (`pageStart: 1, pageEnd: 2, sectionHeading: "Deadlocks"`):
  `"Circular wait is one of four required conditions.\n\nRemoving any single condition prevents the deadlock. Lock ordering breaks circular wait cleanly."`

Notice **why `pageStart` is `1` and `pageEnd` is `2`** on Chunk 1: Chunk 1 physically contains the overlapping sentence from Page 1 *plus* the new text from Page 2. Including both pages guarantees that any citation pointing to Chunk 1 genuinely covers the cited sentence!

---

## 5. Every important design choice (and why we made it)

| Choice | Why it matters | What goes wrong without it |
| --- | --- | --- |
| **Config in `backend/src/config/rag.js`** | Reads `RAG_CHUNK_TARGET_TOKENS` and `RAG_CHUNK_OVERLAP_TOKENS` safely with defaults (`700`, `100`). | Hardcoded magic numbers make Phase 9 tuning slow and error-prone. |
| **Validate `overlapTokens < targetTokens`** | Throws `RangeError` (and config parser clamps invalid env overlap to `0`). | `overlap >= target` causes infinite loops or zero forward progress. |
| **Skip blank pages without re-indexing** | Blank page 2 is ignored while page 3 stays `pageNumber: 3`. | Dropping blank pages before numbering would label page 3 as page 2 — breaking citations! |
| **Heading tracking (`detectSectionHeading`)** | Recognizes `# Markdown`, `2.3 Banker's Algorithm`, `Chapter 4: ...`, and short `ALL CAPS` headings while ignoring sentences ending in `.` / `,` / `;` / `?` / `!`. | Without it, chunks lose helpful section context (and full sentences could be mislabeled as headings). |
| **Heading picks first *non-overlap* segment** | When a brand-new section starts right after an overlap tail from the previous section, `sectionHeading` uses the **new** section's heading. | Otherwise Chunk 1 would display the previous section's title. |
| **Recursive split + greedy `mergePieces()`** | Splits only what's oversized, then merges consecutive pieces back up to `targetTokens`. | Splitting straight into sentences creates tiny 20-token fragments with no context. |
| **Word/sentence-aligned tail overlap (`extractTailOverlap`)** | Even if a single paragraph is larger than `overlapTokens`, carry-over takes clean trailing sentences/words up to `overlapTokens`. | Naive segment-only overlap skips overlap completely whenever the last paragraph is big. |
| **Skip overlap-only trailing chunk** | `flushCurrent()` only emits a chunk when `hasNewContent === true`. | Without this flag, the final overlap carry creates a duplicate mini-chunk. |
| **Hard character slice fallback** | Handles bizarre unbroken strings (`"A".repeat(5000)`, huge URLs/hashes). | Without it, a single word longer than `targetTokens` crashes or stalls the splitter. |
| **Injectable `countTokens` function** | Uses fast offline `Math.ceil(chars / 4)` today, while letting an exact model tokenizer plug in later. | Hardcoding `chars / 4` everywhere makes calibrating against Gemini `countTokens` awkward later. |

---

## 6. Files changed

- **Added:** [backend/src/config/rag.js](../../../backend/src/config/rag.js) — `DEFAULT_CHUNK_TARGET_TOKENS` (`700`), `DEFAULT_CHUNK_OVERLAP_TOKENS` (`100`), `DEFAULT_CHARS_PER_TOKEN` (`4`), `DEFAULT_MAX_PDF_PAGES` (`200`), `resolveChunkingConfig()`, `ragConfig`.
- **Added:** [backend/src/services/rag/chunking.service.js](../../../backend/src/services/rag/chunking.service.js) — `estimateTokenCount()`, `detectSectionHeading()`, `createChunker()`, `chunkCleanedPages()`.
- **Added:** [backend/test/chunking.test.js](../../../backend/test/chunking.test.js) — `7` unit tests.

*(No new packages, no database changes, no API changes yet.)*

---

## 7. Tests actually run (`2026-12-28`)

- **Command:** `Push-Location backend; npm test; Pop-Location` (`Node v25.2.1`)
- **Result:** **`162 / 162` passed, `0` failed (`5.71s`)** (`140` existing + `8` Phase 1 + `7` Phase 2 + `7` Phase 3):
  1. Packs paragraphs within `targetTokens`, monotonic `chunkIndex`, zero empty chunks
  2. Skips blank page 2 while accurately recording `pageStart: 1, pageEnd: 3`
  3. Repeats trailing sentence/word overlap across chunks including oversized paragraphs, with zero duplicate trailing chunk
  4. Propagates `## Markdown` and `ALL CAPS` headings across pages and rejects prose sentences ending in `.`
  5. Hard-splits unbroken `120`-char string into `3` exact `40`-char chunks with zero lost characters
  6. Keeps a tiny 1-sentence PDF as `1` valid chunk; empty PDF returns `chunks: []` and `0` stats
  7. Rejects invalid bounds (`targetTokens: 0`, `overlap < 0`, `overlap >= target`, non-array input) and validates `resolveChunkingConfig()` env overrides

---

## 8. Trade-offs & honest limitations

- **`chars / 4` token estimate is approximate:** Plain English prose is usually close to 4 characters per token, but code blocks, URLs, and math formulas often tokenize into *more* tokens than `chars / 4` predicts (Phase 4 checks real embedding limits and can calibrate via `ai.models.countTokens`).
- **Overlap expands `pageStart..pageEnd`:** A chunk spanning the end of page 1 + start of page 2 gets `pageStart: 1, pageEnd: 2`. That is safer for truthfulness (never omits a real page), though slightly broader than single-page citations.
- **Simple heading rules:** Bold-only headings or unusual PDF fonts without numbering/markdown/all-caps won't be detected (`sectionHeading` simply stays `null` or keeps the previous heading).
- **Not tuned yet:** `700` / `100` will be benchmarked on real textbook questions in Phase 9.
- **Hard fallback drops overlap on single unbroken tokens:** For a giant single `"AAA..."` string without spaces, chunks split cleanly at `maxChars` with no mid-token overlap (acceptable since real prose has spaces/sentences).

---

## 9. Common mistakes to avoid

1. Allowing `overlapTokens >= targetTokens` (infinite loop / zero new content).
2. Measuring `charCount` or `pageStart..pageEnd` *without* including overlap text inside the chunk.
3. Emitting an extra duplicate chunk containing only the last overlap tail.
4. Treating fixed `700 / 100` numbers as "best for every PDF" instead of testing them in Phase 9.
5. Letting a single oversized paragraph bypass `targetTokens` and hit embedding token limits.

---

## 10. Quick interview recap (60–90 seconds)

> *"In Phase 3, I wrote a structure-aware recursive chunker (`chunking.service.js`) configured via `backend/src/config/rag.js` with tunable defaults of 700 tokens and 100-token overlap—treated strictly as starting hypotheses to evaluate later. Instead of blind fixed-size slicing that cuts equations and sentences in half, it splits oversized text along natural academic boundaries—paragraphs, lines, sentences, words, and a hard character fallback—then greedily packs pieces back up to the target size. It keeps blank pages out of chunks without shifting real page numbers, carries sentence-aligned overlap even across huge paragraphs, tracks `sectionHeading` using the first non-overlap segment so new sections aren't mislabeled, and records `pageStart..pageEnd` over the full chunk text including overlap so page citations stay trustworthy. I also built an explicit guard against duplicate overlap-only trailing chunks and verified it with 7 unit tests (162/162 backend tests passing)."*
