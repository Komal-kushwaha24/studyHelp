# Phase 5 — PostgreSQL + `pgvector` Schema & Migration

**Status:** Done, applied to live Supabase PostgreSQL, and verified via rolled-back constraint tests (`2026-12-29`)

---

## 1. What this phase does (in plain English)

Now that we can extract PDFs (Phase 1), clean text (Phase 2), chunk text (Phase 3), and turn chunks into `1536`-number vectors (Phase 4), we need a safe place in our database to store those chunks and vectors.

Phase 5 adds one safe, additive SQL migration:
[20261229125500_create_pgvector_document_chunks.sql](../../../supabase/migrations/20261229125500_create_pgvector_document_chunks.sql)

It does three things:
1. Makes sure `pgvector` (`vector 0.8.2`) is enabled.
2. Adds safe nullable/default tracking columns to the existing `public.documents` table (so live data stays untouched).
3. Creates `public.document_chunks` with strict ownership rules, reprocessing safety, and a `vector(1536)` column.

*(No existing migrations were edited, and all `5` existing live `documents` rows stayed intact.)*

---

## 2. Why PostgreSQL + `pgvector` (and not a separate vector database)

| Option | Pros | Cons | Why chosen / skipped |
| --- | --- | --- | --- |
| **Supabase PostgreSQL + `pgvector` (chosen)** | Same database we already run. Chunks, vectors, user ownership, transactions, and cascade deletes all live in one place with zero sync bugs and \$0 extra hosting. | Shares CPU/RAM with regular app queries. | Cleanest, safest choice for StudyHelp's scale and existing `pg` setup. |
| **Dedicated vector DB (e.g., Pinecone / Qdrant)** | Purpose-built for massive multi-million vector scale. | Second vendor, second API key, extra network hop, and dual-write sync risk (deleting a PDF in Postgres must also stay synced there). | Overkill until we hit huge cross-document scale. |
| **Local in-memory index (e.g., FAISS)** | Fast locally with zero DB cost. | Ephemeral hosting loses in-memory indexes on restart, and handling concurrent multi-user deletes/updates safely is hard. | Poor fit for a multi-user web app. |

---

## 3. Why **exact cosine search first** (no HNSW index yet)

