# Authentication Interview Preparation (MNC-Level Scenario Guide)

This guide covers StudyHelp's actual authentication implementation with
**in-depth, scenario-based interview questions and answers** grounded directly in
the repository's code, database constraints, middleware, and React frontend.

> For a project-wide interview guide covering every StudyHelp feature (architecture,
> auth, frontend integration, and PDF upload/management), see
> [General Interview Preparation Guide](../interview-preparation.md).

## Current implementation status

| Area | Interview-safe answer |
| --- | --- |
| Database schema & RLS | Migrations prepared (`users`, `sessions`, `refresh_tokens`, `password_reset_tokens`); live Supabase execution must be verified manually |
| PostgreSQL pool & transactions | `pg` pool + `withTransaction` (`BEGIN`/`COMMIT`/`ROLLBACK`) implemented locally |
| Password hashing | `bcrypt` (cost 12 default, 72-byte UTF-8 guard) implemented in `password.js` |
| Registration & Login APIs | `POST /api/auth/register` and `POST /api/auth/login` implemented with strict Zod schemas |
| Refresh & Logout APIs | `POST /api/auth/refresh` (rotation + `FOR UPDATE` + reuse detection) and `POST /api/auth/logout` implemented |
| JWT middleware & Profile | `authenticate` middleware (`HS256` stateless check) + `GET /api/auth/me` implemented |
| Password reset | `POST /api/auth/forgot-password` and `POST /api/auth/reset-password` with `nodemailer` + rate limiting implemented |
| Frontend auth integration | Vite `/api` proxy, native `fetch` single-flight refresh, in-memory `AuthProvider`, `/dashboard`, `/forgot-password`, `/reset-password` implemented |
| Session listing / study routes | NOT IMPLEMENTED (`GET /api/auth/me` is the only protected route so far) |

---

## 1. Registration, Validation & Database Consistency

### Q1. Two users submit `POST /api/auth/register` with `John@Example.com` and `john@example.com` at the exact same millisecond. Both pass the `SELECT id FROM users` pre-check. What happens?

- **How our code handles it:**
  1. `validateRequest(registrationSchema)` normalizes both emails (`trim().toLowerCase()`) before the controller runs ([password.rules.js](../../backend/src/validation/password.rules.js)).
  2. Both concurrent requests pass the `SELECT id FROM users WHERE email = $1` pre-check in [auth.controller.js](../../backend/src/controllers/auth.controller.js).
  3. Both compute bcrypt hashes and race to `INSERT INTO users`.
  4. PostgreSQL's `UNIQUE` expression index `users_email_unique_idx` on `lower(email)` ([20261213185332_create_custom_auth_tables.sql](../../supabase/migrations/20261213185332_create_custom_auth_tables.sql)) lets the first commit and rejects the second with PostgreSQL error code `23505`.
  5. `query()` in [database.js](../../backend/src/config/database.js) strips raw SQL/connection details and forwards only `safeError.code = "23505"` to [errorHandler.js](../../backend/src/middleware/errorHandler.js), which returns HTTP `409` (`"Email is already registered."`).
- **Real bug we hit & fixed (`AUTH-REG-001`):** Originally `query()` swallowed the caught error and threw a plain `Error("Database query failed.")` without `error.code`, turning concurrent duplicates into HTTP `500`. Preserving only `typeof error?.code === "string"` fixed status mapping without leaking database internals.
- **Why keep the pre-check if the DB index already protects uniqueness?** Better UX and avoiding wasted CPU: skipping `bcrypt.hash` (cost 12, ~250 ms) when an email already exists saves CPU under normal duplicate traffic.

### Q2. A user enters a 30-character emoji password (`"😀".repeat(30)`). `password.length` in JavaScript is `30`, which is under `72`. Why is that dangerous, and how did you prevent it?

- **The trap:** `bcrypt` operates on **72 UTF-8 bytes**, not 72 UTF-16 characters, and silently truncates anything beyond byte 72. Thirty 4-byte emojis take **120 bytes**, meaning two completely different passwords sharing the same first 18 emojis (`72` bytes) would hash identically and both log in!
- **How our code handles it:**
  - Backend: Both `validatePassword` in [password.js](../../backend/src/utils/password.js) and `createPasswordField` in [password.rules.js](../../backend/src/validation/password.rules.js) check `Buffer.byteLength(password, "utf8") <= 72` and reject oversized input instead of truncating.
  - Frontend: [auth.jsx](../../frontend/src/components/notewise/auth.jsx) checks `new TextEncoder().encode(value).length <= 72` before submitting.
  - Login safety: In [auth.controller.js](../../backend/src/controllers/auth.controller.js), `safeComparePassword` catches `RangeError` from `verifyPassword` and converts it to `false` (`401`) so even a direct API call bypassing middleware cannot trigger an unhandled `500`.

