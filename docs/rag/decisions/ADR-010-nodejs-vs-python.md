# ADR-010: Node.js (ES Modules) vs Python Microservice for Initial RAG

- **Status:** **Accepted (`2026-12-29`, implemented across Phases 1–9 in pure Node.js ES modules)**
- **Context:** Most online RAG tutorials use Python (`LangChain` / `FastAPI`), leading teams to spin up a second Python backend even when their app is already built in Node.js + Express (`backend/`), React/Vite (`frontend/`), and `@google/genai@1.52.0`.
- **Problem:** Decide whether to implement StudyHelp's initial Basic RAG pipeline inside the existing Node.js + Express ES-module backend or introduce a separate Python microservice.
- **Options Considered:**
  1. **100% Node.js + Express (ES modules) inside existing `backend/`:** Single codebase, single `package.json`, single deployment, reuses `authenticate`, `pg` pool, `supabase.js`, `zod`, `@google/genai`, and `node --test`.
  2. **Separate Python microservice (`FastAPI`) alongside Node.js:** Access to mature Python ML/PDF ecosystem (`Docling`, `PyMuPDF`, `sentence-transformers`, `RAGAS`), but introduces a second runtime, second deployment target, service-to-service auth, extra latency hop, duplicate DB/env config, and double debugging/maintenance burden.
- **Final Decision:** **Option 1 — Pure JavaScript (ES modules) in the existing Node.js + Express backend for the initial RAG implementation.**
- **Why This Decision Was Selected:** Basic RAG in StudyHelp is **I/O-bound, not compute-bound**: heavy neural inference (embeddings + generation) happens remotely on Google's Gemini API over HTTPS, vector math happens inside PostgreSQL/`pgvector`, and PDF parsing + recursive chunking of `<= 20 MB` digital PDFs run fast in Node.js (`unpdf`). Python adds massive operational complexity with zero accuracy improvement for Basic RAG.
- **Advantages:** One runtime, one CI/test runner (`node --test`), shared auth/validation/DB pool, zero cross-service serialization/auth bugs, faster iteration for a small team.
- **Disadvantages:** Slightly less mature PDF table/math/layout libraries than Python (`PyMuPDF`, `Docling`, `Marker`); cannot directly run PyTorch models in-process.
- **Trade-offs:** Slightly narrower specialized ML tooling traded for dramatically cleaner architecture, lower latency, easier deployment, and lower cost.
- **Consequences:** All RAG stages stay modular behind provider/service boundaries (`pdfExtraction.service.js`, `gemini.provider.js`, `retrieval.service.js`), so a future Python worker could replace **just** one stage (e.g., complex layout extraction or local reranking) via HTTP or a shared job queue without rewriting Express routes, Auth, or React.
- **Conditions That Could Justify Introducing a Python Service Later:**
  - Heavy scanned-PDF OCR or complex scientific table/LaTeX extraction needing `Docling`, `Marker`, or `PyMuPDF`.
  - Self-hosted local embeddings or cross-encoder reranking models (`PyTorch`, `sentence-transformers`, `bge-reranker`).
  - Strict zero-cloud-egress privacy requirements forcing local/on-prem inference instead of sending PDF chunks to Google's Gemini API (see [security.md](../security.md)).
  - Custom ML fine-tuning, NLP pipelines, or automated Python-only evaluation frameworks (`RAGAS` / `DeepEval`) run as offline scripts/workers.
