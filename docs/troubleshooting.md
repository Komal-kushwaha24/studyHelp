# StudyHelp – Central Troubleshooting Documentation

This document is the single central troubleshooting history for the entire **StudyHelp** project. It records actual technical issues, errors, unexpected behaviour, root causes, and resolutions encountered during development, debugging, testing, and integration across all features.

## Recording Rules

- Record only real issues encountered in the project.
- Never invent error messages, root causes, solutions, or test results.
- Preserve exact error messages whenever available.
- Write `Root cause not confirmed` if the root cause is not yet confirmed.
- Write `Verification pending` if a fix has not been tested yet.
- Never remove or overwrite historical entries; append updates or related evidence instead.
- Never include secrets, passwords, API keys, access tokens, or database credentials.

### Entry Template

For every issue, record:

1. **Issue ID:** Unique identifier
2. **Feature:** Affected StudyHelp feature
3. **Problem:** What happened
4. **Error Message:** Exact error message or unexpected behaviour
5. **Location:** File paths, API endpoints, database tables, or components
6. **Root Cause:** Confirmed reason behind the issue
7. **Solution:** Change that resolved the issue
8. **Files Changed:** Files modified to fix it
9. **Verification:** Actual tests performed and their results
10. **Learning:** Key takeaway for developers

---

## Authentication

### Registration

#### AUTH-REG-001: Database error wrapper masked PostgreSQL unique violation code `23505`

1. **Issue ID:** `AUTH-REG-001`
2. **Feature:** Authentication — User Registration (`POST /api/auth/register`)
3. **Problem:** During implementation of the user registration API, the PostgreSQL `query()` wrapper caught every database error and replaced it with a plain generic `Error` without retaining the PostgreSQL error code. Because of this, the registration controller and Express error handler could not identify PostgreSQL unique constraint violation code `23505` (such as on concurrent duplicate email inserts) and map it to an HTTP `409` duplicate-email response.
4. **Error Message:** `"Database query failed."` thrown by `query()` without `error.code` (preventing detection of PostgreSQL error code `23505` from `users_email_unique_idx`).
5. **Location:**
   - [backend/src/config/database.js](../backend/src/config/database.js) (`query`)
   - [backend/src/controllers/auth.controller.js](../backend/src/controllers/auth.controller.js) (`createRegisterController`, `register`)
   - [backend/src/middleware/errorHandler.js](../backend/src/middleware/errorHandler.js) (`errorHandler`)
   - [backend/src/server.js](../backend/src/server.js)
   - Endpoint: `POST /api/auth/register`
   - Database table / index: `public.users` (`users_email_unique_idx`)
6. **Root Cause:** The initial `query()` implementation in `backend/src/config/database.js` used a bare `catch` block (`catch { throw new Error("Database query failed."); }`) to keep raw database messages, SQL text, and credentials out of errors. While hiding sensitive details was intentional, discarding `error.code` prevented downstream error handling from distinguishing unique violations (`23505`) from unexpected database errors.
7. **Solution:**
   - Updated `query()` in [backend/src/config/database.js](../backend/src/config/database.js) to throw a generic `safeError = new Error("Database query failed.")` while copying `error.code` onto `safeError` only when `typeof error?.code === "string"`. Raw database messages, SQL text, credentials, and connection details are still omitted.
   - Added centralized error-handling middleware in [backend/src/middleware/errorHandler.js](../backend/src/middleware/errorHandler.js) and mounted it in [backend/src/server.js](../backend/src/server.js) to map `error?.code === "23505"` to HTTP `409` (`{ "success": false, "message": "Email is already registered." }`) and unexpected errors to HTTP `500` (`{ "success": false, "message": "An unexpected error occurred." }`).
   - Kept the email pre-check in [backend/src/controllers/auth.controller.js](../backend/src/controllers/auth.controller.js) alongside database `23505` handling for concurrent inserts.
8. **Files Changed:**
   - [backend/src/config/database.js](../backend/src/config/database.js)
   - [backend/src/middleware/errorHandler.js](../backend/src/middleware/errorHandler.js)
   - [backend/src/controllers/auth.controller.js](../backend/src/controllers/auth.controller.js)
   - [backend/src/server.js](../backend/src/server.js)
   - [backend/test/database.test.js](../backend/test/database.test.js)
   - [backend/test/auth-registration.test.js](../backend/test/auth-registration.test.js)
9. **Verification:**
   - Executed `npm test` (`node --test`) in `backend/`: 44 of 44 tests passed (`0` failed), including:
     - `query preserves PostgreSQL unique violation code without details` in [backend/test/database.test.js](../backend/test/database.test.js)
     - `duplicate email is handled as HTTP 409`, `concurrent duplicate insert is mapped to HTTP 409`, and `unexpected database errors return safe HTTP 500` in [backend/test/auth-registration.test.js](../backend/test/auth-registration.test.js)
   - Scope note: The test suite uses mocked/fake database pools and dependencies; live PostgreSQL/Supabase registration execution was not verified in this test run.
10. **Learning:**
    - Credential-safe database error wrappers should hide raw messages, SQL statements, and connection details while preserving safe PostgreSQL error codes (such as `23505`) so API error handlers can map known error states cleanly.
    - Application-level duplicate pre-checks improve response clarity for sequential requests, but the database unique constraint plus `23505` handling is essential for concurrent requests.

### Login

_No issues recorded yet._

### Sessions

_No issues recorded yet._

### Tokens

_No issues recorded yet._

---

## PDF Management

### Upload

_No issues recorded yet._

### Processing

_No issues recorded yet._

### Text Extraction

_No issues recorded yet._

---

## RAG Pipeline

### Chunking

_No issues recorded yet._

### Embeddings

_No issues recorded yet._

### Vector Storage

_No issues recorded yet._

### Retrieval

_No issues recorded yet._

### Context Construction

_No issues recorded yet._

---

## AI Features

### Chat

_No issues recorded yet._

### Notes Generation

_No issues recorded yet._

### Quiz Generation

_No issues recorded yet._

---

## Frontend

### API Integration

_No issues recorded yet._

### State Management

_No issues recorded yet._

### UI Issues

_No issues recorded yet._

---

## Backend

### API Errors

_No issues recorded yet. (See [AUTH-REG-001](#auth-reg-001-database-error-wrapper-masked-postgresql-unique-violation-code-23505) under Authentication > Registration for unique-violation code mapping in `errorHandler.js`.)_

### Middleware

_No issues recorded yet._

### Database

_No issues recorded yet. (See [AUTH-REG-001](#auth-reg-001-database-error-wrapper-masked-postgresql-unique-violation-code-23505) under Authentication > Registration for PostgreSQL `query()` error-code preservation in `database.js`.)_

### Configuration

_No issues recorded yet._

---

## Integration and Deployment

_No issues recorded yet._

