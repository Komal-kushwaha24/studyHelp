# StudyHelp RAG — Audit Findings & Troubleshooting Log

Only real, verified findings are recorded here — strictly separated into **Existing Backend Maintenance (Non-RAG)** vs **RAG-Specific Audit Notes**.

---

## A. Existing Backend Maintenance Issues (Non-RAG — Track Separately)

### MAINT-001: `pg@8.23.1` strips custom `ssl.ca` when `DATABASE_URL` includes `?sslmode=require`
- **Status:** Open (separate maintenance fix — NOT modified during docs pass)
- **Location:** `backend/src/config/database.js` (`createPostgresPool`)
- **Verified Evidence (`2026-12-28`):** `new ConnectionParameters({ connectionString: '.../?sslmode=require', ssl: { ca: 'CA', rejectUnauthorized: true } }).ssl` returned `{}` (without `sslmode`, returned `{ ca: 'CA', rejectUnauthorized: true }`).

### MAINT-002: Global `23505` handler returns `"Email is already registered."` for every unique violation
- **Status:** Open (recommend fixing in a separate PR before Phase 5 live tests)
- **Location:** `backend/src/middleware/errorHandler.js` (L19–24)
- **Impact:** Any future unique constraint (e.g., `(document_id, ingestion_id, chunk_index)`) raising `23505` would mislead callers with `"Email is already registered."`.

### MAINT-003: `withTransaction()` masks `storageError.statusCode` in `deleteDocument`
- **Status:** Open (known tech debt)
- **Location:** `backend/src/config/database.js` (L143–149), `backend/src/controllers/document.controller.js` (`deleteDocument`)
- **Impact:** Holds a DB transaction open during external Storage HTTP delete and wraps thrown Storage errors as `"Database transaction failed."`.

### MAINT-004: Documentation drift in `docs/study-sessions/01-study-sessions-api.md` & `docs/setup.md`
- **Status:** Open (untouched during RAG docs revision)
- **Observed Drift:** `01-study-sessions-api.md` mentions `varchar(120)`, `position`, `attached_at`, and RLS policies, whereas `20261221115000_create_study_sessions_tables.sql` defines `text CHECK (... <= 120)`, `added_at` (no `position`), and `ENABLE ROW LEVEL SECURITY` with `0` policies. `docs/setup.md` still states `@supabase/supabase-js` is unused.

### MAINT-005: `study_session_documents` ownership checked in controller tx only (no composite FK)
- **Status:** Open (optional future hardening)
- **Location:** `supabase/migrations/20261221115000_create_study_sessions_tables.sql`

---

## B. RAG-Specific Findings & Prerequisites

### RAG-AUDIT-001: `batchEmbedContents` does not exist in `@google/genai@1.52.0`
- **Status:** Documented (avoided before implementation)
- **Location:** `backend/node_modules/@google/genai/dist/genai.d.ts` (L8116)
- **Verified Evidence (`2026-12-28`):** `hasBatchEmbedContents: false`. Use `ai.models.embedContent({ model, contents: [...], config })`.

### RAG-AUDIT-002: Live PostgreSQL check unreachable on `2026-12-28`
- **Status:** **Resolved (`2026-12-29`)** — live connection succeeded (`role: postgres`, `rolbypassrls: true`, `vector 0.8.2` installed, all 7 existing tables live incl. `study_sessions` & `study_session_documents`); Phase 5 migration applied & verified (`7/7` rolled-back checks).

### RAG-AUDIT-003: `GEMINI_API_KEY` empty in `backend/.env`
- **Status:** **Resolved (`2026-12-29`)** — key configured in local `backend/.env`; live smoke test passed (`gemini-embedding-001`, `1536` dims).

### RAG-AUDIT-005: `gemini-2.5-flash` & `gemini-2.5-flash-lite` returned `404` for new users
- **Status:** **Resolved (`2026-12-29`)**
- **Error Message:** `{"error":{"code":404,"message":"This model models/gemini-2.5-flash is no longer available to new users..."}}`
- **Fix:** Switched `DEFAULT_LLM_MODEL` to `gemini-flash-latest` in Phase 4, then updated to `gemini-3-flash-preview` in Phase 7 after `gemini-flash-latest` returned transient HTTP `503` (see `RAG-AUDIT-006`). `countTokens()` defaults to `gemini-embedding-001`.

### RAG-AUDIT-006: `gemini-flash-latest` returned transient HTTP `503` during Phase 7 smoke test
- **Status:** **Mitigated (`2026-12-29`)**
- **Observation:** `gemini-flash-latest` hit `statusCode: 503` (retried cleanly by `withRetry`, safe `GeminiApiError` thrown); `gemini-flash-lite-latest` replied in `12.89s`; `gemini-3-flash-preview` replied in `2.73s`.
- **Fix:** Set `DEFAULT_LLM_MODEL = "gemini-3-flash-preview"` in `backend/src/config/rag.js` and `.env.example` (remains overridable via `GEMINI_LLM_MODEL`).

### RAG-AUDIT-004: Assistant visible label (`MissT Tutor` vs `MissT AI`) & `workspace-api.js` stale path
- **Status:** Open (confirm before Phase 8 UI wiring)
- **Evidence:** Repo contains `30` `MissT Tutor`, `45` `MissT AI`, `0` `MissTea`; `workspace-api.js` still lists `/api/courses` instead of `/api/study-sessions`.