### Q3. Why use Zod `.strict()` on registration, login, and password-reset schemas?

- Without `.strict()`, Zod strips or passes extra keys depending on configuration. If a future developer writes `INSERT` or `UPDATE` helpers using `req.body` spread, a malicious client sending `{ "role": "admin", "id": "..." }` could attempt mass assignment. `.strict()` rejects unexpected fields (like `confirm` or `rememberMe`) with HTTP `400` at the boundary ([validate.js](../../backend/src/middleware/validate.js)).

---

## 2. Login, Timing Attacks & Transactions

### Q4. An attacker enumerates emails against `POST /api/auth/login` by measuring response times: unknown emails return in 2 ms while existing accounts take 250 ms. How does StudyHelp mitigate this?

- In `createLoginController` ([auth.controller.js](../../backend/src/controllers/auth.controller.js)), when `SELECT id, name, email, password_hash FROM users WHERE lower(email) = $1` returns no row, the controller still executes `safeComparePassword(comparePassword, password, DUMMY_BCRYPT_HASH)` (a valid `$2b$12$` hash) and returns the identical generic HTTP `401` (`"Invalid email or password."`).
- **Trade-off:** Costs ~250 ms of CPU on unknown-email attempts, so high-volume brute-force protection at scale should pair this with IP/account rate limiting or lockouts.

### Q5. During `POST /api/auth/login`, `sessions` and `refresh_tokens` are inserted, and then `signAccessToken` throws because `JWT_SECRET` is missing. Do you get an orphaned session in PostgreSQL?

- **No.** `createLoginController` invokes `createAccessToken` **inside** the `withTransaction` callback after the two `INSERT` statements ([auth.controller.js](../../backend/src/controllers/auth.controller.js)).
- When `getJwtSecret` throws `"JWT_SECRET is not configured."`, `withTransaction` in [database.js](../../backend/src/config/database.js) catches it, executes `ROLLBACK`, releases the pooled client in `finally`, throws a sanitized `"Database transaction failed."`, and `errorHandler` returns HTTP `500` `"An unexpected error occurred."` without setting any cookie or leaking the error reason.

---

## 3. Refresh Token Rotation, Concurrency & Reuse Detection

### Q6. Two requests arrive at `POST /api/auth/refresh` at the same time with the exact same `refreshToken` cookie. Walk through what happens in PostgreSQL.

- In `createRefreshController` ([auth.controller.js](../../backend/src/controllers/auth.controller.js)):
  1. Both hash the raw token with SHA-256 (`hashRefreshToken`).
  2. Both start a transaction (`withTransaction`) and run:
     ```sql
     SELECT ... FROM refresh_tokens AS rt
     INNER JOIN sessions AS s ON s.id = rt.session_id
     WHERE rt.token_hash = $1
     FOR UPDATE OF rt, s
     ```
  3. **Request A** acquires the row lock on `rt` and `s`. **Request B** blocks waiting for Request A to finish.
  4. Request A validates expiry/revocation, inserts successor token `T2`, updates `T1` (`used_at`, `revoked_at`, `replaced_by_token_id = T2.id` guarded by `AND used_at IS NULL AND revoked_at IS NULL`), updates `sessions.last_used_at`, signs a new JWT, and **commits**.
  5. Under PostgreSQL `READ COMMITTED`, Request B wakes up, re-reads the committed row `T1`, and sees `T1.used_at !== null` and `T1.replaced_by_token_id !== null`.
  6. Request B enters the **reuse-detection** branch, calls `revokeSessionAndTokens` to revoke the entire `sessions` row and `T2`, commits, and returns HTTP `401`.

### Q7. Why does `createRefreshController` return `{ status: 401 }` on reuse detection instead of throwing an error inside `withTransaction`?

- **Critical database subtlety:** `withTransaction` automatically executes `ROLLBACK` if its callback throws. If reuse detection threw an `Error`, PostgreSQL would **roll back** the `UPDATE sessions` and `UPDATE refresh_tokens` statements, leaving the stolen token family active! Returning `{ status: 401, body: ... }` lets `withTransaction` **commit** the revocation before sending `401` to the caller.

### Q8. In `createRefreshController`, why insert the new refresh token *before* updating the old row, and why set both `used_at` and `revoked_at`?

