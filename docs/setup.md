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

Vite prints the local URL, normally `http://localhost:5173`. The page currently renders a setup-only readiness message.

## Run the backend

```sh
cd backend
npm run dev
```

The backend listens on port `3000` by default. `npm start` runs it without Node's watch mode. The server currently only configures JSON parsing and CORS and starts listening; no API routes have been implemented.

## Environment configuration

`.env.example` lists the backend settings. Copy it to `backend/.env` when you need to configure them. `PORT` and `CORS_ORIGIN` are used by the current server setup. Supabase and Gemini values are placeholders for future integrations and are not read by application logic.

The optional `VITE_API_BASE_URL` belongs in `frontend/.env` if needed later. Vite exposes variables prefixed with `VITE_` to browser code, so never put service-role keys, Gemini keys, or other secrets in frontend environment variables.
