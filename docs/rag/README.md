# StudyHelp — Basic RAG Documentation (`docs/rag/`)

**Audit Baseline:** `main` @ `6aa3796` (`2026-12-28`) · **Revision:** Critical architecture review (`2026-12-28`)
**Current Status:** **Phases 1–9 implemented & verified (`183/183` backend tests, real `17`-Q eval, live `pgvector 0.8.2` Exact-vs-HNSW benchmark, frontend lint/build exit `0`, `2026-12-29`)**

This directory documents the architecture, security threat model, phase-wise implementation roadmap, Architecture Decision Records (ADRs), testing/evaluation strategy, troubleshooting history, and MCA placement interview preparation for StudyHelp's document-grounded RAG pipeline.

> [!IMPORTANT]
> **Strict Status Honesty Rule:** Nothing in `docs/rag/` marks a RAG feature as implemented until code, migrations, and actual test runs succeed. All core phases (`1–9`), `ADR-001`–`ADR-009`, and all `3 / 3` live adversarial prompt-injection fixtures (`INJ-1`–`INJ-3`) are **Accepted & verified** (`ADR-010` stands as the Node.js runtime decision). Only an optional manual `Ctrl+C` Express-process kill/restart E2E remains unexecuted.

## Documentation Map

| File | Purpose | Status |
| --- | --- | --- |
| [architecture.md](architecture.md) | Repository audit, modular Node.js RAG architecture, safe reprocessing state machine, composite-FK DB schema, exact-first indexing, API contracts, separated backend maintenance items | Implemented & verified (Phases 1–9) |
| [security.md](security.md) | Trust boundaries, prompt-injection & untrusted-PDF threat model, blast-radius containment, privacy/egress notes, ownership defense in depth | Implemented & verified (Phases 1–9) |
| [implementation-roadmap.md](implementation-roadmap.md) | Phase 1–9 dependency-aware RAG roadmap with separated non-RAG maintenance recommendations | **All 9 phases completed** |
| [decisions/ADR-001-pdf-extraction.md](decisions/ADR-001-pdf-extraction.md) | `unpdf@3.1.0` vs `pdfjs-dist` vs `pdf-parse` | **Accepted (Phase 1)** |
| [decisions/ADR-002-text-cleaning.md](decisions/ADR-002-text-cleaning.md) | Custom JS page-aware cleaning | **Accepted (Phase 2)** |
| [decisions/ADR-003-chunking-strategy.md](decisions/ADR-003-chunking-strategy.md) | Structure-aware recursive chunking (`700` tokens, `100` overlap hypothesis) | **Accepted (Phase 3)** |
| [decisions/ADR-004-embedding-model.md](decisions/ADR-004-embedding-model.md) | `gemini-embedding-001` via `@google/genai@1.52.0` (`1536` dims) | **Accepted & Live-Verified (Phase 4)** |
| [decisions/ADR-005-vector-database.md](decisions/ADR-005-vector-database.md) | PostgreSQL + `pgvector`: **exact cosine search first**, HNSW-compatible later | **Accepted & Live-Verified (Phase 5)** |
| [decisions/ADR-006-retrieval-strategy.md](decisions/ADR-006-retrieval-strategy.md) | Exact cosine Top-K (`3–5`) + pre-filtering + `active_ingestion_id` + threshold | **Accepted & Live-DB Verified (Phase 6)** |
| [decisions/ADR-007-llm-generation.md](decisions/ADR-007-llm-generation.md) | Grounded Gemini generation, delimiter limits, uncertainty communication | **Accepted & Live-Verified (Phase 7)** |
| [decisions/ADR-008-chat-history-and-citations.md](decisions/ADR-008-chat-history-and-citations.md) | Composite-FK chat history + **citation provenance vs answer faithfulness** (`MissT Tutor`) | **Accepted & Live-DB Verified (Phase 8)** |
| [decisions/ADR-009-processing-and-scalability.md](decisions/ADR-009-processing-and-scalability.md) | Explicit-state atomic claims, endpoint semantics, fenced staged writes, startup/periodic stale recovery | **Accepted & Live-DB Verified (Phase 6)** |
| [decisions/ADR-010-nodejs-vs-python.md](decisions/ADR-010-nodejs-vs-python.md) | Pure Node.js ES modules initially vs Python microservice | **Accepted (Phases 1–9)** |
| [testing/test-strategy.md](testing/test-strategy.md) | Executed vs optional checks; exact-vs-HNSW, provenance/faithfulness, injection, concurrency, lease recovery | Verified (`183/183` backend + live DB/Gemini) |
| [testing/retrieval-evaluation.md](testing/retrieval-evaluation.md) | Measured `17`-Q eval, `8`-Q generation review, `3/3` injection results & Exact-vs-HNSW benchmark | Executed (`2026-12-29`) |
| [interview-preparation.md](interview-preparation.md) | Concept & scenario Q&A backed by real measured numbers and catches | Updated (Phases 1–9) |
| [troubleshooting.md](troubleshooting.md) | Non-RAG maintenance items + real RAG bugs fixed (`InvalidJWT`, `0 KB`, `401`, `[C1, C2]`, `429`, UI/RAG accuracy fixes) | Updated (`2026-12-30`) |
| [fixes/ui-and-rag-accuracy.md](fixes/ui-and-rag-accuracy.md) | UI, UX, citation & RAG accuracy fixes (`FIX-01`–`FIX-11`): Markdown renderer, page badges, auto-process, query-aware excerpts, page-bounded chunking, caching, thinking-token truncation fix | **Verified on `fix/rag-ui-accuracy`** |
| [../ai-notes/README.md](../ai-notes/README.md) | Chapter-wise AI Notes v1 detailed docs: `document_notes` schema, concurrency lease, token-budget batching, `MAX_TOKENS` retry, DB-verified citations, Undo/Redo editor, tests & interview prep | **Implemented & verified (`fix/rag-ui-accuracy`)** |

