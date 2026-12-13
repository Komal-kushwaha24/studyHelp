# Database Schema

**Status:** Migration prepared; execution status not verified.

The schema migration exists at
[`supabase/migrations/20261213185332_create_custom_auth_tables.sql`](../../supabase/migrations/20261213185332_create_custom_auth_tables.sql).
No migration has been applied by repository tooling and no live Supabase table
presence is assumed.

## Why separate entities

Users, sessions, and refresh tokens have different lifetimes:

- A user owns the account and credential hash.
- A session represents one authenticated login context.
- A refresh token is a rotating credential associated with one session.

This separation allows future revocation and reuse detection without storing
an array of mutable tokens on a user row.

## Schema

| Table | Key purpose |
| --- | --- |
| `public.users` | Account identity and password hash |
| `public.sessions` | Device/login lifetime and user ownership |
| `public.refresh_tokens` | Hash-only token records and replacement history |

### Users

The migration defines `id`, `name`, `email`, `password_hash`, `created_at`, and
`updated_at`. Email is trimmed and lower-cased and has a unique expression index
on `lower(email)`. Passwords are represented only by `password_hash`; plaintext
password storage is not possible in this schema.

### Sessions

The migration defines `id`, `user_id`, `expires_at`, `revoked_at`,
`created_at`, `updated_at`, and `last_used_at`. Deleting a user cascades to that
user's sessions.

### Refresh tokens

The migration stores only `token_hash`, never a raw refresh token. It tracks
expiration, usage, revocation, and a predecessor/successor relationship.

## Relationships

```mermaid
erDiagram
    USERS ||--o{ SESSIONS : owns
    SESSIONS ||--o{ REFRESH_TOKENS : rotates
    REFRESH_TOKENS ||--o| REFRESH_TOKENS : replaces

    USERS {
        uuid id PK
        text name
        text email UK
        text password_hash
    }
    SESSIONS {
        uuid id PK
        uuid user_id FK
        timestamptz expires_at
    }
    REFRESH_TOKENS {
        uuid id PK
        uuid session_id FK
        text token_hash UK
        uuid replaced_by_token_id FK
    }
```

The session foreign key uses `ON DELETE CASCADE`. The replacement foreign key
uses `ON DELETE SET NULL`.

## Important constraints

- UUID primary keys.
- Required user, session, and token fields use `NOT NULL`.
- Case-insensitive unique email index.
- Updated-at triggers with restricted search paths.
- RLS enabled on all three authentication tables.
- Self-replacement prevention.
- Replacement-required `used_at`.
- Composite same-session replacement foreign key.
- Replacement-cycle validation trigger.

No public or authenticated RLS policy is created. Normal browser/PostgREST roles
receive no application policy; privileged roles remain separate and require
backend credential protection. See [Security Best Practices](11-security-best-practices.md).

## Migration verification

Static structure was reviewed, but PostgreSQL execution was not performed.
Migration execution must be verified on the chosen database before table
existence or Supabase compatibility is claimed.

## Testing

No migration test database was used. The repository contains no migration
execution result to report. SQL structure and conflict-preflight behavior were
reviewed statically.

## Interview questions

**Why use users, sessions, and refresh-token tables?**  
They have different lifetimes and operations. Separate tables make foreign-key,
expiration, revocation, and chain tracking explicit.

**How is case-insensitive email uniqueness enforced?**  
Values are normalized and a unique expression index uses `lower(email)`.

**Does RLS replace backend authorization?**  
No. RLS may reduce direct PostgREST access, but privileged roles can bypass RLS.

## Troubleshooting

See [Central Troubleshooting Documentation](../troubleshooting.md) for any
documented database or authentication issues.
