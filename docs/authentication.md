# StudyHelp Custom Authentication Database Foundation

> Documentation migration notice:
> The maintained feature documentation is now split under
> [`docs/authentication/`](authentication/README.md). This original file is
> retained for compatibility and historical content. Use the feature directory
> as the primary index and do not infer that every section describes completed
> application behavior.

> Status: **MIXED IMPLEMENTATION**
>
> The database migration is prepared but execution is not verified. The bcrypt
> password utility, Zod validation modules, user registration API, user login
> > API (`POST /api/auth/login`), refresh-token rotation API
> (`POST /api/auth/refresh`), logout API (`POST /api/auth/logout`), Bearer JWT
> `authenticate` middleware, `GET /api/auth/me`, and forgot/reset password
> endpoints (`/api/auth/forgot-password`, `/api/auth/reset-password`) are
> implemented. The PostgreSQL pool and transaction helper are implemented
> locally, while live Supabase connectivity and the new `password_reset_tokens`
> migration execution are not verified. Session listing, protected study
> feature routes, and Supabase Auth remain NOT IMPLEMENTED.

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

The backend now has a reusable PostgreSQL connection pool in
`backend/src/config/database.js`. It uses the `pg` package and reads
`DATABASE_URL`; application code does not currently query this connection
outside the database health-check utility. Supabase `SUPABASE_URL` and
`SUPABASE_SERVICE_ROLE_KEY` are separate REST-service settings and are not
required by the direct PostgreSQL pool.

Database credentials and direct PostgreSQL privileges must never be exposed to
the React frontend or Vite environment variables.

RLS is not a restriction on privileged roles. Supabase service-role access and
PostgreSQL table-owning/database superuser roles can bypass RLS by default.
Enabling RLS therefore protects against accidental direct access through
PostgREST roles, while backend authorization remains responsible for validating
the custom session and controlling writes. With no policies, the default deny
behavior for normal browser-facing roles applies to these tables, but RLS is not
a substitute for keeping backend credentials secret.

## Supabase setup

A Supabase project may now provide a PostgreSQL connection string. The
current migration is designed for a fresh Supabase PostgreSQL database and has
not been applied locally or remotely.

To connect the backend later:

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

## PostgreSQL connection setup

