# StudyHelp Authentication Documentation

This directory is the feature-oriented documentation index for StudyHelp
authentication. It describes only code and database structures that exist in
this repository.

## Implementation status

| Feature | Status |
| --- | --- |
| Database schema migration | Prepared, not execution-verified |
| PostgreSQL connection | Implemented locally; live Supabase connection not verified |
| Password hashing utility | Implemented |
| Registration input validation | Implemented |
| User registration API | Implemented |
| Login | Implemented (`POST /api/auth/login`) |
| JWT access tokens | Implemented (15-min `HS256` signing and verification in `tokens.js`) |
| Refresh tokens and rotation endpoints | Implemented (`POST /api/auth/refresh`) |
| Session management | Login creation, refresh updates/revocation, `POST /api/auth/logout`, and reset global revocation implemented; session listing NOT IMPLEMENTED |
| Authentication middleware | Implemented (`authenticate` middleware protecting `GET /api/auth/me` and `DELETE /api/auth/account`) |
| Password reset | Implemented (`POST /api/auth/forgot-password` and `POST /api/auth/reset-password`; migration execution pending) |
| Account deletion | Implemented (`DELETE /api/auth/account` with password confirmation, batched Storage cleanup, and cascade delete) |

## Documentation map

1. [Database Schema](01-database-schema.md) - migration entities, constraints,
   relationships, and migration status.
2. [Password Hashing](02-password-hashing.md) - bcrypt utility, cost, salts,
   byte limits, and tests.
3. [Registration Validation](03-registration-validation.md) - Zod schema,
   normalization, strict fields, middleware, and tests.
4. [User Registration](05-user-registration.md) - implemented registration API,
   validation, hashing, duplicate handling, and testing.
5. [User Login](06-user-login.md) - implemented login API, transactional session
   and refresh-token creation, 15-minute JWT access token, and HttpOnly cookie.
7. [JWT Access Token](07-jwt-access-token.md) - implemented 15-minute `HS256`
   signing, verification, and expiration trade-offs.
8. [Refresh Token](08-refresh-token.md) - implemented refresh-token rotation,
   reuse detection, row locking, and cookie update.
9. [Session Management](09-session-management.md) - session creation, refresh
   updates, and implemented `POST /api/auth/logout` revocation.
10. [Authentication Middleware](10-authentication-middleware.md) - implemented
    Bearer JWT `authenticate` middleware and `req.user` attachment.
11. [Security Best Practices](11-security-best-practices.md) - principles
    applicable to the implemented and future components.
12. [Interview Preparation](12-interview-preparation.md) - interview questions
    grounded in the current repository.
13. [Frontend Integration](13-frontend-integration.md) - React auth context,
    Vite `/api` proxy, single-flight refresh, and future Vercel + Render steps.
14. [Password Reset](14-password-reset.md) - forgot/reset password flow,
    15-minute single-use tokens, nodemailer, rate limiting, and session revocation.
15. [Delete Account](15-delete-account.md) - permanent account deletion (`DELETE /api/auth/account`),
    password confirmation, batched Storage cleanup, cascade delete, and frontend state cleanup.
16. [Authentication Troubleshooting](troubleshooting.md) - pointer to the
    central troubleshooting log.

## Architecture overview

```mermaid
flowchart LR
    A[React frontend] -->|Future HTTP request| B[Express backend]
    B --> C[Zod registration validation]
    C --> D[Future registration service]
    D --> E[bcrypt password utility]
    E --> F[PostgreSQL pg pool]
    F --> G[Supabase PostgreSQL]
```

The registration validation and password utility are separate modules today.
They are not connected by a registration endpoint or database service.

## Related original document

The original [authentication.md](../authentication.md) remains in place during
the documentation migration. It contains the transferred historical details.
It should not be treated as a second source of truth after the split documents
are verified.

## Troubleshooting

For technical issues, root causes, and fixes encountered during authentication
and project development, see the central
[Troubleshooting Documentation](../troubleshooting.md).
