# Refresh Token

**Status:** IMPLEMENTED

StudyHelp supports refresh-token rotation through:

```text
POST /api/auth/refresh
```

This endpoint reads the opaque refresh token from the `refreshToken` `HttpOnly`
cookie, hashes it with SHA-256, locks and validates both the `refresh_tokens`
row and its parent `sessions` row inside a PostgreSQL transaction, detects reuse
of already-rotated tokens, rotates to a new hashed refresh token and 15-minute
JWT access token, revokes the old refresh token, updates the session's
`last_used_at`, and updates the `HttpOnly` cookie.

## Purpose

Access tokens expire after 15 minutes to limit exposure if leaked. Refresh-token
rotation keeps users signed in for up to the 7-day session lifetime while
ensuring each refresh token is single-use and allowing compromised or replayed
tokens to be detected and revoked.

## Architecture and security decisions

- **No extra cookie dependency:** `getRefreshTokenFromRequest` in
  `backend/src/utils/tokens.js` parses `req.headers.cookie` directly (and also
  reads `req.cookies` if present), avoiding an unnecessary external dependency.
- **SHA-256 lookup:** Incoming raw tokens are hashed with `hashRefreshToken`
  (`crypto.createHash("sha256")`) and matched against
  `refresh_tokens.token_hash`. Raw tokens are never stored in PostgreSQL and
  never returned in JSON.
- **Row-level concurrency locking (`FOR UPDATE OF rt, s`):** Inside
  `withTransaction`, the lookup query locks both the `refresh_tokens` row and
  the `sessions` row so concurrent `POST /api/auth/refresh` requests with the
  same cookie serialize in PostgreSQL. Only the first request can rotate the
  token; the second observes `used_at` / `replaced_by_token_id`, triggers reuse
  detection, and fails with HTTP `401`.
- **Reuse detection & session revocation:** If a presented token already has
  `used_at IS NOT NULL` or `replaced_by_token_id IS NOT NULL`, the handler
  revokes the parent `sessions` row (`revoked_at = CURRENT_TIMESTAMP`) and all
  unrevoked `refresh_tokens` rows for that session, commits the revocation, and
  returns HTTP `401`.
- **Atomic rotation:** The successor `refresh_tokens` row is inserted first,
  then the old row is marked `used_at = CURRENT_TIMESTAMP`,
  `revoked_at = CURRENT_TIMESTAMP`, and `replaced_by_token_id = <new_id>`
  (guarded by `used_at IS NULL AND revoked_at IS NULL`), `sessions.last_used_at`
  is updated, and the new 15-minute JWT (`sub`, `sid`) is signed before `COMMIT`.
  Any database or signing error rolls back the entire transaction.

## Rotation flow

```mermaid
sequenceDiagram
    participant C as Client
    participant R as auth.routes.js
    participant CT as auth.controller.js (refresh)
    participant T as tokens.js
    participant DB as PostgreSQL (withTransaction)
    participant EH as errorHandler.js

    C->>R: POST /api/auth/refresh (Cookie: refreshToken)
    R->>CT: refresh(req, res, next)
    CT->>T: getRefreshTokenFromRequest(req)
    alt cookie missing
        CT-->>C: 401 Refresh token is required.
    else cookie present
        CT->>T: hashRefreshToken(rawToken)
        CT->>DB: BEGIN + SELECT ... FOR UPDATE OF rt, s
        alt token missing / expired / revoked or session expired / revoked
            CT-->>C: 401 Invalid or expired refresh token.
        else already rotated (used_at or replaced_by_token_id set)
            CT->>DB: UPDATE sessions & refresh_tokens SET revoked_at
            CT->>DB: COMMIT revocation
            CT-->>C: 401 Invalid or expired refresh token.
        else active token and session
            CT->>T: generateRefreshToken() + hashRefreshToken()
            CT->>DB: INSERT new refresh_tokens row
            CT->>DB: UPDATE old refresh_tokens (used_at, revoked_at, replaced_by_token_id)
            CT->>DB: UPDATE sessions SET last_used_at = CURRENT_TIMESTAMP
            CT->>T: signAccessToken({ userId, sessionId })
            alt DB or signing failure
                DB-->>CT: ROLLBACK
                CT->>EH: next(error)
                EH-->>C: 500 An unexpected error occurred.
            else commit succeeds
                DB-->>CT: COMMIT
                CT-->>C: Set-Cookie: refreshToken (HttpOnly, 7d) + 200 JSON (accessToken, expiresIn)
            end
        end
    end
```

## Implementation files and responsibilities

- [`backend/src/routes/auth.routes.js`](../../backend/src/routes/auth.routes.js)
  mounts `POST /refresh` under `/api/auth`.
