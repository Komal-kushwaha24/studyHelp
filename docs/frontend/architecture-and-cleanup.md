# Frontend Architecture, Cleanup & Styling

This document covers StudyHelp's React 19 + Vite 7 frontend structure, the `frontendcleanup` (`b2097df`) and `globals.css` fixes, the `PATCH /api/auth/me` settings integration, scaffolding hygiene verification, and remaining structural debt.

---

## 1. Route map & auth guards

All routes are defined in [App.jsx](../../frontend/src/App.jsx) using **route-level `React.lazy()` + `<Suspense>`** so visitors load only the code required for their current screen (keeping the persistent sidebar and topbar mounted inside `WorkspaceLayout`).

| Group | Routes | Guard / Notes |
| --- | --- | --- |
| Public marketing | `/`, `/features`, `/how-it-works`, `/about` | `/` renders `PremiumLanding` (isolates `framer-motion` into its own lazy chunk) |
| Authentication | `/login`, `/signup`, `/forgot-password`, `/reset-password` | `/login` & `/signup` use `GuestRoute` |
| Entry / onboarding | `/start` | Guided session creation entry screen |
| Authenticated workspace | `/dashboard`, `/sessions/new`, `/documents`, `/documents/:docId` | `ProtectedRoute` |
| Study Session workspace | `/courses/:courseId/{original,notes,summary,flashcards,quizzes}` | Exactly 5 primary tabs; legacy `misst-ai`/`tutor`/`documents` sub-paths redirect to `original` |
| Standalone tools | `/misst-ai` (`/tutor/*` redirects), `/quizzes`, `/quizzes/:quizId`, `/flashcards`, `/flashcards/:deckId`, `/settings/*` | `ProtectedRoute` |
| Legacy redirect | `/analytics/*` → `/dashboard` | Preserves old bookmarks after standalone `Progress` page removal |

---

## 2. State management overview

| Context | Source of Truth | Responsibility |
| --- | --- | --- |
| `AuthProvider` | Backend (`/api/auth/*`) + React memory | In-memory `accessToken`, `user`, single-flight refresh, `updateProfileName` (`PATCH /api/auth/me`) |
| `DocumentsProvider` | Backend (`/api/documents/*`) | User-scoped uploaded PDF list, upload, rename, delete |
| `StudySessionsProvider` | Backend (`/api/study-sessions/*`) | User-scoped sessions, linked documents, session creation/updates |
| `AppStateProvider` | `localStorage` (per-user key) | UI theme (`light`/`dark`), `notesFontSize`, `focusedReading`, `activeDocumentId`, guest/fallback `documentSessions`, plus legacy local arrays pending decomposition |

---

## 3. Cleanup & optimization summary

### A. Standalone `Progress` removal & dead-file pruning (`b2097df`, merged in `d4a3079`)
Removed the redundant standalone `Progress` (`/analytics`) page because the Dashboard already displays live PostgreSQL stats (`studySessions`, `documents`, `quizzes`, `flashcardDecks`).

| Deleted File | Reason |
| --- | --- |
| `frontend/src/components/notewise/analytics-page.jsx` | Standalone `Progress` page replaced by Dashboard live stats |
| `frontend/src/lib/analytics-engine.js` | Client-side helper used solely by `analytics-page.jsx` |
| `frontend/src/lib/workspace-api.js` | Unused 0-import stub referencing outdated `/api/courses` routes |
| `frontend/src/components/notewise/hero-book.jsx` | Unused visual component referenced only by unmounted `Landing()` |

Also cleaned:
- Removed `Progress` from sidebar navigation, `⌘K` palette, and active-route detection in `shared.jsx`, plus removed misleading `localStorage` `"Notes"` / `"chat"` counters from `Recents`.
- Removed unused `Landing`, `PreviewWindow`, `ChartNoAxesCombined`, `Check`, and `ChevronRight` exports/imports from `landing.jsx`, and replaced outdated `"upcoming backend phases"` copy in `About`.
- Updated `premium-landing.jsx` feature card `04` to link to `/dashboard` (`04 / DASHBOARD & STUDY HUB`).
- Replaced internal `TODO(backend)` text inside `summary-tab.jsx` with honest student-facing status pointing to `AI Notes`.
- Reset `defaultProfile.plan` from `'Frontend UI'` to `''` in `defaults.js`.

