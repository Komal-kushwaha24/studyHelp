# User Login

**Status:** IMPLEMENTED

StudyHelp supports user login through:

```text
POST /api/auth/login
```

This endpoint validates credentials, verifies the password hash with bcrypt,
creates a `sessions` row and a hashed `refresh_tokens` row atomically inside a
PostgreSQL transaction, issues a 15-minute JWT access token in the JSON
response, and delivers a 7-day opaque refresh token in an `HttpOnly` cookie.

## Purpose

User login authenticates an existing StudyHelp account in the custom Express
authentication system and establishes a revocable, multi-device session backed by
PostgreSQL. Refresh, logout, RBAC, protected-route middleware, and frontend
integration are intentionally outside this implementation phase.

## Architecture and technology decisions

| Component | Choice | Why it is used |
| --- | --- | --- |
| Input validation | Zod (`loginSchema`) | Enforces normalized email, non-empty password, bcrypt 72-byte limit, and `.strict()` unknown-field rejection at the server boundary. |
| Password verification | `bcrypt` (`verifyPassword`) | Compares submitted passwords against stored salted `password_hash` values using constant-cost hashing; dummy hash verification is run when an email is not found to reduce timing-based email enumeration. |
| Access token | `jsonwebtoken` (`HS256`, 15 minutes) | Produces compact, stateless, signed JWTs containing `sub` (`user.id`) and `sid` (`session.id`) so future protected APIs can verify both the JWT signature/expiry and that the associated PostgreSQL session is still active. |
| Refresh token generation | `crypto.randomBytes(32)` | Generates 256 bits of cryptographically secure randomness as an opaque hex token, avoiding predictable identifiers. |
| Refresh token storage | SHA-256 (`crypto.createHash("sha256")`) | Refresh tokens already have 256-bit entropy (unlike human passwords) and require deterministic, indexed O(1) lookup against `refresh_tokens.token_hash`. Raw tokens are never stored in PostgreSQL. |
| Session & token persistence | PostgreSQL transaction (`withTransaction`) | Ensures `sessions` and `refresh_tokens` are inserted atomically (`BEGIN` ... `COMMIT`, or `ROLLBACK` if any insert or JWT signing step fails). |
| Refresh token delivery | `HttpOnly` cookie (`refreshToken`) | Prevents client-side JavaScript (`document.cookie`) from reading the refresh token, mitigating XSS token theft while allowing `cors({ credentials: true })` browser workflows. |

### Token and session lifetimes

- **Access token (`accessToken`):** 15 minutes (`900` seconds)
- **Refresh token (`refresh_tokens.expires_at` and cookie `maxAge`):** 7 days
- **Session (`sessions.expires_at`):** 7 days

### Protected API verification contract

Each issued JWT access token includes:

- `sub`: User UUID (`users.id`)
- `sid`: Session UUID (`sessions.id`)

Future protected API middleware is designed to verify **both** the JWT
signature/expiration and that the referenced row in `public.sessions` exists, is
not expired (`expires_at > CURRENT_TIMESTAMP`), and is not revoked
(`revoked_at IS NULL`).

## Complete implementation workflow

```mermaid
sequenceDiagram
    participant C as Client
    participant R as auth.routes.js
    participant V as validateRequest(loginSchema)
    participant CT as auth.controller.js (login)
    participant DB as PostgreSQL (users/sessions/refresh_tokens)
    participant P as bcrypt (verifyPassword)
    participant T as tokens.js (JWT & crypto)
    participant EH as errorHandler.js

    C->>R: POST /api/auth/login
    R->>V: Validate & normalize email/password
    alt invalid input
        V-->>C: 400 Validation failed
    else valid input
        V->>CT: normalized email, password
        CT->>DB: SELECT id, name, email, password_hash WHERE lower(email) = $1
        alt user not found
            CT->>P: Dummy bcrypt compare (timing consistency)
            CT-->>C: 401 Invalid email or password.
        else user found
            CT->>P: verifyPassword(password, user.password_hash)
            alt password mismatch
                CT-->>C: 401 Invalid email or password.
            else password verified
                CT->>T: generateRefreshToken() + hashRefreshToken()
                CT->>DB: BEGIN transaction
                CT->>DB: INSERT INTO sessions (user_id, expires_at) RETURNING id
                CT->>DB: INSERT INTO refresh_tokens (session_id, token_hash, expires_at)
                CT->>T: signAccessToken({ userId, sessionId })
                alt any transaction or signing step fails
                    DB-->>CT: ROLLBACK
                    CT->>EH: next(error)
                    EH-->>C: 500 An unexpected error occurred.
                else commit succeeds
                    DB-->>CT: COMMIT
                    CT-->>C: Set-Cookie: refreshToken (HttpOnly, 7d) + 200 JSON (accessToken, expiresIn, user)
                end
            end
        end
    end
```

