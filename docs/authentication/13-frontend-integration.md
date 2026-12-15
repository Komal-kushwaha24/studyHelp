# Frontend Authentication Integration

**Status:** IMPLEMENTED (Local Vite Proxy + React In-Memory Auth State; Live End-to-End Backend Testing Pending)

StudyHelp connects the React frontend (`frontend/`) to the Express backend
(`backend/`) using relative `/api/auth` endpoints, native `fetch`, React
in-memory access-token storage, and the backend's `HttpOnly` `refreshToken`
cookie.

## Local Development Architecture

- **Vite proxy ([vite.config.js](../../frontend/vite.config.js)):** Forwards
  `/api` requests to `http://localhost:3000` (`changeOrigin: true`) so frontend
  requests on `http://localhost:5173` stay same-origin during development and
  cookies work without cross-site issues.
- **API client ([auth-api.js](../../frontend/src/lib/auth-api.js)):**
  - Uses relative `/api/auth` routes (`registerUser`, `loginUser`,
    `refreshSession`, `logoutUser`, `getCurrentUser`) via native `fetch`.
  - Passes `credentials: "include"` on cookie-dependent endpoints (`/login`,
    `/refresh`, `/logout`, and `fetchWithAuth`).
  - Uses a single-flight lock (`activeRefreshPromise`) so concurrent `401`
    responses share one `POST /api/auth/refresh` call rather than racing and
    triggering backend refresh-token reuse detection.
  - `fetchWithAuth` retries an expired `401` request at most once after
    refreshing.
- **Auth state ([auth-context.jsx](../../frontend/src/components/notewise/auth-context.jsx)):**
  - `AuthProvider` stores `accessToken`, `user`, and `status`
    (`loading | authenticated | unauthenticated`) strictly in React memory—never
    in `localStorage`.
  - On mount, initializes the session with `POST /api/auth/refresh` followed by
    `GET /api/auth/me`.
  - Exports `ProtectedRoute` (blocks unauthenticated users and redirects to
    `/login`) and `GuestRoute` (redirects authenticated users away from
    `/login` and `/signup` to `/dashboard`).
- **UI wiring ([auth.jsx](../../frontend/src/components/notewise/auth.jsx), [App.jsx](../../frontend/src/App.jsx), [shared.jsx](../../frontend/src/components/notewise/shared.jsx)):**
  - Signup enforces `8–72` characters and `<= 72` UTF-8 bytes matching
    [registration.schema.js](../../backend/src/validation/registration.schema.js),
    sending only `{ name, email, password }` (and auto-logging in to `/dashboard`).
  - Login enforces `<= 72` UTF-8 bytes and sends only `{ email, password }`.
  - Forgot/reset password pages (`/forgot-password` and `/reset-password?token=...`)
    connect to `POST /api/auth/forgot-password` and `POST /api/auth/reset-password`.
  - `/dashboard` is registered behind `ProtectedRoute` in `App.jsx`.
  - Sidebar `Sign out` calls `logout()` (`POST /api/auth/logout`), clears
    in-memory state, and navigates to `/login`.

## Future Production Deployment Steps (Vercel + Render)

When deploying after local development is complete:

1. **Deploy `backend/` to Render** as a Web Service with `NODE_ENV=production`,
   `PORT`, `DATABASE_URL`, `JWT_SECRET`, `BCRYPT_COST=12`, and `CORS_ORIGIN`
   set in Render environment variables (keeping `backend/prod-ca-2021.crt`
   available).
2. **Deploy `frontend/` to Vercel** (with Root Directory `frontend/`), adding a
   `vercel.json` rewrite forwarding `/api/:path*` to your actual Render service
   URL plus an SPA fallback rewrite to `/index.html`:
   - Keeping `/api/*` rewritten through Vercel keeps cookies same-origin so
     `SameSite=Lax` + `Secure=true` + `HttpOnly` continue working in all
     browsers without changing the frontend's relative `/api` calls.
3. **Never place backend secrets** (`DATABASE_URL`, `JWT_SECRET`,
   `SUPABASE_SERVICE_ROLE_KEY`) in `frontend/.env` or `VITE_*` variables.

## Troubleshooting

See [Authentication Troubleshooting](troubleshooting.md) and
[Central Troubleshooting Documentation](../troubleshooting.md).