- Look at [20261213185332_create_custom_auth_tables.sql](../../supabase/migrations/20261213185332_create_custom_auth_tables.sql):
  - `refresh_tokens_replacement_same_session_fk` is a composite FK `(session_id, replaced_by_token_id) -> (session_id, id)` requiring the successor row to already exist in the same session.
  - `refresh_tokens_replacement_requires_usage` (`CHECK (replaced_by_token_id IS NULL OR used_at IS NOT NULL)`) and the `validate_refresh_token_replacement()` trigger reject setting `replaced_by_token_id` unless `used_at` is set and the successor exists with no cycle.
  - Setting `revoked_at` alongside `used_at` makes it unambiguous during audits that rotated tokens are both consumed and revoked.

### Q9. Why use `bcrypt` for passwords (`password.js`) but unsalted `SHA-256` for refresh tokens and reset tokens (`tokens.js`)?

- **Passwords** are low-entropy human strings, so they need a slow, salted adaptive hash (`bcrypt`) to defeat offline dictionary/GPU attacks.
- **Refresh and reset tokens** come from `crypto.randomBytes(32)` (256 bits of cryptographic entropy, $2^{256}$ possibilities), making brute-forcing infeasible. Moreover, we must look up presented tokens in PostgreSQL in $O(1)$ via `UNIQUE INDEX` (`refresh_tokens_token_hash_unique_idx`, `password_reset_tokens_token_hash_unique_idx`), which requires a deterministic hash—bcrypt's per-hash random salt cannot be indexed for lookup.

---

## 4. Logout, Stateless JWT Middleware & Security Trade-offs

### Q10. A user is logged in on Laptop (Session A) and Phone (Session B). They log out on Laptop. How is Phone kept signed in, and what happens if Laptop retries logout twice?

- `createLogoutController` ([auth.controller.js](../../backend/src/controllers/auth.controller.js)) looks up `rt.session_id` with `FOR UPDATE OF rt, s` and revokes `WHERE id = $1` on `sessions` and `WHERE session_id = $1` on `refresh_tokens`—never filtering by `user_id`—so Session B on Phone is untouched.
- **Idempotency:** Using `COALESCE(revoked_at, CURRENT_TIMESTAMP)` preserves the original revocation timestamp, and missing/unknown/already-revoked tokens still clear the cookie and return HTTP `200` (`"Logout successful."`) without leaking token state.
- **Express 5 `clearCookie` gotcha:** `getClearRefreshCookieOptions` in [tokens.js](../../backend/src/utils/tokens.js) copies `path: "/api/auth"`, `httpOnly`, `sameSite`, and `secure`, while stripping `maxAge` so Express 5's `res.clearCookie` cleanly expires the exact matching cookie.

### Q11. A user logs out, then immediately replays their saved `Authorization: Bearer <accessToken>` on `GET /api/auth/me`. Why does it succeed, and when would you change that?

- **What happens:** [authenticate.js](../../backend/src/middleware/authenticate.js) is **stateless**—it verifies the `HS256` signature (`JWT_SECRET`), expiration (`15` min), and `sub`/`sid` claims via `verifyAccessToken` without querying `public.sessions` on every request. Therefore, an already-issued access token remains accepted until its 15-minute `exp` expires, while `POST /api/auth/refresh` fails immediately with `401`.
- **Why this trade-off:** Eliminates a PostgreSQL lookup on every protected API call without introducing Redis.
- **Production upgrade path:** Because we already embed `sid` (`session.id`) in the JWT payload, switching to immediate revocation later only requires checking `sid` in PostgreSQL (or caching revoked `sid`s in a Redis denylist with a 15-minute TTL) inside `authenticate`.

### Q12. How does `authenticate` prevent algorithm-confusion attacks and body/query ID spoofing?

- `verifyAccessToken` ([tokens.js](../../backend/src/utils/tokens.js)) passes `{ algorithms: ["HS256"] }` to `jwt.verify()`, preventing `"alg": "none"` or asymmetric key-confusion attacks.
- `authenticate` validates `sub` and `sid` are non-empty strings and assigns `req.user = { id: decoded.sub, sessionId: decoded.sid }`; [getMe](../../backend/src/controllers/auth.controller.js) reads `req.user.id` only, ignoring any `userId` in `req.body` or `req.query`.

---

## 5. Frontend Integration, Single-Flight Refresh & Deployment

### Q13. Why store `accessToken` in React memory (`AuthProvider`) instead of `localStorage`, and how does the session survive a page refresh?

- Any XSS script can read `localStorage`, whereas React closure/state memory is not persisted and the `refreshToken` sits in an `HttpOnly` cookie inaccessible to `document.cookie`.
- On page reload, `AuthProvider` ([auth-context.jsx](../../frontend/src/components/notewise/auth-context.jsx)) calls `POST /api/auth/refresh` (browser sends the `HttpOnly` cookie) to obtain a new in-memory `accessToken`, then calls `GET /api/auth/me` to restore `user`.

