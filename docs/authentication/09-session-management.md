# Session Management

**Status:** PARTIALLY IMPLEMENTED (Session creation on login, usage updates & reuse revocation on refresh, and logout revocation via `POST /api/auth/logout` are implemented; session listing and multi-device session-management endpoints are NOT IMPLEMENTED).

## Database foundation

The `public.sessions` table in
[`supabase/migrations/20261213185332_create_custom_auth_tables.sql`](../../supabase/migrations/20261213185332_create_custom_auth_tables.sql)
provides:

- `id`
- `user_id`
- `expires_at`
- `revoked_at`
- `created_at`
- `updated_at`
- `last_used_at`

See [Database Schema](01-database-schema.md).

## Entity model

```mermaid
erDiagram
    USERS ||--o{ SESSIONS : owns
    SESSIONS ||--o{ REFRESH_TOKENS : issues
```

One user may have multiple independent sessions (for example, across devices or
browsers). Logout targets only the session associated with the presented
`refreshToken` cookie.

## Implemented lifecycle (`POST /api/auth/logout`)

1. `POST /api/auth/login` creates a `sessions` row (`7` days) and its initial
   hashed `refresh_tokens` row in one PostgreSQL transaction. See
   [User Login](06-user-login.md).
2. `POST /api/auth/refresh` updates `sessions.last_used_at` on valid rotation
   and revokes the session plus all its refresh tokens on token reuse. See
   [Refresh Token](08-refresh-token.md).
3. `POST /api/auth/logout`:
   - Reads the `refreshToken` `HttpOnly` cookie using
     `getRefreshTokenFromRequest`.
   - When present, hashes the token with SHA-256 and runs a PostgreSQL
     transaction (`withTransaction`) locking the matching `refresh_tokens` and
     `sessions` rows (`FOR UPDATE OF rt, s`).
   - Calls `revokeSessionAndTokens` to set `revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP)`
     on that `sessions` row and all unrevoked `refresh_tokens` rows for that
     `session_id` (leaving other sessions for the same user untouched).
   - Clears the `refreshToken` cookie with `getClearRefreshCookieOptions()`
     (matching `path: "/api/auth"`, `httpOnly: true`, `sameSite: "lax"`, and
     `secure` without `maxAge`).
   - Returns an idempotent HTTP `200` (`{ "success": true, "message": "Logout successful." }`)
     even if the cookie is missing, invalid, expired, or already revoked.

## Implementation files

- [`backend/src/routes/auth.routes.js`](../../backend/src/routes/auth.routes.js)
  mounts `POST /logout` under `/api/auth`.
- [`backend/src/controllers/auth.controller.js`](../../backend/src/controllers/auth.controller.js)
  implements `createLogoutController` / `logout` and `revokeSessionAndTokens`.
- [`backend/src/utils/tokens.js`](../../backend/src/utils/tokens.js)
  provides `getRefreshTokenFromRequest`, `hashRefreshToken`, and
  `getClearRefreshCookieOptions`.
- [`backend/src/config/database.js`](../../backend/src/config/database.js)
  provides `withTransaction`.

## Security considerations

- Revoking by `session_id` ensures a logged-out session cannot be refreshed and
  every refresh token issued for that session is invalidated without signing out
  the user's other active sessions.
- Locking `rt` and `s` with `FOR UPDATE` prevents a concurrent refresh request
  from issuing a new active token during logout.
- Idempotent `200` responses avoid leaking token existence or revocation state.
- Raw refresh tokens and database details are never returned in JSON or logs.

## Testing

Tests in [`backend/test/auth-logout.test.js`](../../backend/test/auth-logout.test.js)
and [`backend/test/tokens.test.js`](../../backend/test/tokens.test.js) run as
part of `npm test` (`77` passed, `0` failed using fake/mocked database pools),
covering successful logout, multi-session isolation, post-logout refresh denial,
missing/invalid/already-revoked tokens, repeated logout calls, cookie clearing,
and transaction rollback.

Live PostgreSQL/Supabase verification for `POST /api/auth/logout` is pending
manual Postman execution.

## Postman

1. Call `POST http://localhost:3000/api/auth/login` so Postman stores the `refreshToken` cookie.
2. Call `POST http://localhost:3000/api/auth/logout` and verify HTTP `200` and cookie clearing (`refreshToken=; Path=/api/auth; Expires=Thu, 01 Jan 1970 ...`).
3. Verify in PostgreSQL that `sessions.revoked_at` and all `refresh_tokens.revoked_at` for that `session_id` are set, while other sessions for the same user remain unrevoked.
4. Re-send `POST http://localhost:3000/api/auth/refresh` with the old cookie value and verify HTTP `401`.

## Interview questions

**Why a session table?** It separates account lifetime from individual login
contexts and supports per-device revocation without affecting other devices.

**Why make logout idempotent?** Clients may retry logout requests or call it
after a token has expired or been cleared; returning a safe `200` and clearing
the cookie avoids leaking token state and keeps client sign-out reliable.

## Troubleshooting

See [Authentication Troubleshooting](troubleshooting.md) and
[Central Troubleshooting Documentation](../troubleshooting.md) for any
documented session or authentication issues.