## Implementation files and responsibilities

- [`backend/src/routes/auth.routes.js`](../../backend/src/routes/auth.routes.js)
  mounts `POST /login` under `/api/auth` with `validateRequest(loginSchema)`.
- [`backend/src/validation/login.schema.js`](../../backend/src/validation/login.schema.js)
  defines the strict Zod login schema (`email`, `password`).
- [`backend/src/controllers/auth.controller.js`](../../backend/src/controllers/auth.controller.js)
  implements `createLoginController` / `login` (user lookup, bcrypt verification,
  transactional session + refresh-token insert, JWT signing, and `HttpOnly` cookie
  delivery).
- [`backend/src/utils/tokens.js`](../../backend/src/utils/tokens.js)
  provides `signAccessToken`, `generateRefreshToken`, `hashRefreshToken`,
  `getRefreshCookieOptions`, and TTL constants.
- [`backend/src/config/database.js`](../../backend/src/config/database.js)
  provides `query` and `withTransaction` for atomic PostgreSQL transactions with
  credential-safe error sanitization.
- [`backend/src/utils/password.js`](../../backend/src/utils/password.js)
  provides `verifyPassword` using `bcrypt`.
- [`backend/src/middleware/errorHandler.js`](../../backend/src/middleware/errorHandler.js)
  returns generic HTTP `500` responses for unexpected errors without exposing
  database details or secrets.
- [`backend/src/server.js`](../../backend/src/server.js)
  configures `cors({ origin, credentials: true })` for cookie-capable cross-origin
  requests from the configured frontend origin.
- [`.env.example`](../../.env.example)
  documents the required `JWT_SECRET` backend environment variable.

## API request and response

### Request

`POST /api/auth/login`

```json
{
  "email": "john@example.com",
  "password": "StrongPassword123"
}
```

### Success response (HTTP `200`)

Response headers include:

```text
Set-Cookie: refreshToken=<raw-64-hex-token>; Max-Age=604800; Path=/api/auth; HttpOnly; SameSite=Lax
```

(`Secure` is also set when `NODE_ENV=production`.)

Response body:

```json
{
  "success": true,
  "message": "Login successful.",
  "accessToken": "<signed-jwt>",
  "expiresIn": 900,
  "user": {
    "id": "UUID",
    "name": "John Doe",
    "email": "john@example.com"
  }
}
```

### Validation error (HTTP `400`)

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

### Invalid credentials (HTTP `401`)

Returned for both unknown emails and wrong passwords:

```json
{
  "success": false,
  "message": "Invalid email or password."
}
```

### Unexpected error (HTTP `500`)

```json
{
  "success": false,
  "message": "An unexpected error occurred."
}
```

## Security, cookie, and CORS decisions

- **CORS credentials:** `backend/src/server.js` enables `credentials: true` with an explicit `CORS_ORIGIN` (`http://localhost:5173` by default) so browsers can receive and send the `HttpOnly` refresh cookie across origins.
- **Cookie attributes:** `httpOnly: true`, `sameSite: "lax"`, `path: "/api/auth"`, `maxAge: 604800000` (7 days), and `secure: process.env.NODE_ENV === "production"`. Restricting `path` to `/api/auth` prevents the refresh cookie from being attached to non-auth API calls.
- **No secret fallback:** `signAccessToken` requires `JWT_SECRET` and fails safely if missing rather than falling back to a hardcoded secret.
- **Atomic rollback on signing failure:** `signAccessToken` runs inside `withTransaction` after inserting `sessions` and `refresh_tokens`, so if signing fails (for example due to missing `JWT_SECRET`), the database transaction rolls back and leaves no orphaned session.
- **No account enumeration:** Both unknown email and incorrect password return the identical `"Invalid email or password."` message, and unknown-email requests perform a dummy bcrypt comparison.
- **Password byte-limit resilience:** Both `loginSchema` and `safeComparePassword` guard against bcrypt's 72 UTF-8 byte limit so oversized input cannot trigger an unhandled `RangeError` HTTP `500`.

