# ADR-006: Retrieval Strategy (Exact Cosine Top-K + Pre-Filtering + Active Generation)

- **Status:** **Accepted & Live-DB Verified (`2026-12-29`, implemented in Phase 6)**
- **What Changed from Initial Draft:** Aligned with [ADR-005](ADR-005-vector-database.md) (**exact cosine search first**, no assumed HNSW) and [ADR-009](ADR-009-processing-and-scalability.md) (added `AND c.ingestion_id = d.active_ingestion_id` filter so staged reprocessing chunks are **never** retrieved!).
- **Context:** Every question targets an owned `ready` PDF (`req.user.id`). During safe reprocessing, staged chunks coexist under a separate `ingestion_id`.
- **Problem:** Retrieve the most relevant passages with zero cross-user, cross-document, or uncommitted-chunk leakage, while refusing low-relevance queries cleanly.
- **Options Considered:**
  1. **Exact cosine Top-K (`3–5`, default `4`) with strict SQL pre-filtering + configurable `RAG_MIN_SIMILARITY`:**
     `WHERE c.user_id = $1 AND c.document_id = $2 AND d.status = 'ready' AND c.ingestion_id = d.active_ingestion_id ORDER BY c.embedding <=> $3::vector ASC LIMIT $4`
  2. **Global vector search + JS post-filtering:** Rejected — security risk and starves Top-K slots for the actual owner.
  3. **Hybrid search (BM25 / `tsvector` + dense + RRF) / reranking / HyDE / multi-query:** Deferred until dense baseline is measured in Phase 9.
- **Final Decision:** **Option 1 — Exact cosine Top-K (`RAG_TOP_K = 4`, band `3–5`) with mandatory `user_id`, `document_id`, `status = 'ready'`, and `ingestion_id = active_ingestion_id` pre-filters + experimentally calibrated `RAG_MIN_SIMILARITY`.**
- **Why This Decision Was Selected:** Guarantees 100% exact recall over the selected document, enforces tenant and generation isolation at the SQL layer, keeps query flow minimal (1 embed call + 1 DB query; latency *expected* fast per single PDF but **not yet measured** — see [retrieval-evaluation.md](../testing/retrieval-evaluation.md)), and establishes a clean measurable baseline.
- **Advantages:** Exact ranking, zero leaked/partial chunks, zero filtered-HNSW recall drops, length-invariant cosine similarity (`1 - distance`).
- **Disadvantages:** Dense retrieval alone can miss exact rare acronyms, error codes, or literal symbols.
- **Trade-offs:** Simpler baseline and exact recall prioritized over keyword-exact boosting and extra rerank latency.
- **Consequences:** `RAG_MIN_SIMILARITY` defaults to **`0`** in `backend/src/config/rag.js` and `chunk.repository.js` (`searchSimilarChunksExact`) + `retrieval.service.js` are verified (`183/183` backend tests + `8/8` live rolled-back DB checks). **Phase 9 live evaluation (`2026-12-29`, `16`-page CN PDF, `14` chunks, `17` Qs):** achieved **`Recall@3 = 1.0`**, **`Recall@5 = 1.0`**, **`MRR = 1.0`**, **`Precision@5 = 0.4571`**, with answerable top-1 **`[0.6490, 0.7249]`** vs unanswerable **`[0.4215, 0.5214]`** (`0.55–0.60` blocks `3/3` off-syllabus Qs with `0` false refusals on this PDF — held as a candidate pending multi-PDF testing before changing default `0`).
- **Conditions That Could Justify Changing This Decision:** Phase 9 shows exact jargon misses → add PostgreSQL `tsvector` + RRF hybrid search; answer sits at rank 6–10 → add reranking; filtered pool grows large and exact `p95` breaches budget → add HNSW per [ADR-005](ADR-005-vector-database.md).
