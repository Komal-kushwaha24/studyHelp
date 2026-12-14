# Authentication Interview Preparation

This index answers interviews using the implementation status of this repository.

## Current implementation

| Area | Interview-safe answer |
| --- | --- |
| Database migration | Prepared and statically reviewed; not execution-verified |
| PostgreSQL connection | `pg` pool implemented; live Supabase verification unavailable |
| Password hashing | bcrypt utility implemented |
| Registration validation | Zod schema and middleware implemented |
| Registration API | Implemented |
| Login API | Implemented (`POST /api/auth/login`) |
| Refresh token API | Implemented (`POST /api/auth/refresh`) |
| Logout API | Implemented (`POST /api/auth/logout`) |
| Auth middleware / session listing | NOT IMPLEMENTED |

## Core questions

### Why separate users, sessions, and refresh tokens?

They have different lifetimes and operations. A user owns an account, a session
is a login context, and a refresh token is a rotating credential. See
[Database Schema](01-database-schema.md).

### Why use bcrypt?

bcrypt is deliberately slow, has adaptive cost, and includes salt support.
See [Password Hashing](02-password-hashing.md).

### How are UTF-8 and character limits handled?

Password utilities use `Buffer.byteLength(password, "utf8")`. The registration
schema also checks 72 UTF-8 bytes and does not truncate.

### How are emails normalized?

The registration schema trims whitespace and lower-cases email. The migration
adds a lower-case expression unique index.

### Why reject unexpected fields?

Request objects are untrusted. Strict schemas prevent clients from choosing
identity or privilege fields.

### Why use a connection pool?

A pool reuses PostgreSQL connections and limits concurrent connection use. See
[Project setup](../setup.md).

### Why is RLS not enough?

RLS does not replace backend authorization and privileged roles may bypass it.
See [Security Best Practices](11-security-best-practices.md).

### Why are refresh tokens hashed?

Raw refresh tokens are bearer-like secrets. The prepared schema stores
`token_hash`, while future refresh code would hash presented tokens for lookup.

### What is the difference between sessions and JWTs?

This repository has not implemented JWTs or session APIs. Conceptually, sessions
represent server-managed login state, while JWT access tokens can be
independent signed credentials. The final design would still require a
documented claim and revocation strategy.

## Features with no implementation

Do not present the following as completed:

- [JWT Access Token](07-jwt-access-token.md) (verification middleware not implemented; access tokens are issued by [User Login](06-user-login.md) and [Refresh Token](08-refresh-token.md))
- [Session Management](09-session-management.md) (session listing APIs not implemented; session creation, reuse revocation, and `POST /api/auth/logout` are implemented)
- [Authentication Middleware](10-authentication-middleware.md)

## Troubleshooting

See [Central Troubleshooting Documentation](../troubleshooting.md) for
documented project issues, root causes, and resolutions.
