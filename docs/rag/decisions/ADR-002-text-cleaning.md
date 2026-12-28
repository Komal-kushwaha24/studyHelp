# ADR-002: Page-Aware Text Cleaning & Normalization

- **Status:** **Accepted (`2026-12-28`, implemented in Phase 2)**
- **Context:** Raw text extracted from academic PDFs contains broken hyphenated line wraps (`algo-\nrithm`), ligatures (`ﬁ`), excess blank lines, stray control characters, and repeated headers/footers (e.g., `"CS301 Lecture Notes | Page 4"`).
- **Problem:** Embedding noisy chrome wastes chunk tokens and pulls unrelated queries toward pages sharing the same boilerplate header. Conversely, aggressive regex cleaning destroys academic notation (math symbols `<=`, `->`, Greek letters, code indentation, section headings).
- **Options Considered:**
  1. **No cleaning (pass raw text directly to chunker):** Simplest, zero risk of deleting content, but breaks word matching on hyphenated wraps and pollutes vectors with repeated headers/footers.
  2. **Custom deterministic JavaScript cleaner (`textCleaning.service.js`), page-aware:** Separate module from extraction; applies Unicode `NFC`, ligature fixes, null/control-char removal, line-break normalization, safe hyphen-join, and conservative header/footer deduplication (only lines repeating on >= 60% of pages when `pageCount >= 4`).
  3. **LLM-based text cleaning:** High quality, but prohibitive cost, latency, and hallucination risk on entire textbooks.
- **Final Decision:** **Option 2 — Custom deterministic, conservative JavaScript `textCleaning.service.js`.**
- **Why This Decision Was Selected:** Zero API cost, millisecond latency, 100% deterministic and unit-testable, preserves academic symbols/formulas/headings, and keeps extraction cleanly decoupled from cleaning (single responsibility).
- **Advantages:** Fast, free, auditable, preserves `pageNumber` mapping on every page, easy to refine when Phase 9 evaluation surfaces real PDF artifacts.
- **Disadvantages:** Heuristic header/footer detection can miss variable headers or occasionally skip unusual multi-line footers.
- **Trade-offs:** Slightly conservative cleanup (some harmless noise may remain) preferred over risky regexes that accidentally strip real academic content or equations.
- **Consequences:** Cleaning runs per page while keeping `{ pageNumber, text, charCount }` intact before chunking. Short PDFs (`1–3` pages) skip cross-page header/footer deletion, footer zone excludes header-zone lines on short pages, and chrome matching normalizes only explicit page-number patterns (`Page 1 of 4`, `2/4`, trailing `- 3`) so headings like `Theorem 1..4` are never deleted.
- **Conditions That Could Justify Changing This Decision:** If Phase 9 evaluation shows two-column layouts, complex tables, or math equations garbling retrieval, upgrade extraction/layout awareness (`pdfjs-dist` coordinate sorting or dedicated layout parser) rather than stacking brittle regexes.
