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
| Login | NOT IMPLEMENTED |
| JWT access tokens | NOT IMPLEMENTED |
| Refresh tokens and rotation endpoints | NOT IMPLEMENTED |
| Session management | NOT IMPLEMENTED |
| Authentication middleware | NOT IMPLEMENTED |

## Documentation map

1. [Database Schema](01-database-schema.md) - migration entities, constraints,
   relationships, and migration status.
2. [Password Hashing](02-password-hashing.md) - bcrypt utility, cost, salts,
   byte limits, and tests.
3. [Registration Validation](03-registration-validation.md) - Zod schema,
   normalization, strict fields, middleware, and tests.
4. [User Registration](05-user-registration.md) - implemented registration API,
   validation, hashing, duplicate handling, and testing.
6. [Login](06-login.md) - future feature specification and current
   NOT IMPLEMENTED status.
7. [JWT Access Token](07-jwt-access-token.md) - future access-token design and
   current NOT IMPLEMENTED status.
8. [Refresh Token](08-refresh-token.md) - future rotation flow and current
   NOT IMPLEMENTED status.
9. [Session Management](09-session-management.md) - future session lifecycle
   and current NOT IMPLEMENTED status.
10. [Authentication Middleware](10-authentication-middleware.md) - future
    middleware behavior and current NOT IMPLEMENTED status.
11. [Security Best Practices](11-security-best-practices.md) - principles
    applicable to the implemented and future components.
12. [Interview Preparation](12-interview-preparation.md) - interview questions
    grounded in the current repository.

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
