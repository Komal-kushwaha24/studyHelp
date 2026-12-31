# StudyHelp architecture

StudyHelp is a full-stack academic learning platform combining custom JWT authentication, private PDF management, document-grounded RAG tutoring (**MissT Tutor**), chapter-wise **AI Notes**, **AI Quizzes**, and **AI Flashcards**.

## High-level system architecture

```mermaid
flowchart TB
    subgraph Client["Frontend (frontend/ — React 19 + Vite 7)"]
        SPA["Route-split SPA\nAuthProvider + DocumentsProvider\nStudySessionsProvider + AppStateProvider"]
    end

    subgraph Server["Backend (backend/ — Node.js + Express 5)"]
        MW["Middleware\ncors · rateLimit · authenticate · validate · upload · errorHandler"]
        CTRL["Controllers\nauth · document · studySession · ragIngestion · tutor · notes · quiz · flashcard"]
        SVC["Services\nai/helpers.js · rag/* · quiz/* · flashcards/*"]
        REPO["Repositories\nParameterized SQL (pg pool + withTransaction)"]
        PROV["Providers\ngemini.provider.js · supabase.js · mailer.js"]
    end

    subgraph Infra["External Infrastructure"]
        PG["Supabase PostgreSQL\n+ pgvector (TLS verified)"]
        ST["Supabase Storage\n(private study-materials bucket)"]
        GEM["Google Gemini API\n(Embeddings + Generation)"]
        SMTP["SMTP Provider\n(Password reset links)"]
    end

    SPA -->|"/api/* (same-origin proxy + HttpOnly cookie)"| MW
    MW --> CTRL --> SVC
    SVC --> REPO --> PG
    SVC --> PROV
    PROV --> GEM
    CTRL --> ST
    CTRL --> SMTP
```

## Key architectural principles

1. **Backend-as-trust-boundary:** React never talks to PostgreSQL, Supabase Storage admin APIs, SMTP, or Gemini directly. All secrets (`DATABASE_URL`, `JWT_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `SMTP_PASS`) stay inside `backend/`.
2. **Defense-in-depth ownership isolation:** Every table enables Row Level Security (RLS) with default-deny (no public PostgREST policies), every Express query filters strictly by `req.user.id`, and child tables enforce composite foreign keys (`(user_id, id)`).
3. **Separated AI layers:** Prompt building, untrusted boundary-tag escaping (`neutralizeBoundaryTags`), token accounting (`accumulateTokenUsage`), concurrency guards (`createInFlightGuard`), and Gemini SDK calls (`gemini.provider.js`) are isolated from controllers and repositories.
4. **Canonical Gemini contract:** Both `generateGroundedAnswer()` and `generateStructuredJson()` execute through a shared `executeContentGeneration()` helper with per-attempt `AbortSignal.timeout()`, uppercase `ThinkingLevel` normalization, policy-block rejection (`BLOCKED_FINISH_REASONS`), explicit `MAX_TOKENS` detection (`truncated`), and normalized `usageMetadata`.
5. **Single-origin cookie strategy:** The frontend uses relative `/api/...` paths. Locally, Vite proxies `/api` to `http://127.0.0.1:3000` (explicit IPv4 avoids Windows `localhost` reset hiccups); in production, same-origin rewrites keep `SameSite=Lax` `HttpOnly` refresh cookies working seamlessly.

## Module & route map

| Prefix | Router | Responsibility |
| --- | --- | --- |
| `/api/health` | `server.js` | Express + PostgreSQL readiness check (`SET LOCAL statement_timeout`, destroys hung socket) |
| `/api/auth` | `auth.routes.js` | Register, login, refresh rotation, logout, `GET`/`PATCH /me`, forgot/reset password, delete account |
| `/api/documents` | `document.routes.js` | PDF upload/list/rename/delete/signed streaming, RAG ingestion triggers (`/process`, `/retry`, `/reprocess`), AI Notes (`/notes`), quiz history |
| `/api/study-sessions` | `studySession.routes.js` | Persistent sessions, PDF linking, idempotent `client_request_id` creation, orphan PDF cleanup, dashboard stats |
| `/api/tutor` | `tutor.routes.js` | Document-grounded MissT Tutor conversations, RAG retrieval, citations |
| `/api/quizzes` | `quiz.routes.js` | Grounded quiz generation, attempt scoring, duplicate-attempt guard, result review |
| `/api/flashcards` | `flashcard.routes.js` | Grounded deck generation, card/deck CRUD |

## Current boundaries (not yet implemented)

- **Quiz & Flashcards source staleness:** `source_ingestion_id` tracking is live on `document_notes`, planned for `quizzes` and `flashcard_decks` ([blueprint](production-hardening/README.md#5-remaining-p0-source-staleness-blueprint)).
- **AI Summary (`SummaryTab`):** UI placeholder ready; backend `document_summaries` table/API pending.
- **Persistent AI cost metering:** `ai_usage_logs` and daily/monthly spend caps pending (rate limits are currently in-memory per process).
- **Distributed workers / queues:** Single-instance Node.js process handles ingestion leases and in-flight locks; Redis/BullMQ is intentionally deferred until horizontal scaling requires it.
- **Paste Text backend persistence:** Currently stored in browser `localStorage` only.

## Related documentation

- [Documentation Index](README.md)
- [Authentication Docs](authentication/README.md)
- [PDF Management Docs](pdf-management/README.md)
- [Study Sessions API](study-sessions/01-study-sessions-api.md)
- [RAG & MissT Tutor Docs](rag/README.md)
- [AI Notes Docs](ai-notes/README.md)
- [Quiz Architecture](quiz/architecture.md) · [Flashcards Architecture](flashcards/architecture.md)
- [Frontend Architecture & Cleanup](frontend/architecture-and-cleanup.md)
- [Production Hardening & Review Fixes](production-hardening/README.md)
- [Testing Phase](testingPhase.md) · [Troubleshooting](troubleshooting.md) · [Interview Preparation](interview-preparation.md)
