# Session Management

**Status: NOT IMPLEMENTED**

No login session service, session endpoint, session revocation API, or session
middleware exists.

## Database foundation

The prepared `public.sessions` table provides:

- `id`
- `user_id`
- `expires_at`
- `revoked_at`
- `created_at`
- `updated_at`
- `last_used_at`

See [Database Schema](01-database-schema.md).

## Intended entity model

```mermaid
erDiagram
    USERS ||--o{ SESSIONS : owns
    SESSIONS ||--o{ REFRESH_TOKENS : issues
```

One user may have multiple sessions. The migration does not implement session
creation or cleanup behavior.

## Future lifecycle

Future login would create a session and future logout would revoke it. Refresh
would update usage state and future session validation would check expiration
and revocation. Exact code and HTTP behavior are not defined by the current
repository.

## Security considerations

- Revoke a session on confirmed reuse or explicit logout.
- Cascade deletion behavior must remain intentional.
- Update `last_used_at` according to future transaction policy.
- Never expose internal session IDs to frontend state unless a future design
  specifically requires it.

## Testing

No session implementation tests exist.

## Postman

No session-management API exists, so no Postman steps are available.

## Interview questions

**Why a session table?** It separates account lifetime from individual login
contexts and supports per-device revocation.

**What is the relationship with refresh tokens?** A refresh token belongs to
one session and future rotation remains within that session.

## Troubleshooting

See [Central Troubleshooting Documentation](../troubleshooting.md) for any
documented session or authentication issues.
