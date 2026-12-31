# StudyHelp Documentation Index

Welcome to the StudyHelp technical documentation hub. Every document is grounded in the actual repository code, migrations, and executed tests.

---

## Quick links for interviews

1. **[Master Interview Preparation Guide](interview-preparation.md)** — 90-second project pitch, end-to-end flow, concept & scenario Q&As across the entire stack.
2. **[System Architecture](architecture.md)** — Current live architecture, Mermaid request flow, database ownership model, and implementation boundaries.
3. **[Production Hardening & Review Fixes](production-hardening/README.md)** — DB resilience, graceful shutdown, `statement_timeout` health check, unified Gemini contract, concurrency guards, prompt escaping, `23505`/`503` handling, dependency audit, and `source_ingestion_id` roadmap.
4. **[Frontend Architecture & Cleanup](frontend/architecture-and-cleanup.md)** — Route map, auth guards, `Progress` removal, dead-file pruning, `React.lazy()` bundle reduction (`702.43 kB → 335.76 kB`), `globals.css` fixes, and remaining UI debt.

---

## Feature documentation

| Domain | Entry Point | Covers |
| --- | --- | --- |
| **Authentication** | [authentication/README.md](authentication/README.md) | Schema, bcrypt, Zod, JWT, refresh rotation, middleware, password reset, delete account, interview prep |
| **PDF Management** | [pdf-management/README.md](pdf-management/README.md) | Multer `memoryStorage`, `file-type` magic bytes, Supabase Storage, signed streaming, frontend reader |
| **Study Sessions** | [study-sessions/01-study-sessions-api.md](study-sessions/01-study-sessions-api.md) & [study-session-isolation.md](study-session-isolation.md) | Session CRUD, document linking, session isolation across Quizzes/Flashcards, orphan PDF cleanup |
| **RAG & MissT Tutor** | [rag/README.md](rag/README.md) | Phases 1–9, 10 ADRs (`ADR-001` to `ADR-010`), evaluation, security, [UI & RAG accuracy fixes](rag/fixes/ui-and-rag-accuracy.md), interview prep |
| **AI Notes (v1)** | [ai-notes/README.md](ai-notes/README.md) | Chapter detection, token-budget batching, fenced commits, Markdown Undo/Redo editor, staleness check |
| **Quizzes** | [quiz/architecture.md](quiz/architecture.md) | Requirements, DB schema, generation, Zod validation, context selection, scoring API, frontend runner |
| **Flashcards** | [flashcards/architecture.md](flashcards/architecture.md) | Architecture, DB schema, generation, validation, CRUD APIs, study UI, verification |
| **Frontend & Cleanup** | [frontend/architecture-and-cleanup.md](frontend/architecture-and-cleanup.md) | Route splitting, bundle optimization, dark theme alignment, Progress removal, remaining debt |
| **Production Hardening** | [production-hardening/README.md](production-hardening/README.md) | Reliability, error mapping, Gemini contract unification, concurrency locks, health timeout, lockfile audit |

---

## Operations & debugging

- **[Local Setup Guide](setup.md)** — Environment setup and startup steps.
- **[Testing Phase Log](testingPhase.md)** — Upload `ECONNRESET`, partial failure recovery, refresh-safe `client_request_id` idempotency, rate limits, and `PATCH /api/auth/me`.
- **[Central Troubleshooting](troubleshooting.md)** — Known failure modes, root causes, and fixes across auth, DB, RAG, and frontend.

---

## Current database migrations (`supabase/migrations/`)

| Order | Migration | Purpose |
| --- | --- | --- |
| 1 | `20261213185332_create_custom_auth_tables.sql` | `users`, `sessions`, `refresh_tokens`, `updated_at` & chain-cycle triggers |
| 2 | `20261215154000_create_password_reset_tokens.sql` | Hashed single-use password reset tokens |
| 3 | `20261216173000_create_documents_table.sql` | `documents` metadata & Storage path ownership |
| 4 | `20261221115000_create_study_sessions_tables.sql` | `study_sessions` & `study_session_documents` |
| 5 | `20261229125500_create_pgvector_document_chunks.sql` | `pgvector` extension, `document_chunks`, ingestion leases & fencing |
| 6 | `20261229184000_create_tutor_tables.sql` | `tutor_conversations` & `tutor_messages` |
| 7 | `20261230003000_create_quiz_tables.sql` | `quizzes`, `quiz_questions`, `quiz_attempts` |
| 8 | `20261230122000_create_flashcard_tables.sql` | `flashcard_decks`, `flashcards` |
| 9 | `20261230153000_add_study_session_isolation.sql` | Nullable `study_session_id` + composite FKs on quizzes & decks |
| 10 | `20261230190500_create_document_notes.sql` | `document_notes` with `UNIQUE (user_id, document_id, chapter_key)` & `source_ingestion_id` |
| 11 | `20261231150000_add_study_session_client_request_id.sql` | Nullable `client_request_id` partial unique index for refresh-safe session creation *(verify applied on live Supabase)* |
