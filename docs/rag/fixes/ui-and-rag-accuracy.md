# UI, UX, Citations & RAG Accuracy Fixes (`fix/rag-ui-accuracy`)

**Date:** `2026-12-30` · **Branch:** `fix/rag-ui-accuracy` *(branched from `main`)*  
**Scope:** Rendering, citation accuracy, page-jump provenance, tab-switch caching, auto-processing, and thinking-token truncation fixes across StudyHelp's PDF reader and `MissT Tutor`.  
**Latest Verification:** Backend **`195 / 195`** passed (incl. AI Notes v1) · Frontend ESLint **`0` errors, `0` warnings** · Vite build **`0` errors** (`5.25s`, `2728` modules).

---

## Summary Table

| ID | Issue Fixed | Solution Applied | Files |
| --- | --- | --- | --- |
| `FIX-01` | Assistant replies printed raw `**bold**` and `*` bullets | Added zero-dep pure React Markdown renderer (`headings`, `bold`, `italic`, lists, nested bullets, `` `code` ``, fenced blocks, pipe tables, `---` horizontal rules, clickable `[C1]` pills) — zero `dangerouslySetInnerHTML` | [markdown-message.jsx](../../../frontend/src/components/notewise/markdown-message.jsx), [misst-ai-panel.jsx](../../../frontend/src/components/notewise/misst-ai-panel.jsx), [globals.css](../../../frontend/src/styles/globals.css) |
| `FIX-02` | Long PDF names clipped `· p. 7-8` in `Sources` rows; order was unsorted (`[C3] [C1] [C4]`) | Split truncated filename (`minWidth: 0`) from fixed `flex-shrink: 0` page pill; sorted `sources` numerically (`C1, C2, ...`) on both backend and UI | [misst-ai-panel.jsx](../../../frontend/src/components/notewise/misst-ai-panel.jsx), [citation.service.js](../../../backend/src/services/rag/citation.service.js), [globals.css](../../../frontend/src/styles/globals.css) |
| `FIX-03` | First message disappeared for ~1–2s while `createTutorConversation()` ran | Showed optimistic user bubble immediately (`pendingDraft`) **before** awaiting conversation creation; cleanly rolls back & restores input on error | [misst-ai-panel.jsx](../../../frontend/src/components/notewise/misst-ai-panel.jsx) |
| `FIX-04` | Students had to upload a PDF and *then* click a separate `Process PDF` button | `uploadPdf()` now auto-triggers `POST /api/documents/:id/process` non-blockingly (`autoProcess = true`). On `503`/`429`, doc stays `uploaded` so manual button still works | [documents-context.jsx](../../../frontend/src/components/notewise/documents-context.jsx) |
| `FIX-05` | Auto-scroll jumped to the bottom of long replies/Sources, forcing scroll-up | Scrolled to the **top** (`block: 'start'`) of the newest assistant message; only scrolls to bottom while `"MissT Tutor is thinking..."` | [misst-ai-panel.jsx](../../../frontend/src/components/notewise/misst-ai-panel.jsx) |
| `FIX-06` | Citation excerpts always sliced the chunk's first `240` chars | `buildSafeExcerpt()` scores sentences by stopword-filtered query-term overlap and extracts the best matching window; `rag.service.js` passes `question` | [citation.service.js](../../../backend/src/services/rag/citation.service.js), [rag.service.js](../../../backend/src/services/rag/rag.service.js), [rag-generation.test.js](../../../backend/test/rag-generation.test.js) |
| `FIX-07` | 2-page chunks made `View →` jump 1 page early | `chunking.service.js` flushes at page boundaries once a page reaches `35%` of `targetTokens` and computes `pageStart`/`pageEnd` strictly from **primary (non-overlap) segments** while keeping overlap inside `content` | [chunking.service.js](../../../backend/src/services/rag/chunking.service.js), [chunking.test.js](../../../backend/test/chunking.test.js) |
| `FIX-08` | `PdfViewer` toolbar wrapped onto 2–3 cluttered rows above Chrome's PDF bar | Converted toolbar to a crisp single desktop row (`Sections`, status pill, icon `Reprocess`, centered truncated title, size + icon `Refresh`/`Open`/`Download`), responsive wrap below `680px` | [pdf-viewer.jsx](../../../frontend/src/components/notewise/pdf-viewer.jsx), [globals.css](../../../frontend/src/styles/globals.css) |
| `FIX-09` | Route/tab switches flashed loading spinners and fetched chats for brand-new `uploaded` PDFs | Added per-user in-memory caches (`conversationListCache`, `conversationMessagesCache`, `signedUrlMemoryCache` keyed by `${userId}:${id}`) and skipped fetching chats when `status === 'uploaded'` | [misst-ai-panel.jsx](../../../frontend/src/components/notewise/misst-ai-panel.jsx), [pdf-viewer.jsx](../../../frontend/src/components/notewise/pdf-viewer.jsx) |
| `FIX-10` | `"MissT AI"` label drift on Dashboard/Auth/Landing; `/misst-ai` showed only 1 PDF pill | Updated all visible UI labels to **`MissT Tutor`** (`workspace-pages.jsx`, `auth.jsx`, `landing.jsx`, `premium-landing.jsx`); passed all `documents` to `pillDocuments` in `StandaloneMissTAIPage` | [workspace-pages.jsx](../../../frontend/src/components/notewise/workspace-pages.jsx), [auth.jsx](../../../frontend/src/components/notewise/auth.jsx), [landing.jsx](../../../frontend/src/components/notewise/landing.jsx), [premium-landing.jsx](../../../frontend/src/components/notewise/premium-landing.jsx), [course-pages.jsx](../../../frontend/src/components/notewise/course-pages.jsx) |
| `FIX-11` *(see `RAG-FIX-005`)* | Multi-part answers cut off mid-sentence (`MAX_TOKENS`) because `gemini-3-flash-preview` hidden thinking tokens consumed `64%–92%` of `maxOutputTokens: 1024`; `finishReason` was ignored | Raised `DEFAULT_LLM_MAX_OUTPUT_TOKENS` to `4096` + `DEFAULT_LLM_THINKING_LEVEL = "LOW"`; extracted `finishReason` / `usageMetadata` / `truncated`; blocked policy stops (`502`); trimmed dangling `[C` stubs only when `truncated === true`; added amber warning banner in `MissT Tutor` | [rag.js](../../../backend/src/config/rag.js), [gemini.provider.js](../../../backend/src/providers/gemini.provider.js), [citation.service.js](../../../backend/src/services/rag/citation.service.js), [rag.service.js](../../../backend/src/services/rag/rag.service.js), [rag.controller.js](../../../backend/src/controllers/rag.controller.js), [misst-ai-panel.jsx](../../../frontend/src/components/notewise/misst-ai-panel.jsx), [troubleshooting.md](../troubleshooting.md) |

