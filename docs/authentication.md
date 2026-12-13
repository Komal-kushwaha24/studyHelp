# StudyHelp Custom Authentication Database Foundation

> Status: **NOT IMPLEMENTED**
>
> This document describes the database foundation only. Registration, login,
> logout, JWT creation or verification, password hashing, authentication
> middleware, frontend authentication, refresh endpoints, and Supabase Auth
> are all explicitly not implemented.

## Why authentication needs separate entities

Authentication data has different lifetimes and relationships:

- A **user** owns an account and has credentials.
- A **session** represents one authenticated login on one device or browser.
- A **refresh token** is a rotating credential that belongs to a session.

Separating these entities lets the system support multiple simultaneous
sessions, revoke all credentials for one session, detect refresh-token reuse,
and preserve a replacement history. It also avoids storing refresh-token arrays
or mutable token chains directly on a user or session.

## Row Level Security and database access

RLS is enabled on `users`, `sessions`, and `refresh_tokens`. No public or
authenticated-user policies are created for these tables because custom
authentication credentials and token lifecycle operations belong to the trusted
backend, not direct browser/PostgREST access.

This repository does not currently establish a runtime database connection:
the Supabase JavaScript package is installed and placeholders exist for
`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`, but application code does not
call Supabase yet. A future trusted backend connection can use the Supabase
service role or a dedicated server-side PostgreSQL role. Supabase service-role
credentials and direct privileged PostgreSQL credentials must never be exposed
to the React frontend or Vite environment variables.

RLS is not a restriction on privileged roles. Supabase service-role access and
PostgreSQL table-owning/database superuser roles can bypass RLS by default.
Enabling RLS therefore protects against accidental direct access through
PostgREST roles, while backend authorization remains responsible for validating
the custom session and controlling writes. With no policies, the default deny
behavior for normal browser-facing roles applies to these tables, but RLS is not
a substitute for keeping backend credentials secret.

## Supabase setup: later, not now

No Supabase project or database connection exists in this repository. The
current migration is designed for a fresh Supabase PostgreSQL database and has
not been applied locally or remotely.

Later, after a Supabase project is created:

1. Create a Supabase project in the Supabase dashboard.
2. Open the project and copy only the project values needed by the backend.
3. Review this migration in
   `supabase/migrations/20261213185332_create_custom_auth_tables.sql`.
4. Optionally install and initialize the Supabase CLI:

   ```sh
   npm install --save-dev supabase
   npx supabase login
   npx supabase init
   npx supabase link --project-ref <PROJECT_REF>
   npx supabase db push
   ```

   `<PROJECT_REF>` is a project identifier supplied interactively by the
   Supabase account/project setup process, not a database credential. Do not
   put real credentials in source control or migration files.

   As an alternative, paste the reviewed SQL into the Supabase SQL Editor and
   run it once against the test database first.
5. Only after database review, copy the repository placeholder environment
   file and add real values to `backend/.env`.

Backend-only environment placeholders:

```dotenv
SUPABASE_URL=https://<PROJECT_REF>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<PLACEHOLDER_SERVICE_ROLE_KEY>
```

These values belong only in backend server environment configuration. Never
add `SUPABASE_SERVICE_ROLE_KEY` to `frontend/.env`, `VITE_*` variables, React
code, browser requests, or source control.

Database configuration and authentication implementation remain separate:
environment variables and database connection setup belong in backend
configuration later, while this migration only defines schema objects.

## Users

The `public.users` table contains:

| Column | Type | Constraint |
| --- | --- | --- |
| `id` | `uuid` | Primary key, generated with `gen_random_uuid()` |
| `name` | `text` | `NOT NULL`, cannot be blank |
| `email` | `text` | `NOT NULL`, trimmed, lower-case, and case-insensitively unique |
| `password_hash` | `text` | `NOT NULL`, cannot be blank |
| `created_at` | `timestamptz` | `NOT NULL`, defaults to current time |
| `updated_at` | `timestamptz` | `NOT NULL`, defaults to current time and updates on row changes |

