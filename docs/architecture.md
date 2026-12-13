# StudyHelp architecture

## Current setup

- `frontend/` contains the React application entry point and Vite development/build configuration.
- `backend/` contains the Express server entry point.
- The frontend and backend are separate npm projects with independent dependencies.
- CORS allows the Vite development origin by default. The backend port and allowed origin can be configured through environment variables.

## Planned integrations

Supabase PostgreSQL, pgvector, Supabase Storage, and Google Gemini are part of the planned technology stack. The relevant JavaScript client libraries are installed, but this setup does not connect to those services. Authentication, document processing, retrieval-augmented generation, and Gemini API calls have not been implemented.

The intended high-level direction is for the browser application to call the backend API, with the backend responsible for private service credentials and future integrations. No API routes, database schema, or business logic exist yet.

## Troubleshooting

For documented technical issues, root causes, and resolutions across StudyHelp,
see [Central Troubleshooting Documentation](troubleshooting.md).
