# JWT Access Token

**Status:** IMPLEMENTED

StudyHelp issues and verifies short-lived JWT access tokens using `jsonwebtoken`
in [`backend/src/utils/tokens.js`](../../backend/src/utils/tokens.js).

## Implementation

- `signAccessToken({ userId, sessionId })`: signs a 15-minute (`900` seconds)
  `HS256` JWT containing `{ sub: userId, sid: sessionId }` using
  `process.env.JWT_SECRET`. Called during `POST /api/auth/login` and
  `POST /api/auth/refresh`.
- `verifyAccessToken(token)`: verifies the `HS256` signature and expiration
  using `process.env.JWT_SECRET`. Called by
  [`authenticate`](10-authentication-middleware.md) middleware.

## Token claims and lifetime

| Field | Value / Purpose |
| --- | --- |
| Algorithm | `HS256` |
| Lifetime (`exp - iat`) | 15 minutes (`900` seconds) |
| `sub` | User UUID (`users.id`) |
| `sid` | Session UUID (`sessions.id`) |

## Security considerations and trade-offs

- `JWT_SECRET` is required from the backend environment and never has a
  hardcoded fallback or frontend exposure.
- Passwords, password hashes, and refresh tokens are never placed in JWT claims.
- `verifyAccessToken` pins `algorithms: ["HS256"]` to match `signAccessToken`.
- **15-minute expiration limitation:** Because `authenticate` validates access
  tokens statelessly without checking PostgreSQL on every request, an
  already-issued access token remains valid until its 15-minute `exp` timestamp
  even if the user logs out earlier.

## Testing

Covered by [`backend/test/tokens.test.js`](../../backend/test/tokens.test.js),
[`backend/test/authenticate.test.js`](../../backend/test/authenticate.test.js),
[`backend/test/auth-login.test.js`](../../backend/test/auth-login.test.js), and
[`backend/test/auth-refresh.test.js`](../../backend/test/auth-refresh.test.js)
(`npm test`: 87 passed, 0 failed).

## Interview questions

**Why use short-lived access tokens?** A 15-minute expiration limits damage if an
access token is leaked and bounds the window where a logged-out access token
remains accepted before expiration.

**What does JWT verification validate?** The `HS256` signature via `JWT_SECRET`,
token expiration (`exp`), and required claims (`sub` and `sid`).

## Troubleshooting

See [Authentication Troubleshooting](troubleshooting.md) and
[Central Troubleshooting Documentation](../troubleshooting.md) for any
documented token or authentication issues.
