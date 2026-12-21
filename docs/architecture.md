# StudyHelp architecture

## Current setup

- `frontend/` contains the React application entry point, marketing/auth UI, protected `/dashboard`, `/documents`, `/misst-ai`, and `/courses/:courseId/*` Study Session routes, in-memory `AuthProvider`, user-scoped `DocumentsProvider` synced with `/api/documents`, user-scoped `StudySessionsProvider` synced with `/api/study-sessions`, split-pane `Original Document` | `AI Notes` + `MissT Tutor` UI, and Vite `/api` development proxy.
- `backend/` contains the Express server, authentication routes (`/api/auth/*`), document upload/management/rename/signed-URL routes (`/api/documents/*`), PostgreSQL-backed study session routes (`/api/study-sessions/*`), PostgreSQL pool (`backend/src/config/database.js`), Supabase Storage client (`backend/src/config/supabase.js`), and Multer PDF upload middleware (`backend/src/middleware/upload.js`).
- The frontend and backend are separate npm projects with independent dependencies.
- CORS allows the Vite development origin with `credentials: true` by default. The backend port and allowed origin can be configured through environment variables.

## Feature Documentation

- Authentication: [Authentication Docs](authentication/README.md)
- PDF Management: [PDF Management Docs](pdf-management/README.md)
- Study Sessions: [Study Sessions API & PostgreSQL Integration](study-sessions/01-study-sessions-api.md)

## Planned integrations

Supabase PostgreSQL, pgvector, Supabase Storage, and Google Gemini are part of the planned technology stack. Direct PostgreSQL connectivity (`pg`), custom authentication, PostgreSQL-backed study sessions (`/api/study-sessions`), and PDF upload/listing/deletion/signed retrieval (`/api/documents`) with Supabase Storage are implemented; PDF text extraction, pgvector chunking/embeddings, and Gemini API calls have not been implemented yet.

The intended high-level direction is for the browser application to call the backend API, with the backend responsible for private service credentials and future integrations.

## Troubleshooting & Interview Prep

- Technical issues, root causes, and resolutions: [Central Troubleshooting Documentation](troubleshooting.md)
- Project-wide concept and scenario interview guide: [General Interview Preparation Guide](interview-preparation.md)