The migration uses `pgcrypto` to provide UUID generation. `password_hash` is
reserved for a future cryptographic password-hash string; no plaintext password
is stored by this schema.

The email checks enforce trim/lower-case normalization. The unique expression
index on `lower(email)` prevents case variants even if application code does not
preserve the normalized representation.

## Sessions

The `public.sessions` table contains:

| Column | Type | Constraint |
| --- | --- | --- |
| `id` | `uuid` | Primary key, generated with `gen_random_uuid()` |
| `user_id` | `uuid` | `NOT NULL`, references `users(id)` |
| `expires_at` | `timestamptz` | `NOT NULL` |
| `revoked_at` | `timestamptz` | Nullable |
| `created_at` | `timestamptz` | `NOT NULL`, defaults to current time |
| `updated_at` | `timestamptz` | `NOT NULL`, defaults to current time and updates on row changes |
| `last_used_at` | `timestamptz` | Nullable |

A session has an independent lifetime and may remain active across an access
token's lifetime. One user can have many sessions, one per device or login.

Deleting a user cascades to the user's sessions. Deleting a session cascades to
its refresh tokens.

## Refresh tokens

The `public.refresh_tokens` table contains:

| Column | Type | Constraint |
| --- | --- | --- |
| `id` | `uuid` | Primary key, generated with `gen_random_uuid()` |
| `session_id` | `uuid` | `NOT NULL`, references `sessions(id)` |
| `token_hash` | `text` | `NOT NULL`, unique cryptographic hash |
| `expires_at` | `timestamptz` | `NOT NULL` |
| `used_at` | `timestamptz` | Nullable |
| `revoked_at` | `timestamptz` | Nullable |
| `replaced_by_token_id` | `uuid` | Nullable, self-reference to `refresh_tokens(id)` |
| `created_at` | `timestamptz` | `NOT NULL`, defaults to current time |

Only a cryptographic hash of a refresh token is stored. Future application code
must hash the presented token before looking it up and must keep the raw token
only in the client or a controlled delivery response.

## Relationships

```text
users 1 ───── * sessions 1 ───── * refresh_tokens
                                      │
                                      └── 0/1 ──► refresh_tokens
                                                (replaced_by)
```

- `sessions.user_id -> users.id`, `ON DELETE CASCADE`
- `refresh_tokens.session_id -> sessions.id`, `ON DELETE CASCADE`
- `refresh_tokens.replaced_by_token_id -> refresh_tokens.id`,
  `ON DELETE SET NULL`

The self-reference records the successor created during refresh-token rotation.
`used_at` records that a token was consumed, and `revoked_at` records explicit
revocation. A previously used or revoked token presented again can therefore be
identified as reuse. Future refresh logic should revoke the token family/session
when reuse is detected.

### Refresh-token replacement integrity

Refresh-token replacement has three database-level constraints:

- `refresh_tokens_not_replaced_by_self` prevents a row from naming itself as
  its successor.
- `refresh_tokens_replacement_requires_usage` requires `used_at` to be set
  whenever `replaced_by_token_id` is set.
- `refresh_tokens_replacement_same_session_fk` uses a composite foreign key,
  `(session_id, replaced_by_token_id) -> (session_id, id)`, to require the
  replacement token to belong to the same session.

The composite key also requires a unique `(session_id, id)` reference. The
`UNIQUE (session_id, id)` constraint and foreign key provide consistent session
and token identity under PostgreSQL. The existing single-column self-reference
tracks the successor explicitly and uses `ON DELETE SET NULL`.

The composite foreign key is preferable to an application-only check because
PostgreSQL rejects cross-session replacements even when writes bypass application
code. It uses `ON DELETE NO ACTION`; the separate successor foreign key uses
`ON DELETE SET NULL`. `ON UPDATE CASCADE` handles identifier updates,
although application code should continue to treat UUIDs as immutable.