## Phase Completion Docs (`phases/`)

- [phases/phase-01-pdf-extraction.md](phases/phase-01-pdf-extraction.md) — **Done (`148/148` at end of Phase 1)**
- [phases/phase-02-text-cleaning.md](phases/phase-02-text-cleaning.md) — **Done (`155/155` at end of Phase 2)**
- [phases/phase-03-chunking.md](phases/phase-03-chunking.md) — **Done (`162/162` at end of Phase 3)**
- [phases/phase-04-embeddings.md](phases/phase-04-embeddings.md) — **Done & live-verified (`169/169` backend tests)**
- [phases/phase-05-pgvector.md](phases/phase-05-pgvector.md) — **Done & live DB verified (`7/7` rolled-back checks)**
- [phases/phase-06-retrieval.md](phases/phase-06-retrieval.md) — **Done & live DB verified (`176/176` tests + `8/8` checks)**
- [phases/phase-07-generation.md](phases/phase-07-generation.md) — **Done & live-verified (`181/181` tests + live Gemini)**
- [phases/phase-08-chat-and-citations.md](phases/phase-08-chat-and-citations.md) — **Done & live-DB verified (`182/182` tests + `4/4` DB + frontend lint/build + 3 live fixes)**
- [phases/phase-09-testing-and-evaluation.md](phases/phase-09-testing-and-evaluation.md) — **Done (`183/183` tests, real eval, Exact-vs-HNSW benchmark, `[C1, C2]` fix)**

## Related Existing Repo Docs
- [../architecture.md](../architecture.md) · [../setup.md](../setup.md) · [../authentication/README.md](../authentication/README.md) · [../pdf-management/README.md](../pdf-management/README.md) · [../study-sessions/01-study-sessions-api.md](../study-sessions/01-study-sessions-api.md) · [../troubleshooting.md](../troubleshooting.md) · [../interview-preparation.md](../interview-preparation.md)
