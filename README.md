# StudyHelp

**StudyHelp** is a document-grounded academic learning platform built around **MissT Tutor**. Students upload course PDFs into isolated Study Sessions, read PDFs alongside page-cited AI answers, generate chapter-wise study notes, and practice with grounded quizzes and flashcards.

> **Core design rule:** MissT Tutor, AI Notes, Quizzes, and Flashcards stay anchored to the authenticated user's uploaded PDFs (PostgreSQL + `pgvector`) with verified source references — never unrestricted general-knowledge chat or fabricated citations.

---

## Architecture overview

```mermaid
flowchart LR
    UI["React 19 + Vite SPA\n(frontend/)"] -->|"/api/* (relative proxy + HttpOnly cookie)"| API["Express 5 API\n(backend/)"]
    API --> AUTH["Custom JWT + bcrypt\nRefresh Rotation & Rate Limits"]
    API --> DOCS["PDF Pipeline\nMulter + unpdf + Cleaning + Chunking"]
    API --> AI["Shared AI Layer\ngemini.provider.js + helpers.js"]
    AI --> LLM["Gemini API\n(Embeddings + Generation)"]
    API --> PG["Supabase PostgreSQL\n+ pgvector (direct TLS pg pool)"]
    API --> ST["Supabase Storage\n(private study-materials bucket)"]
```

- **Frontend:** React 19, Vite 7, React Router 7, Tailwind CSS v4, Lucide icons, route-level `React.lazy()` code splitting.
- **Backend:** Node.js (ES modules), Express 5, Zod strict validation, `pg` connection pool with TLS verification (`prod-ca-2021.crt`), `@google/genai`, `@supabase/supabase-js`.
- **Database:** Supabase PostgreSQL with `pgvector`, composite ownership foreign keys (`(user_id, id)`), and default-deny Row Level Security (RLS).

---

## Feature status

