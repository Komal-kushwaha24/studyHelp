# 03 — Frontend UI, Lightweight Markdown Editor & Tutor Handoff

Components:
- [notes-tab.jsx](../../frontend/src/components/notewise/notes-tab.jsx) — main chapter-wise AI Notes workspace
- [markdown-message.jsx](../../frontend/src/components/notewise/markdown-message.jsx) — pure React XSS-safe Markdown renderer
- [notes-api.js](../../frontend/src/lib/notes-api.js) — `authFetch()` API client
- [auth-api.js](../../frontend/src/lib/auth-api.js) — `ApiError` carrying `status`, `code`, and `data`
- [course-pages.jsx](../../frontend/src/components/notewise/course-pages.jsx) & [documents-pages.jsx](../../frontend/src/components/notewise/documents-pages.jsx) — mount `NotesTab` in both `/courses/:id/notes` and `/documents/:id`
- [misst-ai-panel.jsx](../../frontend/src/components/notewise/misst-ai-panel.jsx) — receives handoff prompts and auto-scrolls/focuses composer

---

## 1. Layout & States

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ ✨ Section 1 (Pages 1-5) [Ready] p.1-5   A──●──A  [🔊] [Edit] [Regen] [.md]│
├──────────────────────┬─────────────────────────────────────────────────────┤
│ CHAPTERS (4)         │ [Stale / Truncated / Error alert banners if needed] │
│ ┌──────────────────┐ │ ┌─────────────────────────────────────────────────┐ │
│ │ Section 1 [Ready]│ │ │ Introduction to Computer Networks               │ │
│ │ p.1–5 · Auto sec │ │ │ Clean rendered Markdown bullets, code, tables   │ │
│ └──────────────────┘ │ │ [Explain More]                   Page: [1] [2]  │ │
│   Section 2 [New]    │ └─────────────────────────────────────────────────┘ │
│   Section 3 [New]    │                                                     │
│   Section 4 [New]    │ (Text selection opens: ["excerpt"] Elaborate Ask AI)│
└──────────────────────┴─────────────────────────────────────────────────────┘
```

### Independent Chapter Status Pills
- `New` (not yet generated — shows on-demand empty state with **Generate AI Notes**)
- `Generating` (yellow — displays honest batch/citation progress message without fake looping percentages)
- `Ready` (green)
- `Edited` (lavender — user-edited Markdown active)
- `Partial` (yellow — `truncated: true` even after sub-batch retry)
- `Stale` (yellow — PDF was reprocessed since `source_ingestion_id`)
- `Failed` (red — safe `errorMessage` shown with retry option)

### Per-User In-Memory Cache
- `notesPayloadCache` is keyed by `${userId}:${documentId}` so switching between `Original Document` and `AI Notes` avoids flashing loading spinners while preventing cross-account leaks if users switch accounts in the same tab.

---

## 2. Lightweight Markdown Editor (Zero New Dependencies)

Tiptap/ProseMirror were intentionally excluded to keep the bundle lean and avoid rich-text HTML sanitization risks.
- **Sticky Edit Toolbar:** `Undo`, `Redo`, `Bold` (`**`), `Italic` (`*`), `Inline code` (`` ` ``), `Heading` (`##`), `Bullet list` (`-`), `Numbered list` (`1.`), plus `Revert to AI` (only when edited), `Cancel` (also clears stale error banners), and `Save`.
- **Undo/Redo Stack:** Pure React history (`MAX_UNDO_HISTORY = 60`) wired to both toolbar buttons and keyboard shortcuts (`Ctrl/Cmd+Z`, `Ctrl/Cmd+Y` / `Ctrl/Cmd+Shift+Z`).
- **Independent View Toggle:** When `isUserEdited === true`, an info banner lets the student toggle between **`View AI sections`** (original structured cards + `Page:` pills) and **`View my edits`** (edited Markdown rendered cleanly via `MarkdownMessage`, including `<hr className="misst-md-hr" />` for `---` dividers).
- **Overwrite Guard:** Clicking **Regenerate** on an edited chapter (or catching a race-condition `409 USER_EDITS_EXIST` via `err.code` / `err.data`) opens a confirmation modal with **`Keep my edits`** and a destructive red **`Overwrite & Regenerate`** button (`button-danger`).

---

## 3. Reading, Export & MissT Tutor Handoff

- **Font Size Slider (`A—A`):** Reuses persisted `notesFontSize` (`12–20px`) from `AppState`.
- **Listen (Browser TTS):** Uses native `window.speechSynthesis` (zero API cost, zero extra packages), strips Markdown markers before speaking, toggles Play/Stop, and cancels speech cleanly on chapter switch or unmount.
- **Export `.md`:** Creates a client-side UTF-8 `text/markdown` `Blob` containing `# <Doc Title> — <Chapter Title>` + `effectiveMarkdown` (exports user edits if edited, else generated notes).
- **Clickable `Page: X` Pills:** Call `onViewSource({ documentId, pageStart: pageNum, pageNumber: pageNum })`, switching directly to `Original Document` and jumping `PdfViewer` to `#page=N`.
- **`Explain More` & Selection Floating Pill (`Elaborate`, `Ask AI`, `×`):**
  - Strips raw Markdown (`**`, `*`, `` ` ``, `#`) and inserts a clean single-line prose prompt with proper spacing (`from my notes: ...`) into `MissT Tutor`.
  - `MissTAIPanel` smoothly scrolls and focuses the composer input (`composerInputRef`) whenever `pendingPrompt` arrives, keeping the user in control before pressing Send.
- **Safety:** `MarkdownMessage` renders strictly React elements — **zero `dangerouslySetInnerHTML`** — eliminating XSS risk when displaying echoed PDF text.
- **Responsive & Dark Mode:** Thin subtle dark-theme scrollbars, dark-aware warning/error pills, and stacked single-column layout below `680px`.