### Q14. Three components call `authFetch` concurrently right after the 15-minute access token expires. Without coordination, what catastrophic bug happens?

- **The race:** All 3 requests get `401`. If all 3 independently call `POST /api/auth/refresh` with the same `refreshToken` cookie, Request 1 rotates `T1 -> T2`, and Requests 2 and 3 hit the backend's reuse detector (`Q6`), which **revokes the entire session** and logs the user out!
- **Even in React dev mode (`StrictMode`):** React 19 double-invokes `useEffect` on mount, which would fire two parallel `/api/auth/refresh` calls on every page load!
- **Our fix:** `refreshSession()` in [auth-api.js](../../frontend/src/lib/auth-api.js) caches a single module-level `activeRefreshPromise` while in flight. Concurrent callers `await` the same promise, `fetchWithAuth` updates `accessTokenRef.current`, and retries each `401` request **at most once**.

### Q15. Locally everything works via Vite proxy, but after deploying frontend to `*.vercel.app` and backend to `*.onrender.com`, `/api/auth/refresh` returns `401 Refresh token is required.` Why?

- `vercel.app` and `onrender.com` are on the Public Suffix List (cross-site). Our cookie sets `SameSite=Lax` ([tokens.js](../../backend/src/utils/tokens.js)), so browsers refuse to store or send it on cross-site `fetch` requests, and modern browsers also block third-party `SameSite=None` cookies.
- **Our solution:** Frontend uses relative `/api/auth/...` paths. Locally, [vite.config.js](../../frontend/vite.config.js) proxies `/api` to `http://localhost:3000`. In production, Vercel `rewrites` forward `/api/:path*` to the Render service (or both sit under subdomains of one custom domain), keeping cookies **same-origin**.

---

## 6. Forgot Password, Reset Password & Rate Limiting

### Q16. What happens if `POST /api/auth/forgot-password` inserts a reset token into PostgreSQL, and then `nodemailer` fails (`ECONNREFUSED`)?

- `createForgotPasswordController` ([auth.controller.js](../../backend/src/controllers/auth.controller.js)) performs best-effort cleanup (`UPDATE password_reset_tokens SET revoked_at = CURRENT_TIMESTAMP WHERE id = $1 AND revoked_at IS NULL`) before rethrowing to `errorHandler` (`500` generic message). This prevents leaving an active, unconsumed reset token when email delivery fails, while not holding a PostgreSQL connection/transaction open across slow SMTP network I/O.

### Q17. An attacker already stole a 7-day `refreshToken` cookie before the victim resets their password. How does `POST /api/auth/reset-password` lock the attacker out?

- Inside `withTransaction`, `createResetPasswordController` locks the `password_reset_tokens` row (`FOR UPDATE`), updates `users.password_hash`, sets `used_at` on the reset token, and calls `revokeAllUserSessionsAndTokens(txQuery, userId)` to set `revoked_at` on **all** active `sessions` and `refresh_tokens` belonging to that `user_id` across every device.
- **Bonus detail:** Requesting a new reset link also revokes all prior unused `password_reset_tokens` for that user so leaked/old inbox links stop working immediately.

### Q18. Why did you implement an in-memory `Map` rate limiter ([rateLimit.js](../../backend/src/middleware/rateLimit.js)), and what breaks when scaling horizontally?

- **Why:** Protects `/forgot-password` (`5` req / 15 min per IP) and `/reset-password` (`10` req / 15 min per IP) against email flooding and token brute-forcing with bounded memory (`MAX_TRACKED_KEYS = 10_000`) and zero Redis dependency.
- **What breaks at scale:**
  1. Behind a reverse proxy/load balancer (Render, Nginx, Cloudflare), `req.ip` is the proxy's IP unless `app.set('trust proxy', 1)` is enabled—without it, all users share one bucket!
  2. With $N$ backend instances, an attacker gets $N \times \text{limit}$ requests across instances. At multi-instance scale, replace the `Map` store with a shared Redis sliding-window/token-bucket store.

---

## Features not yet implemented

- Session listing / per-device management UI (`GET /api/sessions`, revoke specific device).
- Protected StudyHelp feature routes beyond `GET /api/auth/me` (PDF upload, RAG, chat, notes, quizzes).
- Real-time access-token denylist (stateless 15-minute JWTs are used by design).

## Troubleshooting

See [Central Troubleshooting Documentation](../troubleshooting.md) and
[Authentication Troubleshooting](troubleshooting.md).