| Area | Status | Details |
| --- | --- | --- |
| Custom Authentication | Implemented | Register, login, 15-min HS256 JWT + 7-day `HttpOnly` refresh rotation with reuse detection, logout, forgot/reset password, `GET`/`PATCH /api/auth/me`, delete account |
| PDF Management | Implemented | Private Supabase Storage (`study-materials`), 20 MB limit, binary magic-byte validation, rename, delete, signed preview/download |
| Study Sessions | Implemented | PostgreSQL sessions linked to owned PDFs, `client_request_id` idempotent refresh-safe creation, orphan PDF cleanup on delete, dashboard stats |
| RAG & MissT Tutor | Implemented | Page-aware extraction (`unpdf`), header/footer cleaning, token-budget chunking, Gemini embeddings, exact cosine `pgvector` retrieval, grounded answers, inline citations, persistent chat history |
| AI Notes (v1) | Implemented | Heading grouping + page-range fallback sections, token-budgeted batching, truncation sub-batch retry, DB-verified `pageNumbers`, Markdown Undo/Redo editor, `source_ingestion_id` staleness check |
| AI Quizzes | Implemented | 10–30 MCQ / True-False generation, representative context selection, Zod validation, server-side scoring, duplicate-attempt guard, history, per-doc in-flight lock |
| AI Flashcards | Implemented | 10/15/20/30 deck generation, CRUD APIs, study flip UI, per-doc in-flight lock |
| Production Hardening | Implemented | DB pool resilience, graceful shutdown, `GET /api/health` (`SET LOCAL statement_timeout` + socket destroy on timeout), unified Gemini response contract, per-attempt `AbortSignal`, safe `23505`/`503` mapping, rate limiters, boundary-tag escaping |
| Source Staleness (Quiz & Flashcards) | Planned | Additive `source_ingestion_id` migration for `quizzes` and `flashcard_decks` ([blueprint](docs/production-hardening/README.md#5-remaining-p0-source-staleness-blueprint)) |
| AI Summary (`SummaryTab`) | Planned | UI empty state present; backend `document_summaries` table and API pending |
| Flashcard Mastery / SM-2 & Cost Metering | Planned | DB mastery columns, `updated_at` trigger, and `ai_usage_logs` pending |

---

## Quick start (local development)

### Prerequisites
- Node.js 20+ and npm
- Supabase PostgreSQL database (with `pgvector` enabled) and private `study-materials` Storage bucket
- Google Gemini API key

### 1. Configure environment variables
Copy [.env.example](.env.example) to `backend/.env` and populate all required secrets (`DATABASE_URL`, `JWT_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, SMTP settings). Never put backend secrets in `frontend/`.

### 2. Install dependencies & run
```powershell
# Terminal 1 — Backend (http://127.0.0.1:3000)
cd backend
npm install
npm run dev

# Terminal 2 — Frontend (http://localhost:5173, proxies /api -> 127.0.0.1:3000)
cd frontend
npm install
npm run dev
```

### 3. Verify tests & build
```powershell
# Backend test suite (Node built-in test runner)
cd backend
npm test

# Frontend lint, production build, and API client tests
cd frontend
npm run lint
npm run build
node --test test/*.test.js
```

---

## Repository structure

```text
studyHelp/
├── backend/              # Express 5 API, auth, PDF, RAG, Notes, Quiz, Flashcards
│   ├── src/config/       # env, database pool, supabase, rag config
│   ├── src/controllers/  # HTTP handlers
│   ├── src/middleware/   # authenticate, validate, rateLimit, upload, errorHandler
│   ├── src/providers/    # Gemini SDK wrapper (canonical contract)
│   ├── src/repositories/ # Parameterized SQL data access
│   ├── src/routes/       # Express routers
│   ├── src/services/     # ai/helpers, rag/, quiz/, flashcards/
│   ├── src/utils/        # tokens, password, mailer, gracefulShutdown, storageCleanup
│   ├── src/validation/   # Strict Zod schemas
│   └── test/             # Automated backend unit & integration tests
├── frontend/             # React 19 + Vite 7 SPA (route-level code splitting)
│   ├── src/components/   # Layout, UI primitives, feature workspaces
│   ├── src/lib/          # API clients, defaults, utils
│   ├── src/styles/       # Tailwind v4 design tokens (globals.css, premium-landing.css)
│   └── test/             # API client unit tests
├── supabase/migrations/  # Additive PostgreSQL & pgvector SQL migrations
└── docs/                 # Full architecture, phase docs, ADRs, and interview guides
```

---

## Documentation

Start at the **[Documentation Index](docs/README.md)** for feature deep-dives, architecture decision records, troubleshooting, and interview preparation:

- [System Architecture](docs/architecture.md)
- [General Interview Preparation Guide](docs/interview-preparation.md)
- [Production Hardening & Review Fixes](docs/production-hardening/README.md)
- [Frontend Architecture & Cleanup](docs/frontend/architecture-and-cleanup.md)
- [RAG & MissT Tutor Docs](docs/rag/README.md)
- [AI Notes Docs](docs/ai-notes/README.md)
- [Authentication Docs](docs/authentication/README.md)
- [PDF Management Docs](docs/pdf-management/README.md)
- [Quiz Architecture](docs/quiz/architecture.md) & [Flashcards Architecture](docs/flashcards/architecture.md)
- [Central Troubleshooting](docs/troubleshooting.md)

---

## Security notes

- All private keys (`DATABASE_URL`, `JWT_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `SMTP_PASS`) remain strictly server-side.
- Every resource query scopes by authenticated `req.user.id`; composite foreign keys (`(user_id, id)`) backstop ownership at the database level.
- Uploaded PDFs are treated as untrusted input: binary magic-byte validation, private storage, separated `systemInstruction`, neutralized `<document_context>` fence tags, and zero LLM tool access.
- Access tokens live in React memory only; refresh tokens use `HttpOnly`, `SameSite=Lax` cookies with SHA-256 hashing and rotation reuse detection.
