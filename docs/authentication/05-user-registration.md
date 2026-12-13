# User Registration

**Status:** IMPLEMENTED

StudyHelp supports registration through:

```text
POST /api/auth/register
```

This feature validates input, checks for an existing email, hashes the password,
inserts the user, and returns the created public user fields.

## Purpose

Registration creates a local StudyHelp account in the custom Express
authentication system. Supabase Auth is not used.

## Complete request flow

```mermaid
sequenceDiagram
    participant C as Client
    participant R as auth.routes.js
    participant V as Zod validation middleware
    participant CT as auth.controller.js
    participant P as bcrypt password utility
    participant DB as PostgreSQL users table
    participant EH as errorHandler.js

    C->>R: POST /api/auth/register
    R->>V: validate registrationSchema
    alt invalid input
        V-->>C: 400 Validation failed
    else valid input
        V->>CT: normalized name, email, password
        CT->>DB: SELECT existing email
        alt email exists
            CT->>EH: duplicate error code 23505
            EH-->>C: 409 Email is already registered
        else email available
            CT->>P: hashPassword(password)
            P-->>CT: bcrypt password hash
            CT->>DB: INSERT with parameterized values
            alt concurrent unique violation
                DB-->>EH: 23505
                EH-->>C: 409 Email is already registered
            else insert succeeds
                DB-->>CT: Public user fields
                CT-->>C: 201 Registration successful
            end
        end
    end
```

## Implementation files

- [`backend/src/routes/auth.routes.js`](../../backend/src/routes/auth.routes.js)
  defines `POST /register` under `/api/auth`.
- [`backend/src/middleware/validate.js`](../../backend/src/middleware/validate.js)
  validates Zod input and replaces the request body with normalized output.
- [`backend/src/validation/registration.schema.js`](../../backend/src/validation/registration.schema.js)
  defines registration field rules.
- [`backend/src/controllers/auth.controller.js`](../../backend/src/controllers/auth.controller.js)
  performs the registration workflow.
- [`backend/src/utils/password.js`](../../backend/src/utils/password.js)
  creates bcrypt password hashes.
- [`backend/src/config/database.js`](../../backend/src/config/database.js)
  provides the PostgreSQL pool and parameterized query wrapper.
- [`backend/src/middleware/errorHandler.js`](../../backend/src/middleware/errorHandler.js)
  maps PostgreSQL unique violations and unexpected errors to safe responses.
- [`backend/src/server.js`](../../backend/src/server.js)
  mounts `/api/auth` and the centralized error handler.

## Request body

```json
{
  "name": "John Doe",
  "email": "john@example.com",
  "password": "StrongPassword123"
}
```

## Successful response

HTTP `201`:

```json
{
  "success": true,
  "message": "Registration successful.",
  "user": {
    "id": "UUID",
    "name": "John Doe",
    "email": "john@example.com",
    "created_at": "TIMESTAMP"
  }
}
```

The raw password and `password_hash` are not returned.

## Validation error

HTTP `400`:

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

Validation rules:

- Name must be a string, trimmed, non-empty, and at most 100 characters.
- Email must be a string, trimmed, lower-case, valid, and at most 254 characters.
- Password must be a string, 12-72 characters, and at most 72 UTF-8 bytes.
- Unexpected fields are rejected.

## Duplicate email

HTTP `409`:

```json
{
  "success": false,
  "message": "Email is already registered."
}
```

The controller performs a pre-check before hashing and insertion. PostgreSQL
also enforces the unique email constraint, so simultaneous registrations are
protected even when both pre-checks find no existing row.

The database wrapper preserves only PostgreSQL error code `23505` and replaces
the database error with a generic safe message. The centralized handler maps
`23505` to HTTP 409.

## Unexpected error

HTTP `500`:

```json
{
  "success": false,
  "message": "An unexpected error occurred."
}
```

Database messages, SQL text, credentials, password hashes, and stack traces are
not exposed.

If response headers are already sent, the error handler passes the error to the
next Express error handler rather than trying to send another response.

## Database behavior

The migration's `users` table stores:

- `id`
- `name`
- `email`
- `password_hash`
- `created_at`
- `updated_at`

The registration insert returns only `id`, `name`, `email`, and `created_at`.
Email uniqueness is enforced using the database unique email constraint/index.

The insert and lookup use parameterized PostgreSQL queries.

## Password security

Before insertion, `hashPassword(password)` creates a bcrypt hash with the
configured cost. The raw password is used only in memory during validation,
hashing, and verification. It is never inserted and never returned.

## Testing

Tests are in:

- [`backend/test/auth-registration.test.js`](../../backend/test/auth-registration.test.js)
- [`backend/test/registration-validation.test.js`](../../backend/test/registration-validation.test.js)
- [`backend/test/password.test.js`](../../backend/test/password.test.js)
- [`backend/test/database.test.js`](../../backend/test/database.test.js)

The backend suite was run locally with `npm test` and reported:

- 44 tests passed.
- 0 tests failed.

Coverage includes successful registration behavior, invalid input, duplicate
pre-check, concurrent unique-violation handling, unexpected database errors,
password-hash response exclusion, and `headersSent` forwarding.

These tests use mock/fake dependencies and do not require live Supabase.

## Postman testing

Start the backend after configuring `backend/.env`:

```sh
cd backend
npm run dev
```

In Postman:

1. Create a `POST` request to `http://localhost:3000/api/auth/register`.
2. Set `Content-Type: application/json`.
3. Send a valid body.
4. Verify HTTP `201` and that `passwordHash` and `password` are absent.
5. Repeat with the same email and verify HTTP `409`.
6. Send an invalid email or password and verify HTTP `400`.

## Implementation problem resolved

The original PostgreSQL query wrapper caught every database error and replaced
it with `"Database query failed."`. That prevented the controller/error handler
from identifying PostgreSQL code `23505`.

The wrapper now preserves only a string database code on a new generic error.
Raw database messages, SQL text, credentials, and connection details are not
copied. The centralized handler maps `23505` to HTTP 409.

## Key learning points

- Pre-check duplicates improve user experience but are not concurrency-safe.
- The database unique constraint is the final duplicate registration guard.
- Passwords must be hashed before insertion.
- Centralized error handling keeps unexpected details out of API responses.
- Parameterized SQL prevents SQL injection while returning only public fields.

## Interview questions

**Why perform a duplicate-email pre-check if the database is unique?** The
pre-check gives fast, understandable feedback for normal duplicates. The
database constraint remains necessary for concurrent requests.

**How are concurrent registrations handled?** Both requests may pass the
pre-check. The first insert succeeds and the second receives PostgreSQL `23505`;
the centralized handler converts it to HTTP 409.

**How are password hashes protected?** `password_hash` is stored in PostgreSQL
and not selected or returned by the registration success query.

**What is the role of centralized error handling?** It provides consistent
status mapping and keeps unexpected database details outside API responses.