Database connection setup belongs in the existing project setup documentation
rather than in a standalone authentication concept document. See
[Project setup](setup.md#postgresql-database-connection) for `pg`, `DATABASE_URL`,
TLS, direct versus pooled connections, and health-check details, and see
[Troubleshooting](troubleshooting.md) for documented issues and resolutions.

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

## Password hashing

> Status: **UTILITY IMPLEMENTED; LOGIN NOT IMPLEMENTED**

The backend password utility is at
`backend/src/utils/password.js`. It exports `hashPassword(password)` and
`verifyPassword(password, passwordHash)`.

### bcrypt

bcrypt is a password-hashing algorithm designed to be deliberately expensive.
Hashing is not encryption: encryption can be reversed with a key, while a
password hash is designed for one-way verification.

bcrypt automatically generates a cryptographically random salt for every new
hash. The salt is stored as part of the resulting bcrypt string. Passwords that
are identical therefore produce different hashes. During verification, bcrypt
reads the salt and cost embedded in the stored hash and recalculates it using
the supplied password.

The utility uses asynchronous bcrypt methods:

- `bcrypt.hash(password, cost)` creates the salted hash.
- `bcrypt.compare(password, passwordHash)` verifies a password against a hash.

It never logs passwords or hashes and never stores plaintext passwords.

### Cost factor

The bcrypt cost factor controls the work required for hashing and verification.
The utility reads `BCRYPT_COST` from the backend environment.

```dotenv
BCRYPT_COST=12
```

The default is `12` when the variable is missing or empty. The accepted range
is an integer from `4` through `31`; invalid configuration produces a generic
configuration error rather than logging the password or configuration secret.
Higher costs are more resistant to guessing attacks, but increase CPU time and
latency. Cost `12` is a conservative development default, but production
environments should benchmark it against real server capacity.

### Password length

bcrypt limits input to 72 UTF-8 bytes, not 72 characters. The utility uses
`Buffer.byteLength(password, "utf8")` and rejects values over 72 bytes without
truncating them.

For example, one emoji or many non-ASCII characters can consume more bytes than
there are JavaScript characters. Silently truncating such input would allow
different passwords with the same first 72 bytes to appear identical.
Application password policy will be implemented later; this utility deliberately
keeps the physical bcrypt limit visible and rejects oversized input.

The utility does not implement custom pre-hashing or ordinary SHA-256 password
storage. It relies only on bcrypt's built-in salt and hashing behavior.

### Utility behavior

`hashPassword`:

1. Requires a string password.
2. Rejects an empty password.
3. Measures its UTF-8 byte length.
4. Rejects input longer than 72 bytes.
5. Reads and validates `BCRYPT_COST`, defaulting to `12`.
6. Generates a random bcrypt salt and returns the hash asynchronously.

`verifyPassword`:

1. Requires string password and password-hash arguments.
2. Applies the same password-length validation.
3. Returns `false` for an empty or malformed stored hash.
4. Uses `bcrypt.compare()` asynchronously.
5. Returns `true` or `false` without exposing the stored hash.

Invalid bcrypt comparisons are converted to `false`. Other argument errors use
safe `TypeError` or `RangeError` messages and do not include passwords or stored
hashes.

### Password utility tests

The backend uses Node.js built-in `node:test`. The test command is:

```sh
cd backend
npm test
```

The tests cover:

- bcrypt hash generation;
- correct and incorrect password verification;
- different salts for identical passwords;
- empty and invalid input types;
- passwords over 72 UTF-8 bytes;
- Unicode byte-length behavior;
- malformed stored hashes;
- configurable cost;
- default cost `12`.

The tests were executed locally and all 12 tests passed. No PostgreSQL,
Supabase, or authentication API was involved.

### Manual verification

The utility can be checked from the backend directory with Node's ES module
loader:

```sh
cd backend
node --input-type=module -e "import { hashPassword, verifyPassword } from './src/utils/password.js'; const h = await hashPassword('test-password'); console.log(await verifyPassword('test-password', h));"
```

This command prints `true`. It uses only test text and does not create a user,
database row, session, API, or token.

### Password hashing placement interview questions

#### What is the difference between hashing and encryption?

Encryption is reversible with the appropriate key. Password hashing is intended
to be one-way. An application verifies a password by hashing the supplied value
with the stored salt/configuration and comparing the result.

#### What does bcrypt add that ordinary SHA-256 does not?

bcrypt includes adaptive cost and built-in salt support, and is deliberately
slow. A high cost makes brute-force guessing more expensive. Ordinary SHA-256
is fast and would need additional, carefully reviewed password-specific design;
StudyHelp does not use it for passwords.

#### Why generate a different salt for each password hash?

The salt makes identical passwords produce different hash strings. It also
prevents a password dictionary or precomputed table from covering every account
at once. The salt is not secret and is normally embedded in bcrypt's hash.

#### Why make the bcrypt cost configurable?

Server CPU and latency requirements vary. Configuration allows the cost to be
selected and tuned without changing utility code. The default of `12` is a
reasonable starting point, but it should be benchmarked before production use.

#### How does 72-byte bcrypt truncation differ from character limits?

bcrypt consumes a maximum of 72 input bytes. A 72-character password in
JavaScript may contain Unicode characters that require more than 72 UTF-8 bytes.
This utility rejects over-limit passwords instead of silently truncating,
because truncation could make distinct passwords equivalent.

#### Why use asynchronous bcrypt methods?

Password hashing and verification are CPU-intensive. The asynchronous methods
allow Node.js application code to use normal promise-based control flow. Future
registration and login handlers would use these methods after API validation,
but this utility does not implement either handler.

## Registration input validation

> Status: **VALIDATION AND REGISTRATION API IMPLEMENTED**

Registration request validation is implemented with Zod in
`backend/src/validation/registration.schema.js`. It does not query PostgreSQL,
create a user, hash or store a password, or create a registration endpoint.
Server-side validation is required because browser validation is advisory:
HTTP clients can send arbitrary fields and bypass frontend code.

### Registration fields

- `name`: string, trimmed, required, and limited to 100 characters.
- `email`: string, trimmed, lower-case, required, valid email format, and limited
  to 254 characters.
- `password`: string, required, between 8 and 72 characters, and no more than
  72 UTF-8 bytes. It is not trimmed or transformed.

The password policy is consistent with the bcrypt utility: it rejects passwords
over bcrypt's 72-byte input limit rather than silently truncating them. Character
limits cannot replace a UTF-8 byte check because Unicode text may require more
than one byte per character.

The schema uses `.strict()`, which rejects unexpected fields. This prevents a
client from supplying its own `id`, `passwordHash`, `role`, `isAdmin`,
`createdAt`, or other privileged/database-managed values. Such fields must be
generated or authorized only by trusted server logic in future features.

Name and email normalization is intentional. Trimming names removes accidental
outer whitespace. Lower-casing emails makes future account lookup and uniqueness
consistent with the database's case-insensitive email design.

### Reusable validation middleware

`backend/src/middleware/validate.js` exports `validateRequest(schema, source)`,
a reusable Express middleware factory. It validates `req.body` by default and
can reuse `params` or `query` when given explicitly.

Validation and business logic are separate:

- Zod validates input shape and format.
- Middleware replaces the request property with normalized Zod output.
- Future controllers/services remain responsible for database or authentication
  behavior.
- Unexpected exceptions are passed to centralized Express error handling rather
  than converted into validation responses.

A validation failure returns HTTP 400:

```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [
    {
      "field": "email",
      "message": "Invalid email address"
    }
  ]
}
```

The response describes fields and validation rules. It does not include
submitted passwords, stored hashes, stack traces, or internal implementation
details.

### Registration validation tests

The backend test suite uses Node.js built-in `node:test`.

```sh
cd backend
npm test
```

The suite covers valid registration data, missing and empty names, name
trimming, email validation and normalization, empty and short passwords,
72-byte and Unicode password limits, invalid types, unexpected fields, and
middleware success/failure responses.

The test suite was executed locally after implementation. Password utility and
registration validation tests pass.

### Registration validation manual check

The schema can be exercised without starting an API or database:

```sh
cd backend
node --input-type=module -e "import { registrationSchema } from './src/validation/registration.schema.js'; console.log(registrationSchema.safeParse({name:' John Doe ',email:' JOHN@Example.COM ',password:'StrongPassword123'}).data)"
```

This example prints normalized name and email values using test data only.

### Registration validation placement interview questions

#### Why validate on the server if the frontend already validates?

Frontend validation improves user experience, but clients are untrusted.
Callers can bypass browser code, use alternate HTTP clients, or modify submitted
fields. Server validation establishes a trustworthy boundary and protects future
database and business logic.

#### Why normalize email addresses?

Consistent lowercase and trimmed email values make account lookup deterministic
and align with the database's case-insensitive uniqueness design.

#### Why reject unexpected fields?

Permissive object schemas would allow clients to submit fields such as
`passwordHash`, `role`, `isAdmin`, or `createdAt`. The server must assign identity
and privilege fields rather than trust them from a request.

#### Why keep validation separate from controllers?

Validation middleware is reusable and handles input shape and normalization.
Controllers/services handle business decisions, database work, and authentication
behavior. This separation keeps testing and error handling clearer.

#### How should password byte length be checked?

Use `Buffer.byteLength(password, "utf8")`, not `password.length`, because bcrypt
limits input to 72 bytes. Unicode characters can require multiple bytes, and Zod
rejects over-limit input instead of truncating it.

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