### B. Route-level code splitting result (Vite production build)

| Metric | Before (`main` @ `8a6297a`) | After (`fix/production-hardening`) | Change |
| --- | --- | --- | --- |
| Main initial JS chunk | `702.43 kB` (gzip `216.89 kB`) | **`335.76 kB`** (gzip **`105.89 kB`**) | **-52.2%** |
| Vite `>500 kB` chunk warning | Present | **Eliminated** | Fixed |
| `framer-motion` landing chunk | Bundled on every route | Isolated in `premium-landing-*.js` (`185.57 kB`) | Loaded only on `/` |
| CSS bundle | `87.23 kB` | **`85.16 kB`** (gzip **`17.73 kB`**) | **-2.4%** |

### C. Profile persistence (`8a6297a` + `78477cb`)
- Wired `settings-page.jsx` to `updateProfileName()` (`PATCH /api/auth/me`) so display-name updates persist in PostgreSQL across refreshes and logins.
- Removed the outdated `"stored in this browser only"` `<p>` notice after merging `frontendcleanup` (`78477cb`).

### D. `globals.css` fixes (`fix/production-hardening`, net `-110` lines)
1. **Circular `@theme inline` tokens fixed:** Replaced self-referencing `--radius-sm/md/lg/xl: var(--radius-*)` with concrete values (`6px`, `8px`, `12px`, `16px`) and removed circular `--shadow-sm` / `--shadow-lg` aliases (light/dark shadow tokens stay reactive inside `:root` / `.dark`). Verified compiled CSS contains `.rounded-xl{border-radius:16px}` with zero cycles.
2. **Dark-mode overrides aligned to indigo (`#7c73ff`):** Updated legacy pure-white hover glows, active tab underlines, focus rings, and neutral pills to use `var(--primary)`, `var(--primary-soft)`, `var(--ring)`, and `var(--border-strong)`.
3. **Dead CSS removed:** Deleted unused `.preview-*`, `.dot`, and `.hero-book*` rules left behind after removing `PreviewWindow` and `HeroBook`.
4. **Comment cleanup:** Aligned stale `NoteWise` / `MissT AI` comments to `StudyHelp` / `MissT Tutor`.

---

## 4. Scaffolding hygiene audit

- **Lovable / generator scan:** `0` matches for `lovable`, `gptengineer`, or `componentTagger` across `frontend/`, `backend/`, and `.env.example`.
- **`index.html`:** Clean StudyHelp title, Geist font, no generator meta tags.
- **Note on `shadcn`:** `globals.css` imports `'shadcn/tailwind.css'` at Vite build time, so `shadcn` is a build-time dependency (moving it to `devDependencies` is safe only if deployment builds install devDependencies).
- **Note on brand assets:** `frontend/public/` does not exist yet — adding a dedicated `favicon.svg` + OpenGraph meta tags before public launch is recommended.

---

## 5. Remaining frontend technical debt

1. **`app-state.jsx` monolith (`~41 KB`, `1,055` lines):** Split UI preferences (`theme`, `notesFontSize`, `focusedReading`) from fallback `documentSessions` and remove unused legacy local arrays.
2. **Unlayered CSS (`globals.css` lines `~2090+`):** Rules outside `@layer components` override Tailwind utility classes; migrate incrementally with visual regression checks.
3. **Minified `premium-landing.css`:** Unminify/format for maintainability.
4. **Heavy feature files:** `documents-pages.jsx`, `notes-tab.jsx`, and `misst-ai-panel.jsx` (~33–37 KB each) can be split into focused hooks/subcomponents.
5. **Testing & visual QA:** Only 6 `node --test` API client tests exist today. Add React component / Playwright E2E smoke tests and verify dark-mode visuals plus narrow-width (`390px` / `1024px`) horizontal overflow (`scrollWidth - clientWidth === 0`) in a real browser.