---

## Why Each Key Decision Was Made (and Alternatives Rejected)

### 1. Pure React Markdown Renderer (`FIX-01`) vs. `react-markdown` / `dangerouslySetInnerHTML`
- **Why custom React renderer:** Zero new npm dependencies, minimal bundle size, **XSS-safe** (renders React elements only — never HTML strings), and turns inline `[C1]` / `[C1, C2]` markers directly into clickable page-jump pills.
- **Why NOT `dangerouslySetInnerHTML` + regex HTML:** Classic XSS vector when untrusted PDF content is echoed back by an LLM.
- **Honest limit:** Covers standard academic Markdown (`#`–`####`, `**bold**`, `*italic*`, `` `code` ``, fenced blocks, bullets/nested bullets, numbered lists, pipe tables, `---` dividers). Exotic Markdown (e.g., footnotes, LaTeX math) is outside this helper's scope.

### 2. Query-Aware Excerpts (`FIX-06`)
- **Problem:** A chunk can cover multiple subtopics, so slicing `chunk.content.slice(0, 240)` often showed an unrelated opening line.
- **Fix:** Stopword-filtered keyword scoring selects the sentence inside the retrieved chunk with the highest overlap with the student's question (`+2` exact word match, `+1` substring match for words `>= 4` chars), adding `...` markers when trimmed mid-chunk.
- **Trade-off:** Costs `< 1 ms` and zero API calls; purely synonym-based matches fall back cleanly to the opening sentence.

### 3. Page-Boundary Flushing + Primary-Segment Provenance (`FIX-07`)
- **Subtle bug avoided:** If trailing overlap from `page 7` carries into `page 8`'s chunk and `pageStart` includes overlap segments, `pageStart` gets pulled back by a page, breaking exact page jumps.
- **Fix:** Flush before crossing to the next page when the current page already has `>= 35%` of `targetTokens` (~`245` tokens at `700` target). Keep trailing overlap inside `content` for LLM context continuity, **but compute `pageStart`/`pageEnd` strictly from non-overlap segments**.
- **Action for older PDFs:** PDFs uploaded before this change retain older 2-page chunks in `document_chunks` until reprocessed once via the **Reprocess** icon button (atomic swap keeps live answers available).

### 4. Auto-Process After Upload (`FIX-04`)
- **Why non-blocking:** Closing the upload modal immediately and letting `POST /api/documents/:id/process` run in the background removes a needless extra click.
- **Failure safety:** On `503` (concurrency cap) or `429`, the document stays cleanly at `status: 'uploaded'` with the manual **Process** button available.

### 5. Per-User Module Caches (`FIX-09`)
- **Why key by `${userId}:${docId}`:** Prevents cross-account leaks if one user logs out and another logs in within the same tab.
- **Trade-off:** In-memory only (clears on full reload); signed URLs re-check `expiresAt - 60_000` before reuse so `InvalidJWT` stays prevented.

### 6. Native `<iframe>` PDF Viewer (`FIX-08`) — Honest Limit
- Removing StudyHelp's wrapped 2-row toolbar keeps the reader compact. Chrome's embedded dark gray PDF toolbar comes from rendering via native `<iframe>`; replacing it with a custom canvas toolbar would require adding `pdfjs-dist` (~1+ MB bundle). Kept native `<iframe>` for lightweight performance.

---

## Verification Results (`2026-12-30`)

- **Backend `npm test`:** **`186 / 186` passed** after `FIX-01`–`FIX-11` (`6.46s`); later rose to **`195 / 195` passed** after AI Notes v1.
- **Live 3-question check (`Computer_Network_Exclusive_Notes_`, `gemini-3-flash-preview`, `4096`, `LOW`):** **`STOP` (`truncated: false`)** on all 3 — DLL **`5/5`**, OSI **`7/7`**, 7 OSI layers + examples **`7/7`**, `droppedCitationIds: []` (full before/after table in [troubleshooting.md](../troubleshooting.md#rag-fix-005-mid-sentence-truncation-caused-by-thinking-tokens-exhausting-maxoutputtokens-1024)).
- **Frontend:** ESLint **`0` errors, `0` warnings**; Vite production build **`0` errors**.
- **Label grep (`frontend/src/`):** Zero visible `"MissT AI"` strings remaining.
