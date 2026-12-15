# Authentication Middleware

**Status:** IMPLEMENTED

StudyHelp implements stateless JWT authentication middleware in
[`backend/src/middleware/authenticate.js`](../../backend/src/middleware/authenticate.js),
reusing `verifyAccessToken` in
[`backend/src/utils/tokens.js`](../../backend/src/utils/tokens.js).

## Why authentication middleware is required

Protected StudyHelp endpoints (such as future PDF upload, notes, quiz, and chat
routes) must verify who is making each HTTP request before running controller
logic. Centralizing token extraction and verification in `authenticate` keeps
controllers focused on feature behavior and guarantees that user identity comes
only from a cryptographically verified JWT rather than untrusted `req.body` or
`req.query` fields.

## Authentication versus authorization

- **Authentication** establishes *who* the caller is by verifying the JWT
  access token and populating `req.user`.
- **Authorization** decides *what* that authenticated user is allowed to do
  (for example, checking document ownership `WHERE user_id = req.user.id`).
  Role-based access control (RBAC) is not implemented in StudyHelp.

## How JWT verification works

```mermaid
flowchart LR
    R[Incoming Request] --> H[extractBearerToken from Authorization header]
    H -->|Missing or malformed| E1[401 Authentication required]
    H -->|Bearer token| V[verifyAccessToken HS256 via JWT_SECRET]
    V -->|JWT_SECRET missing| E2[next error -> 500 errorHandler]
    V -->|Expired or bad signature| E3[401 Invalid or expired access token]
    V -->|Valid payload| C[Check non-empty sub and sid claims]
    C -->|Missing claims| E3
    C -->|Valid claims| U[Set req.user = id sub, sessionId sid]
    U --> N[next]
```

1. **Header extraction (`extractBearerToken`):** Reads
   `req.headers.authorization` (or `Authorization`) and accepts only the
   `Bearer <token>` format with two whitespace-separated parts.
2. **Signature and expiry check (`verifyAccessToken`):** Calls
   `jwt.verify(token, signingSecret, { algorithms: ["HS256"] })` using
   `process.env.JWT_SECRET`. Pinning `HS256` prevents algorithm-confusion
   attacks and rejects expired or tampered tokens.
3. **Claim validation:** Confirms both `decoded.sub` (user ID) and
   `decoded.sid` (session ID) are non-empty strings.
4. **Identity attachment:** Assigns:
   ```js
   req.user = {
     id: decoded.sub,
     sessionId: decoded.sid,
   };
   ```
   and calls `next()`.

## How `req.user` is used

Downstream protected route handlers read `req.user.id` and `req.user.sessionId`
to scope queries and actions to the verified user. Client-supplied user IDs in
request bodies, URL parameters, or query strings are ignored for identity.

## Why PostgreSQL is not queried on every protected request

This initial middleware relies on stateless JWT signature and expiration checks
rather than querying `public.sessions` on every protected HTTP call. Avoiding a
database round-trip per request keeps protected endpoints fast, reduces
PostgreSQL load, and avoids introducing Redis or extra caching infrastructure.

## Logout and access-token expiration limitation

Because `authenticate` does not check `public.sessions` on each request,
logging out via `POST /api/auth/logout` revokes the PostgreSQL session and
prevents future `POST /api/auth/refresh` calls, **but does not immediately
invalidate an already-issued access token**. Any previously issued access token
remains accepted until its **15-minute** `exp` timestamp expires.

## Implementation files

- [`backend/src/middleware/authenticate.js`](../../backend/src/middleware/authenticate.js)
  exports `createAuthenticateMiddleware` and `authenticate`.
- [`backend/src/utils/tokens.js`](../../backend/src/utils/tokens.js)
  exports `verifyAccessToken` alongside `signAccessToken`.
- [`backend/src/routes/auth.routes.js`](../../backend/src/routes/auth.routes.js)
  mounts `GET /api/auth/me` protected by `authenticate`.
- [`backend/src/controllers/auth.controller.js`](../../backend/src/controllers/auth.controller.js)
  exports `createGetMeController` / `getMe` to return `id`, `name`, `email`,
  and `created_at` for `req.user.id` (or HTTP `404` if not found).
- [`backend/src/middleware/errorHandler.js`](../../backend/src/middleware/errorHandler.js)
  handles forwarded server configuration errors (such as missing `JWT_SECRET`)
  with a safe HTTP `500` response.

Note: `GET /api/auth/me` is the first protected route using `authenticate`;
other protected StudyHelp feature routes do not exist yet.

## Testing

Tests are implemented in
[`backend/test/authenticate.test.js`](../../backend/test/authenticate.test.js)
and [`backend/test/tokens.test.js`](../../backend/test/tokens.test.js).

Running `npm test` (`node --test`) in `backend/` executed **87 tests: 87 passed, 0 failed**,
covering:

- Missing `Authorization` header (`401`)
- Malformed `Bearer` headers (`401`)
- Invalid JWT string (`401`)
- Expired JWT (`401`)
- Incorrect signature (`401`)
- Missing `sub` claim (`401`)
- Missing `sid` claim (`401`)
- Valid JWT and `req.user = { id, sessionId }` assignment (ignoring spoofed body/query IDs)
- Missing `JWT_SECRET` forwarding to `errorHandler` (`500`)

## Interview questions

**What is middleware's responsibility here?** It runs before protected route
controllers to verify the Bearer JWT and attach `req.user`, rejecting
unauthenticated requests early with HTTP `401`.

**Why not query PostgreSQL on every request?** Stateless verification scales
with CPU-only HMAC verification (`HS256`) and avoids a database lookup on every
API call, relying on the short 15-minute lifetime to bound exposure.

**What happens if a user logs out while holding a valid access token?** The
PostgreSQL session and refresh tokens are revoked immediately so the session
cannot refresh, while the already-issued access token stays valid until its
15-minute expiration.

## Troubleshooting

See [Authentication Troubleshooting](troubleshooting.md) and
[Central Troubleshooting Documentation](../troubleshooting.md) for any
documented middleware or authentication issues.
