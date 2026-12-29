# StudyHelp — Basic RAG Documentation (`docs/rag/`)

**Audit Baseline:** `main` @ `6aa3796` (`2026-12-28`) · **Revision:** Critical architecture review (`2026-12-28`)
**Current Status:** **Phases 1–8 implemented & verified (`182/182` backend tests, live DB & Gemini checks, frontend lint & build exit `0`, `2026-12-29`)** · Phase 9 not yet implemented

This directory documents the architecture, security threat model, phase-wise implementation roadmap, Architecture Decision Records (ADRs), testing/evaluation strategy, troubleshooting history, and MCA placement interview preparation for StudyHelp's document-grounded RAG pipeline.

> [!IMPORTANT]
> **Strict Status Honesty Rule:** Nothing in `docs/rag/` marks a RAG feature as implemented until code, migrations, and actual test runs succeed. `ADR-001`–`ADR-009` are **Accepted & verified** for Phases 1–8 (`ADR-010` stays a standing architectural decision). Phase 9 (evaluation & benchmarking) has not started yet.

## Documentation Map

| File | Purpose | Status |
| --- | --- | --- |
| [architecture.md](architecture.md) | Repository audit, revised Node.js RAG architecture, safe reprocessing state machine, composite-FK DB schema, exact-first indexing, API contracts, separated backend maintenance items | Revised & ready for review |
| [security.md](security.md) | Trust boundaries, prompt-injection & untrusted-PDF threat model, blast-radius containment, privacy/egress notes, ownership defense in depth | Revised & ready for review |
| [implementation-roadmap.md](implementation-roadmap.md) | Phase 1–9 dependency-aware RAG roadmap (Phase 0 sign-off) with separated non-RAG maintenance recommendations | Revised & ready for review |
| [decisions/ADR-001-pdf-extraction.md](decisions/ADR-001-pdf-extraction.md) | `unpdf@3.1.0` vs `pdfjs-dist` vs `pdf-parse` | **Accepted (Phase 1)** |
| [decisions/ADR-002-text-cleaning.md](decisions/ADR-002-text-cleaning.md) | Custom JS page-aware cleaning | **Accepted (Phase 2)** |
| [decisions/ADR-003-chunking-strategy.md](decisions/ADR-003-chunking-strategy.md) | Structure-aware recursive chunking (`700` tokens, `100` overlap hypothesis) | **Accepted (Phase 3)** |
| [decisions/ADR-004-embedding-model.md](decisions/ADR-004-embedding-model.md) | `gemini-embedding-001` via `@google/genai@1.52.0` (`1536` dims) | **Accepted & Live-Verified (Phase 4)** |
| [decisions/ADR-005-vector-database.md](decisions/ADR-005-vector-database.md) | PostgreSQL + `pgvector`: **exact cosine search first**, HNSW-compatible later | **Accepted & Live-Verified (Phase 5)** |
| [decisions/ADR-006-retrieval-strategy.md](decisions/ADR-006-retrieval-strategy.md) | Exact cosine Top-K (`3–5`) + pre-filtering + `active_ingestion_id` + threshold | **Accepted & Live-DB Verified (Phase 6)** |
| [decisions/ADR-007-llm-generation.md](decisions/ADR-007-llm-generation.md) | Grounded Gemini generation, delimiter limits, uncertainty communication | **Accepted & Live-Verified (Phase 7)** |
| [decisions/ADR-008-chat-history-and-citations.md](decisions/ADR-008-chat-history-and-citations.md) | Composite-FK chat history + **citation provenance vs answer faithfulness** (`MissT Tutor`) | **Accepted & Live-DB Verified (Phase 8)** |
| [decisions/ADR-009-processing-and-scalability.md](decisions/ADR-009-processing-and-scalability.md) | Explicit-state atomic claims, endpoint semantics, fenced staged writes, startup/periodic stale recovery | **Accepted & Live-DB Verified (Phase 6)** |
| [decisions/ADR-010-nodejs-vs-python.md](decisions/ADR-010-nodejs-vs-python.md) | Pure Node.js ES modules initially vs Python microservice | Proposed |
| [testing/test-strategy.md](testing/test-strategy.md) | Planned vs executed test clarity; exact-vs-HNSW, provenance/faithfulness, injection, concurrency, lease recovery | Revised & ready for review |
| [testing/retrieval-evaluation.md](testing/retrieval-evaluation.md) | Evaluation dataset template & Recall@K, Precision@K, MRR, Citation Provenance, Page Accuracy, Faithfulness | Revised & ready for review |
| [interview-preparation.md](interview-preparation.md) | Concept & scenario Q&A including all 7 critical review trade-offs | Revised & ready for review |
| [troubleshooting.md](troubleshooting.md) | Real audit findings separated into non-RAG maintenance vs RAG prerequisites | Revised & ready for review |

## Phase Completion Docs (`phases/`)

- [phases/phase-01-pdf-extraction.md](phases/phase-01-pdf-extraction.md) — **Done (`148/148` at end of Phase 1)**
- [phases/phase-02-text-cleaning.md](phases/phase-02-text-cleaning.md) — **Done (`155/155` at end of Phase 2)**
- [phases/phase-03-chunking.md](phases/phase-03-chunking.md) — **Done (`162/162` at end of Phase 3)**
- [phases/phase-04-embeddings.md](phases/phase-04-embeddings.md) — **Done & live-verified (`169/169` backend tests)**
- [phases/phase-05-pgvector.md](phases/phase-05-pgvector.md) — **Done & live DB verified (`7/7` rolled-back checks)**
- [phases/phase-06-retrieval.md](phases/phase-06-retrieval.md) — **Done & live DB verified (`176/176` tests + `8/8` checks)**
- [phases/phase-07-generation.md](phases/phase-07-generation.md) — **Done & live-verified (`181/181` tests + live Gemini)**
- [phases/phase-08-chat-and-citations.md](phases/phase-08-chat-and-citations.md) — **Done & live-DB verified (`182/182` tests + `4/4` DB + frontend lint/build)**

`phase-09-testing-and-evaluation.md` will be written after Phase 9 is implemented and verified.

## Related Existing Repo Docs
- [../architecture.md](../architecture.md) · [../setup.md](../setup.md) · [../authentication/README.md](../authentication/README.md) · [../pdf-management/README.md](../pdf-management/README.md) · [../study-sessions/01-study-sessions-api.md](../study-sessions/01-study-sessions-api.md) · [../troubleshooting.md](../troubleshooting.md) · [../interview-preparation.md](../interview-preparation.md)
