# ADR-008: Chat History Ownership (Composite FKs), Citation Provenance & Answer Faithfulness

- **Status:** **Accepted & Live-DB Verified (`2026-12-29`, Phase 8)** — visible label kept as **`MissT Tutor`**
- **What Changed from Initial Draft:**
  1. Added **composite foreign keys** (`UNIQUE (user_id, id)` on `tutor_conversations`; `FOREIGN KEY (user_id, conversation_id)` on `tutor_messages`, replacing standalone `conversation_id` FK) so cross-user message links are **impossible at the database layer**.
  2. Explicitly separated **citation provenance** (deterministic ID + DB metadata + `pageStart..pageEnd` validation) from **answer faithfulness** (whether the prose actually agrees with the cited text — **NOT** proved by ID validation!).
- **Context:** Chat messages currently live only in browser React state (`app-state.jsx`), and `misst-ai-panel.jsx` (L183) echoes a placeholder. `SourceCitations` already expects `{ documentId, documentName, pageNumber, excerpt }`.
- **Problem:** Persist multi-turn conversations safely across devices with mathematically enforced user isolation, trustworthy page provenance, and honest handling of unsupported claims.
- **Options Considered:**
  1. **`tutor_conversations` + `tutor_messages` with composite FKs + `sources jsonb` snapshot + `citation.service.js` provenance check + separate Phase 9 faithfulness evaluation.**
  2. **Standalone `conversation_id` FK on `tutor_messages`:** Rejected — allows a buggy query to insert `(userB, conversationA)` even when both IDs exist!
  3. **Normalized `message_citations` join table referencing `document_chunks.id`:** Breaks or orphans historical citations when a document is reprocessed (old chunk rows get deleted after atomic swap!).
  4. **Free-text LLM-generated citations:** Rejected — LLMs routinely invent plausible filenames and page numbers.
- **Final Decision:** **Option 1 — Composite-FK relational chat tables + immutable `sources jsonb` snapshot + automated provenance verification + separate faithfulness evaluation.**
- **Why This Decision Was Selected:** Eliminates cross-user DB corruption even under `rolbypassrls: true`, preserves historical citations after safe reprocessing swaps, keeps queries fast without redundant FKs/indexes, and fits existing `SourceCitations` UI directly.
- **Advantages:** Database-enforced tenant isolation, automatic cascade cleanup on PDF/conversation deletion, historical citation stability, clear separation between provenance vs faithfulness.
- **Disadvantages:** Small excerpt duplication in `sources jsonb` (bounded by Top-K and excerpt max length); provenance validator cannot semantically verify claim entailment automatically.
- **Trade-offs:** Small JSONB duplication traded for reprocessing-safe history; automated provenance checks paired with manual Phase 9 faithfulness scoring rather than falsely claiming zero hallucinations.
- **Consequences:** `citation.service.js` (1) verifies cited `[Ck]` exists in current turn's retrieved `Map`, (2) copies `documentId`, `documentName`, `pageStart`, `pageEnd`, and `excerpt` strictly from PostgreSQL, (3) validates `1 <= pageStart <= pageEnd <= page_count`, and (4) drops unknown IDs. If no valid sources support an answer or uncertainty dominates, mark `insufficient_context = true` / show uncertainty clearly. Implemented via `20261229184000_create_tutor_tables.sql`, `tutor.repository.js`, `rag.controller.js`, `tutor.routes.js`, `tutor-api.js`, `pdf-viewer.jsx`, and `misst-ai-panel.jsx` (verified live: `4/4` rolled-back DB checks, `182/182` backend tests, frontend `lint`/`build` exit `0`). Multi-PDF sessions (`study_session_documents`) can extend this additively later.
- **Conditions That Could Justify Changing This Decision:** Need for automated inline claim-level verification, cross-conversation citation analytics, or exact PDF highlight bounding boxes (`pdfjs-dist` offsets).
