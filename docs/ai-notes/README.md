# StudyHelp — AI Notes v1 Documentation (`docs/ai-notes/`)

**Status:** Implemented, live-DB verified, live-Gemini verified on both PDFs, and live Chrome click-through verified (`2026-12-30`)  
**Branch:** `fix/rag-ui-accuracy` · **New npm packages added:** `0`

AI Notes v1 turns any indexed (`status = 'ready'`) StudyHelp PDF into **chapter-wise, page-cited, editable study notes** persisted in PostgreSQL — built directly on top of the existing `public.document_chunks` table and `@google/genai` Gemini provider without re-downloading or re-parsing PDFs.

---

## End-to-End Architecture Flow

```text
React Frontend (NotesTab inside CourseNotesTab & PdfStudySessionWorkspace)
  ├── Chapter Rail       : Independent status per chapter (New / Generating / Ready / Edited / Partial / Stale / Failed)
  ├── Section Cards      : Pure React MarkdownMessage + clickable Page pills -> jumps PdfViewer (#page=N)
  ├── Tutor Handoff      : "Explain More" + selection pill ("Elaborate", "Ask AI") -> focuses MissT Tutor composer
  ├── Markdown Editor    : Zero-dep Undo/Redo stack + formatting toolbar + Save / Revert to AI
  ├── Reading Tools      : Font size slider, Listen (window.speechSynthesis), Export .md (Blob download)
  └── authFetch()        : Sends Bearer JWT to:
                             ├── GET   /api/documents/:id/notes
                             ├── POST  /api/documents/:id/notes/generate   (rate-limited: 12/min/user)
                             └── PATCH /api/documents/:id/notes/:chapterKey
                                     |
                                     v
Express Backend (notes.controller.js -> notes.service.js -> notes.repository.js)
  ├── Chapter Detection  : Consecutive section_heading groups, OR token-budgeted page-range fallback
  ├── Atomic Lease Claim : INSERT ... ON CONFLICT (user_id, document_id, chapter_key) DO UPDATE
  ├── Token Batching     : Consecutive chunks packed by RAG_NOTES_BATCH_INPUT_TOKENS (default 2200)
  ├── Gemini JSON Call   : Reuses RAG-FIX-005 defaults (4096 maxOutputTokens, LOW thinking, temp 0.2, 60s timeout)
  ├── Truncation Retry   : Splits MAX_TOKENS / unparseable batch in half & retries ONCE (never silent truncation)
  ├── Provenance Check   : Maps model labels (C1, C2...) -> real PostgreSQL chunk UUIDs & page_start..page_end
  └── Fenced Commit      : UPDATE ... WHERE generation_attempt_id = $attemptId (preserves prior notes/edits on failure)
                                     |
                                     v
Supabase PostgreSQL
  ├── public.document_chunks  (read-only source: status='ready' & ingestion_id = active_ingestion_id)
  └── public.document_notes   (UNIQUE(user_id, document_id, chapter_key) + composite ownership FK + RLS enabled)
```

---

## Documentation Map

| File | What It Covers |
| --- | --- |
| [01-database-and-architecture.md](01-database-and-architecture.md) | `document_notes` schema, `UNIQUE (user_id, document_id, chapter_key)`, composite FK, RLS, atomic concurrency lease, staleness detection, and independent user edits |
| [02-generation-pipeline-and-api.md](02-generation-pipeline-and-api.md) | Chapter detection & fallback, token-budgeted batching, `MAX_TOKENS` sub-batch retry, prompt-injection hygiene, server-side citation verification, API contracts & error codes |
| [03-frontend-and-editor.md](03-frontend-and-editor.md) | `NotesTab` UI, chapter rail, `MarkdownMessage` (`---` horizontal rules), lightweight Undo/Redo editor, overwrite confirmation modal, TTS `Listen`, `Export .md`, and `MissT Tutor` handoff |
| [04-testing-and-interview-prep.md](04-testing-and-interview-prep.md) | `195 / 195` backend tests, live Supabase concurrency/FK checks, live Gemini results on both PDFs, live Chrome verification, trade-offs, known limits, and MCA interview Q&A |

---

## Source Files Index

- **Migration:** [20261230190500_create_document_notes.sql](../../supabase/migrations/20261230190500_create_document_notes.sql)
- **Config:** [backend/src/config/rag.js](../../backend/src/config/rag.js) (`resolveNotesConfig()`), [.env.example](../../.env.example)
- **Provider:** [backend/src/providers/gemini.provider.js](../../backend/src/providers/gemini.provider.js) (`responseMimeType` option)
- **Validation:** [backend/src/validation/notes.schema.js](../../backend/src/validation/notes.schema.js)
- **Repository:** [backend/src/repositories/notes.repository.js](../../backend/src/repositories/notes.repository.js)
- **Service:** [backend/src/services/rag/notes.service.js](../../backend/src/services/rag/notes.service.js)
- **Controller & Routes:** [backend/src/controllers/notes.controller.js](../../backend/src/controllers/notes.controller.js), [backend/src/routes/document.routes.js](../../backend/src/routes/document.routes.js)
- **Tests:** [backend/test/notes.test.js](../../backend/test/notes.test.js)
- **Frontend:** [notes-api.js](../../frontend/src/lib/notes-api.js), [auth-api.js](../../frontend/src/lib/auth-api.js), [notes-tab.jsx](../../frontend/src/components/notewise/notes-tab.jsx), [markdown-message.jsx](../../frontend/src/components/notewise/markdown-message.jsx), [misst-ai-panel.jsx](../../frontend/src/components/notewise/misst-ai-panel.jsx), [course-pages.jsx](../../frontend/src/components/notewise/course-pages.jsx), [documents-pages.jsx](../../frontend/src/components/notewise/documents-pages.jsx), [globals.css](../../frontend/src/styles/globals.css)

## Deferred to v2 (Intentionally Out of Scope)

- Multi-PDF combined session notes.
- Generated diagrams (`Mermaid` / SVG per section).
- Embedded PDF figure thumbnails (`unpdf` currently extracts text only).
- `Quiz Me` button inside the text-selection floating pill (awaits AI Quizzes backend).