These constraints cover direct self-replacement, missing consumption state,
cross-session replacement, and successor existence. Application rotation
transactions should still prevent reuse cycles and revoke the session if stale
or already-used token chains are presented.

Additional replacement-chain validation is performed by
`refresh_tokens_validate_replacement`, a `BEFORE INSERT OR UPDATE` trigger that
follows the successor chain and rejects loops or cross-session links. The
trigger runs under `SECURITY INVOKER` with `search_path` limited to `pg_catalog`
and `pg_temp`; direct public execution is revoked, while PostgreSQL trigger
execution remains enabled.

The `set_auth_updated_at` trigger function is likewise `SECURITY INVOKER` with
the restricted search path. It uses no unqualified application objects, and
direct public execution is revoked. Existing update triggers continue to invoke
it normally.

## Constraints and indexes

Important constraints:

- UUID primary keys prevent token and identity collisions and avoid exposing
  sequential identifiers.
- `NOT NULL` protects required names, emails, password hashes, foreign keys,
  and expiration timestamps.
- `users_name_not_blank` and `users_password_hash_not_blank` reject empty values.
- `users_email_normalized` requires trimmed, lower-case email values.
- Foreign keys preserve referential integrity.
- Session timestamp checks reject usage/revoke timestamps earlier than creation.
- Refresh timestamp checks reject consumption/revoke timestamps earlier than
  creation.
- `refresh_tokens_not_replaced_by_self` prevents a row from replacing itself.
- `refresh_tokens_replacement_requires_usage` requires used state before
  assigning a replacement.
- `refresh_tokens_replacement_same_session_fk` rejects cross-session
  replacement through a composite foreign key.

Important indexes:

| Index | Purpose |
| --- | --- |
| `users_email_unique_idx` | Enforces one account per lower-cased email |
| `sessions_user_id_idx` | Finds every session owned by a user |
| `sessions_expires_at_idx` | Supports expiration sweeps |
| `sessions_active_user_idx` | Supports active-session queries for a user |
| `refresh_tokens_token_hash_unique_idx` | Finds a presented refresh-token hash quickly and prevents duplicate hashes |
| `refresh_tokens_session_id_idx` | Finds/revokes all refresh tokens for a session |
| `refresh_tokens_expires_at_idx` | Supports expiration sweeps |
| `refresh_tokens_replaced_by_idx` | Supports traversing replacement chains |

The indexes are focused on the known lookup directions. A foreign-key index is
not created on `sessions.id` because its primary key already supplies lookup
support.

## Why refresh tokens are in a separate table

Refresh tokens need independent lifecycle fields and can be rotated repeatedly.
The separate table supports one row per token with:

- a unique hash for lookup;
- its own expiration;
- consumption and revocation timestamps;
- a link to the session;
- a successor link for rotation.

Storing these fields in `sessions` would require arrays or JSON and would not
make chain/reuse state as explicit or queryable. Keeping tokens in a separate
table also makes cascade revocation and indexed cleanup possible.

## Support for future authentication behavior

The database is structured to support, but does not implement:

1. **Future registration:** insert a normalized email and a future password
   hash into `users`; the database rejects duplicate case-insensitive emails.
2. **Future login:** verify credentials from `users`, then insert a
   `sessions` row and a hashed refresh-token row.
3. **Future refresh:** look up `refresh_tokens.token_hash`, validate
   expiration/revocation/usage state, create a successor row, and set
   `used_at` plus `replaced_by_token_id` on the old row.
4. **Future logout:** set session `revoked_at` and the associated refresh
   tokens' `revoked_at`; no API or middleware is implemented here.

The composite foreign key and replacement trigger reject cross-session links at
the database level. Future application transactions should still rotate tokens
atomically and detect reuse.