## Testing performed

Tests are implemented in:

- [`backend/test/auth-login.test.js`](../../backend/test/auth-login.test.js)
- [`backend/test/tokens.test.js`](../../backend/test/tokens.test.js)
- [`backend/test/database.test.js`](../../backend/test/database.test.js)

Running `npm test` (`node --test`) in `backend/` executed all 61 backend tests:

- **61 passed, 0 failed**
- Covered cases include: email normalization, `.strict()` schema rejection, 72-byte password guard, HTTP `400` validation response, atomic session + SHA-256 refresh-token creation in a transaction, 15-minute `HS256` JWT signing (`sub` + `sid` claims), `HttpOnly` 7-day cookie delivery, dummy-hash comparison on unknown email, generic HTTP `401` responses, `RangeError` safety, transaction rollback and error-detail sanitization, and `JWT_SECRET` configuration checks.
- **Scope note:** Automated tests use mocked/fake database pools and test dependencies rather than a live PostgreSQL/Supabase instance. Live database login execution requires configuring `DATABASE_URL` and `JWT_SECRET` in `backend/.env` and applying the auth migration.

### Manual Postman check (after configuring `backend/.env`)

1. Ensure `DATABASE_URL` and `JWT_SECRET` are set in `backend/.env` and an account exists in `users`.
2. Start the backend (`cd backend && npm run dev`).
3. Send `POST http://localhost:3000/api/auth/login` with valid JSON `email` and `password`.
4. Verify HTTP `200`, `accessToken` + `expiresIn: 900` in JSON, no `password_hash` or raw `refreshToken` in JSON, and a `refreshToken` `HttpOnly` cookie in the response cookies.
5. Repeat with a wrong password or unknown email and verify HTTP `401` with `"Invalid email or password."` and no cookie set.

## Interview questions

**Why store refresh tokens with SHA-256 instead of bcrypt?**  
Refresh tokens generated by `crypto.randomBytes(32)` already have 256 bits of random entropy, making brute-force guessing infeasible. Unlike passwords, refresh tokens must be looked up deterministically by their unique `token_hash` index in PostgreSQL, which requires an unsalted cryptographic hash such as SHA-256 rather than bcrypt's random-salted hashes.

**Why create the session and refresh token in one PostgreSQL transaction?**  
A session without its initial refresh token (or a token insert that fails after session creation) leaves inconsistent state. Wrapping both inserts in `BEGIN` ... `COMMIT` with automatic `ROLLBACK` ensures either both records are persisted or neither is.

**Why include `sid` (session ID) inside the short-lived JWT access token?**  
While a 15-minute JWT limits exposure, including `sid` allows protected APIs to verify both the JWT signature/expiry and that the associated session in `public.sessions` has not been revoked or expired.

**Why return the refresh token in an `HttpOnly` cookie and the access token in JSON?**  
An `HttpOnly` cookie cannot be read by browser JavaScript, protecting the long-lived (7-day) refresh token against XSS exfiltration, while returning the short-lived (15-minute) access token in JSON lets the client hold it in memory and attach it via `Authorization: Bearer <token>`.

**Why must CORS enable `credentials: true`?**  
When the React frontend (`http://localhost:5173`) calls the Express backend (`http://localhost:3000`), browsers block `Set-Cookie` and omit cookies on cross-origin requests unless the server sends `Access-Control-Allow-Credentials: true` with an explicit non-wildcard `Access-Control-Allow-Origin`.

## Troubleshooting

See [Authentication Troubleshooting](troubleshooting.md) and the
[Central Troubleshooting Documentation](../troubleshooting.md).

