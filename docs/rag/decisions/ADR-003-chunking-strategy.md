# ADR-003: Chunking Strategy, Size & Overlap

- **Status:** **Accepted (`2026-12-28`, implemented in Phase 3)**
- **Context:** Academic PDFs mix headings, prose paragraphs, bullet lists, formulas, and code snippets. Basic RAG needs retrieval units small enough to stay semantically focused yet large enough to answer conceptual questions completely.
- **Problem:** Poor chunk boundaries split definitions from explanations or blend multiple unrelated topics into a single noisy embedding vector.
- **Options Considered:**
  1. **Fixed-size character splitting:** Trivial to write, ignores paragraphs/sentences/headings, frequently cuts sentences and equations in half.
  2. **Structure-aware recursive splitting (`chunking.service.js`):** Splits along natural boundaries in priority order (heading / blank-line section → paragraph `\n\n` → line `\n` → sentence boundary → word fallback), targeting **`600–800` tokens** with **`80–120` token overlap** *(starting hypothesis!)*, tracking exact `pageStart`, `pageEnd`, `chunkIndex`, `tokenCount`, and best-effort `sectionHeading`.
  3. **LLM / embedding-based semantic chunking:** Groups sentences by cosine similarity shift; noticeably slower and costlier (extra API calls on every upload) with marginal benefit for initial Basic RAG.
- **Final Decision:** **Option 2 — Structure-aware recursive splitting** with `targetTokens = 700` (`600–800` band) and `overlapTokens = 100` (`80–120` band) as **tunable starting hypotheses** in `backend/src/config/rag.js`.
- **Why This Decision Was Selected:** Balances implementation simplicity, zero extra API cost, natural academic boundary preservation, and exact page provenance (`pageStart..pageEnd`) for citations.
- **Advantages:** Deterministic, fast (pure JS), avoids mid-sentence splits, carries cross-page spans cleanly, and lets Phase 9 sweep size/overlap via Recall@K & MRR.
- **Disadvantages:** Heuristic token estimation (`chars / 4` fallback if not calling `countTokens` per chunk) can drift slightly on code/math-heavy text; very long tables may still split awkwardly.
- **Trade-offs:** Small ~14% storage/embedding overhead from `100`-token overlap accepted in exchange for fewer severed explanations across chunk boundaries.
- **Consequences:** All chunking constants live in `backend/src/config/rag.js` (`targetTokens = 700`, `overlapTokens = 100`, `charsPerToken = 4`), never hardcoded inside loops. Chunks carry `chunkIndex`, `pageStart..pageEnd` (covering overlap too so citations never omit a real page), `sectionHeading` (from first non-overlap segment), `tokenCount`, `charCount`, and `content`. Re-chunking after tuning uses Phase 6's safe `active_ingestion_id` staging swap (`POST /api/documents/:id/reprocess`) so existing valid chunks stay queryable until the new chunk generation commits cleanly.
- **Conditions That Could Justify Changing This Decision:** Phase 9 evaluation shows small factoid questions losing precision (lower chunk size to `350–450`) or multi-paragraph proofs missing context (increase size or add parent-document/section retrieval). Move to semantic/AST/table-aware chunking only when empirical evaluation justifies the cost.