## Migration and review

No migration is applied automatically by this repository. Create a separate
test project or database only after Supabase is created; do not apply it before
reviewing the migration or attempting to connect the repository.

For a Supabase project, review the generated SQL in:

```text
supabase/migrations/20261213185332_create_custom_auth_tables.sql
```

With Supabase CLI available and linked to the intended project:

```sh
supabase db push
```

Alternatively, paste the migration into the Supabase SQL Editor and run it
against a test database first. Do not add, modify, or run this migration on a
remote production database without review.

Because this project currently has no migration tool configured, rollback must
currently be performed manually. A future migration framework may add a
corresponding reversible/down migration.

The migration starts with a preflight check for conflicting `users`, `sessions`,
or `refresh_tokens` table names. It fails rather than using
`CREATE TABLE IF NOT EXISTS` or silently accepting an incompatible existing
schema. On a fresh database, the check passes. Reuse of the migration in a later
database is one-shot: rerunning it will stop at the preflight conflict rather
than partially or silently altering existing objects. The migration does not
alter or drop any unrelated table or pgvector object.

Manual rollback, in dependency-safe reverse order:

```sql
DROP TABLE IF EXISTS public.refresh_tokens;
DROP TABLE IF EXISTS public.sessions;
DROP TABLE IF EXISTS public.users;
DROP FUNCTION IF EXISTS public.set_auth_updated_at();
DROP FUNCTION IF EXISTS public.validate_refresh_token_replacement();
```

Dropping the tables will not modify unrelated StudyHelp tables or pgvector
configuration.

## Placement interview questions

### Why use separate users, sessions, and refresh-tokens tables?

A user is a long-lived account, a session is a login context with device-like
lifetimes, and a refresh token is one rotating credential. Separate entities
give each data item appropriate foreign keys, timestamps, indexes, cascade
behavior, and revocation state. It is more reliable than arrays or JSON fields
and supports efficient queries and reuse detection.

### How do you enforce case-insensitive email uniqueness?

The migration stores lower-case, trimmed email values and additionally creates
`UNIQUE` expression index `users_email_unique_idx` on `lower(email)`. Both layers
matter: the check normalizes values, while the expression index protects data
even if another application writer bypasses the application's normalization.

### Why not store plaintext passwords or raw refresh tokens?

Passwords and refresh tokens are bearer-like secrets. Passwords require a
future one-way password hash, and refresh tokens require only a cryptographic
hash for lookup. Storing raw values creates credential leakage after a database
breach. The schema stores `password_hash` and `token_hash`, never raw secret
values.

### How does refresh-token rotation and reuse detection work?

Each refresh token row belongs to a session and has `used_at`, `revoked_at`,
and `replaced_by_token_id`. Future rotation marks the old row used and points
it to a newly inserted row. If an already-used row is presented again, future
application logic detects reuse and revokes the session/token family.

### Why is a refresh token separate from a session?

A session can issue multiple refresh tokens over time. Each issue needs to
have its own hash, expiration, usage status, and successor. One session usually
spans a sequence of rotations, so keeping a separate token history provides
auditability and reuse detection.

### What should happen when a user or session is deleted?

Deleting a user cascades to sessions and, by the session foreign key, to all
refresh tokens. This prevents orphaned authentication rows. Deleting a session
cascades only its own refresh tokens. Deleting a refresh-token successor uses
`ON DELETE SET NULL` for `replaced_by_token_id` so history does not break.

### Why use `timestamptz` instead of `timestamp`?

`timestamptz` stores an absolute instant and is safer for cross-device and
cross-time-zone authentication. Application code should compare it with UTC
values and not assume a local database timezone.

### Can database constraints detect every refresh-token reuse?

No. The database records consumption and replacement, but detecting reuse
requires application logic and an atomic transaction. The future implementation
should lock or use a database-safe update/insert pattern so a token cannot be
rotated concurrently twice.
