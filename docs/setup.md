# StudyHelp setup

## Requirements

- Node.js and npm

## Install dependencies

From the project root, install each package set:

```sh
cd frontend
npm install
cd ../backend
npm install
```

The frontend uses React, React DOM, Vite, and the Vite React plugin. The backend uses Express, CORS, and dotenv. The Supabase JavaScript client and Google GenAI SDK are installed for the planned stack, but the current setup does not call either service.

## Run the frontend

```sh
cd frontend
npm run dev
```

Vite prints the local URL, normally `http://localhost:5173`. `frontend/vite.config.js` proxies relative `/api` requests to `http://localhost:3000` during local development so `HttpOnly` auth cookies remain same-origin.

## Run the backend

```sh
cd backend
npm run dev
```

The backend listens on port `3000` by default. `npm start` runs it without Node's watch mode. It currently configures CORS (with `credentials: true`) and JSON parsing, and mounts `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/refresh`, `POST /api/auth/logout`, `GET /api/auth/me`, `POST /api/auth/forgot-password`, and `POST /api/auth/reset-password`.

## Environment configuration

`.env.example` lists the backend settings. Copy it to `backend/.env` when you need to configure them. `PORT`, `CORS_ORIGIN`, `DATABASE_URL`, `BCRYPT_COST`, `JWT_SECRET`, `APP_URL`, and optional `SMTP_*` variables (for `nodemailer`) are used by the implemented backend setup and auth endpoints. Supabase and Gemini values are placeholders for future integrations and are not read by application logic.

The optional `VITE_API_BASE_URL` belongs in `frontend/.env` if needed later. Vite exposes variables prefixed with `VITE_` to browser code, so never put service-role keys, Gemini keys, or other secrets in frontend environment variables.

## PostgreSQL database connection

StudyHelp uses the backend `pg` package for direct PostgreSQL connectivity,
including future pgvector operations. The reusable pool is implemented in
`backend/src/config/database.js`.

Copy `.env.example` to `backend/.env` and set:

```dotenv
DATABASE_URL=your_supabase_postgresql_connection_string
```

`DATABASE_URL` must remain backend-only. Never add it or the database password
to `VITE_*` variables, frontend source, logs, or Git.

TLS certificate verification is enabled by default with
`rejectUnauthorized: true`. It should not be disabled for remote Supabase
connections. Database credentials must not be logged or committed.

Both Supabase direct and Supavisor pooled PostgreSQL connection strings should
use TLS. Direct connections are suitable for persistent server processes and
migration tools, while pooled connections support higher-concurrency serverless
or pooled workloads. The exact Supabase connection limit and URL selection
depend on the project plan and runtime.

The pool also provides a simple `checkDatabaseHealth()` function that executes
`SELECT 1 AS connected`. No migration or database write is performed. A real
Supabase TLS connection remains unverified until `DATABASE_URL` is configured
locally and the health function is called by future local verification code or
a future health endpoint.

## Current PostgreSQL implementation trade-offs

The placement-project implementation intentionally keeps one reusable `pg`
pool, one parameterized query helper, one health check, and one env loader.
Custom CA variables, SSL-disable variables, and a standalone database-connection
concept document were removed because no current feature requires them. Remote
connections are always configured with certificate verification enabled.

The shared `backend/src/config/env.js` module loads `backend/.env` reliably from
the module location, so the backend works even when it is started from the
repository root.

## Troubleshooting

For documented technical issues, root causes, and resolutions across StudyHelp,
see [Central Troubleshooting Documentation](troubleshooting.md).