- [`backend/src/controllers/auth.controller.js`](../../backend/src/controllers/auth.controller.js)
  implements `createRefreshController` / `refresh` and `revokeSessionAndTokens`.
- [`backend/src/utils/tokens.js`](../../backend/src/utils/tokens.js)
  provides `getRefreshTokenFromRequest`, `extractCookieValue`,
  `generateRefreshToken`, `hashRefreshToken`, `signAccessToken`, and
  `getRefreshCookieOptions`.
- [`backend/src/config/database.js`](../../backend/src/config/database.js)
  provides `withTransaction` for atomic PostgreSQL transaction execution and
  credential-safe error handling.
- [`backend/src/middleware/errorHandler.js`](../../backend/src/middleware/errorHandler.js)
  handles unexpected errors safely with HTTP `500`.

## API request and response

### Request

`POST /api/auth/refresh`

Requires the `refreshToken` `HttpOnly` cookie set by `POST /api/auth/login` (or
a previous `POST /api/auth/refresh`). No JSON request body is required.

### Success response (HTTP `200`)

Response headers include:

```text
Set-Cookie: refreshToken=<new-64-hex-token>; Max-Age=604800; Path=/api/auth; HttpOnly; SameSite=Lax
```

Response body:

```json
{
  "success": true,
  "message": "Token refreshed.",
  "accessToken": "<new-signed-jwt>",
  "expiresIn": 900
}
```

### Unauthorized responses (HTTP `401`)

- Missing cookie: `{ "success": false, "message": "Refresh token is required." }`
- Invalid, expired, revoked, or reused token / expired or revoked session:
  `{ "success": false, "message": "Invalid or expired refresh token." }`

## Testing

Tests are implemented in:

- [`backend/test/auth-refresh.test.js`](../../backend/test/auth-refresh.test.js)
- [`backend/test/tokens.test.js`](../../backend/test/tokens.test.js)

Running `npm test` (`node --test`) in `backend/` executed all 71 backend tests:

- **71 passed, 0 failed**
- Covered refresh scenarios: successful rotation, missing cookie, unknown token,
  expired token, revoked token, expired session, reuse detection with session &
  token revocation, concurrent refresh requests using row-locking simulation,
  mid-rotation transaction rollback, and cookie header parsing.
- **Scope note:** Automated tests use a fake row-locking PostgreSQL pool and
  mocked dependencies. Live PostgreSQL/Supabase testing via Postman is pending
  user execution.

## Postman testing

1. Start the backend (`cd backend && npm run dev`) with `DATABASE_URL` and `JWT_SECRET` set in `backend/.env`.
2. Call `POST http://localhost:3000/api/auth/login` with valid credentials so Postman stores the `refreshToken` cookie. Note the returned `accessToken` and the `refresh_tokens` row in PostgreSQL.
3. Call `POST http://localhost:3000/api/auth/refresh` in Postman (ensure Postman sends the stored `refreshToken` cookie).
4. Verify HTTP `200`, a new `accessToken` (`expiresIn: 900`) in JSON, no refresh token in JSON, and an updated `refreshToken` `HttpOnly` cookie in Postman's Cookies tab.
5. In PostgreSQL:
   - Confirm the old `refresh_tokens` row now has non-null `used_at`, `revoked_at`, and `replaced_by_token_id` pointing to the new row's `id`.
   - Confirm the new `refresh_tokens` row stores only a 64-char SHA-256 `token_hash` (not the raw cookie value).
   - Confirm the parent `sessions` row has `revoked_at IS NULL` and an updated `last_used_at`.
6. Optional reuse check: replay the *previous* `refreshToken` cookie value and verify HTTP `401` and that `sessions.revoked_at` and all `refresh_tokens.revoked_at` for that session become populated.

## Interview questions

**Why is refresh-token storage separate from sessions?** Each token needs
independent lifecycle (`expires_at`, `used_at`, `revoked_at`) and replacement
history (`replaced_by_token_id`).

**How does reuse detection work?** Presenting an already-used/replaced refresh
token triggers a transaction that revokes the entire `sessions` row and all
unrevoked `refresh_tokens` for that session, forcing re-authentication.

**How are concurrent refresh requests prevented from rotating the same token twice?**
The lookup runs inside a PostgreSQL transaction with `SELECT ... FOR UPDATE OF rt, s`,
serializing concurrent requests for the same token so the second request sees
the updated `used_at`/`replaced_by_token_id` state.

## Troubleshooting

See [Authentication Troubleshooting](troubleshooting.md) and
[Central Troubleshooting Documentation](../troubleshooting.md) for any
documented token or authentication issues.