We intentionally did **NOT** create an HNSW index inside Phase 5:
- A single student PDF usually holds tens to a few hundred chunks.
- **Exact cosine search** (`ORDER BY embedding <=> $3::vector LIMIT $4`) with a normal B-tree pre-filter on `(user_id, document_id, ingestion_id)` gives **100% exact recall**, zero index build/RAM overhead, and faster chunk inserts during ingestion/reprocessing.
- It avoids filtered-HNSW quirks where narrow `WHERE user_id = ... AND document_id = ...` filters can hurt recall or force extra graph scans.
- Because the column is **`vector(1536)`** (below `pgvector`'s `2,000`-dimension standard `vector` HNSW cap), we can add HNSW later in one non-breaking migration if Phase 9 benchmarks show exact search slowing down.

---

## 4. Every new column & constraint (and why it exists)

### Added to existing `public.documents`
Existing `status CHECK (status IN ('uploaded','processing','ready','failed'))` stayed **unchanged**.

| Column / Constraint | Purpose | What goes wrong without it |
| --- | --- | --- |
| `active_ingestion_id` (`uuid`, nullable) | Points to the currently live chunk generation serving user questions. | Reprocessing could mix half-written new chunks with old chunks or delete valid data too early. |
| `processing_attempt_id` (`uuid`, nullable) | Unique ownership ("fencing") token held by the currently running job (`NULL` when idle). | Two clicks or a delayed zombie worker could overwrite the same document at once. |
| `processing_started_at` (`timestamptz`) | When the current job started (useful for status UI & debugging). | Hard to see how long a job has been running. |
| `processing_heartbeat_at` (`timestamptz`) | Updated every ~30s while a job is actively working. | Killing jobs strictly by `started_at` would falsely abort a slow legitimate 180-page PDF. |
| `processing_attempts` (`int DEFAULT 0`, `>= 0`) | Tracks retry count so failing jobs don't loop forever. | Broken PDFs could retry infinitely and burn Gemini quota. |
| `last_processing_error` (`text`) | Stores the latest failed **reprocess** reason without breaking a valid `ready` PDF. | Overwriting `error_message` on a `ready` document blurs initial failures with reprocess failures. |
| `page_count`, `chunk_count`, `embedding_model`, `embedding_dimensions`, `processed_at` | Records which model/size built the active chunks and summary counts for the UI. | Hard to tell which old PDFs need reprocessing if we ever change chunk size or embedding model. |
| `UNIQUE (user_id, id)` | Target needed so child tables can reference `(user_id, document_id)` together. | PostgreSQL refuses composite foreign keys unless the parent pair is `UNIQUE`. |
| Partial index `documents_active_processing_heartbeat_idx` | Indexes **only** rows where `processing_attempt_id IS NOT NULL`. | Keeps stale-job recovery scans tiny and fast without wasting index space on idle PDFs. |

### New table `public.document_chunks`

| Column / Constraint | Purpose | What goes wrong without it |
| --- | --- | --- |
| `user_id`, `document_id` + **composite FK `(user_id, document_id) → documents(user_id, id) ON DELETE CASCADE`** | Replaces separate `user_id` and `document_id` FKs. Deletes chunks automatically when a PDF is deleted. | With separate FKs, a buggy query could insert User B's chunk under User A's document — especially since our `postgres` role has `rolbypassrls: true`! |
| `ingestion_id` + **`UNIQUE (document_id, ingestion_id, chunk_index)`** | Keeps chunk generations separate inside the same table. | Without `ingestion_id`, staging new chunks during reprocessing would collide with live `chunk_index = 0, 1, 2...`. |
| `page_start >= 1 AND page_end >= page_start` | Protects valid 1-based page spans for citations. | Bad page ranges like `(3, 2)` or `(0, 1)` would show broken `p.` badges. |
| `token_count > 0`, `char_count > 0`, non-blank `content` | Blocks empty junk chunks at the database layer. | Empty rows waste vector search slots and pollute prompts. |
| `embedding vector(1536) NOT NULL` | Stores exact `gemini-embedding-001` (`1536`-dim) vectors and rejects wrong lengths (`768`, `3072`) automatically. | Mixing mismatched dimensions breaks cosine math. |
| B-tree index `(user_id, document_id, ingestion_id)` | Fast pre-filter for exact search and fast cleanup deletes for failed/old generations. | Full table scans on every query and every cleanup delete. |
| `ENABLE ROW LEVEL SECURITY` (`0` policies) | Default-deny against direct browser/PostgREST access (matches repo convention). | Accidental exposure if someone queries Supabase Data API directly. |

---

## 5. Files changed

- **Added:** [20261229125500_create_pgvector_document_chunks.sql](../../../supabase/migrations/20261229125500_create_pgvector_document_chunks.sql) — additive migration + commented rollback SQL reference.

*(No application JS code changed in Phase 5.)*

---

## 6. Actual live database verification (`2026-12-29`)

Applied atomically (`BEGIN ... COMMIT` → `MIGRATION_COMMITTED`) to live Supabase PostgreSQL, then verified all constraints inside a **`BEGIN ... ROLLBACK`** transaction (zero test rows left behind!):

- **Extension:** `vector` `0.8.2` installed ✅
- **RLS:** `document_chunks` has `relrowsecurity: true`, `policies: 0` ✅
- **Indexes:** `document_chunks_owner_doc_ingestion_idx` (B-tree), `document_chunks_pkey`, `document_chunks_unique_doc_ingestion_idx`, `documents_active_processing_heartbeat_idx` (partial) — **no HNSW index** ✅
- **7/7 rolled-back constraint & query checks passed:**
  1. `crossUserCompositeFkBlocked: true` (`23503` — User B chunk on User A doc rejected)
  2. `stagedAndLiveCoexist: true` (two `chunk_index = 0` rows under different `ingestion_id` values accepted)
  3. `duplicateChunkBlocked: true` (`23505` — duplicate `(document_id, ingestion_id, chunk_index)` rejected)
  4. `invalidPageRangeBlocked: true` (`23514` — `page_end < page_start` rejected)
  5. `wrongVectorDimBlocked: true` (`22000` — `vector(768)` rejected against `vector(1536)`)
  6. `exactCosineExcludesStagedAndOrders: true` (query returned only `active_ingestion_id` rows ordered closest first)
  7. `cascadeDeleteClearedChunks: true` (deleting parent document cleared both live & staged chunks)
- **Live row counts after rollback:** `users: 7`, `documents: 5`, `document_chunks: 0` (completely untouched!) ✅

*(JS unit tests were not re-run because no JS source files changed in Phase 5; last executed baseline remains `169 / 169` from Phase 4.)*

---

## 7. Trade-offs & honest limitations

- **Live schema only:** No backend repository or API endpoint reads/writes `document_chunks` yet — that is **Phase 6**.
- **Linear scan inside each document filter:** Exact scan is great for per-PDF search today; if we later search across tens of thousands of chunks at once, Phase 9 benchmarking will guide adding HNSW.
- **No automatic migration runner CLI in repo:** Migration was executed cleanly via a scratch `pg` script (`BEGIN ... COMMIT`); future deployments should run migrations in timestamp order.
- **`postgres` role still has `rolbypassrls: true`:** RLS protects PostgREST browser roles only, so backend queries in Phase 6 **must** always filter `WHERE user_id = $1`.

---

## 8. Common mistakes to avoid

1. Adding separate `user_id` and `document_id` FKs instead of one composite FK `(user_id, document_id)`.
2. Forgetting `ingestion_id` inside `UNIQUE (document_id, ingestion_id, chunk_index)` (breaks safe reprocessing).
3. Creating an HNSW index before benchmarking real query latency.
4. Leaving test rows in live production PostgreSQL instead of rolling back verification checks.
5. Editing an already-applied migration instead of adding a new timestamped migration.

---

## 9. Quick interview recap (60–90 seconds)

> *"In Phase 5, I created and applied an additive `pgvector` migration on Supabase PostgreSQL without touching existing migrations or live rows. Because StudyHelp connects with a `BYPASSRLS` role, I added `UNIQUE (user_id, id)` on `documents` and used a single composite foreign key `(user_id, document_id) ON DELETE CASCADE` on `document_chunks` so PostgreSQL itself blocks cross-user chunk links and auto-cleans deleted PDFs. To support safe reprocessing with zero downtime, `documents` stores `active_ingestion_id`, a `processing_attempt_id` fencing token, and `processing_heartbeat_at` with a tiny partial index, while `document_chunks` enforces `UNIQUE (document_id, ingestion_id, chunk_index)` so staged and live chunks coexist safely. I kept exact cosine search first with a B-tree pre-filter index and `vector(1536)` ready for HNSW later if benchmarks justify it. All 7 live checks—composite FK, coexistence, duplicates, page range, vector dimension, exact cosine ordering, and cascade delete—passed inside a rolled-back transaction."*
