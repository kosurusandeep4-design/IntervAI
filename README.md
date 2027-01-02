# IntervAI

IntervAI is an interview-preparation app with Practice Mode, a structured mock Interview Mode, voice transcription, AI feedback, locally preserved history, and optional Supabase-backed accounts and reports.

## Local development

1. Review the manual provider setup and privacy constraints in [Supabase setup](docs/supabase-setup.md).
2. Copy `.env.example` to `backend/.env` and add only credentials for services you configured yourself. Do not commit the resulting file.
3. Install the existing backend and Python requirements in your development environment, then run `node server.js` from `backend/`.
4. Open `http://localhost:3000`. Account operations require valid Supabase settings; Gemini and Whisper require their existing provider/runtime configuration.

## Architecture

- `frontend/index.html`, `frontend/app.css`, `frontend/storage.js`, and `frontend/script.js` provide the static responsive app and interview flows.
- `frontend/auth.js` manages the cookie-based auth UI, browser/account data migration, navigation, analytics, and settings.
- `backend/server.js` serves the UI and existing AI/transcription APIs; `backend/auth.js` verifies Supabase sessions and applies authenticated data access.
- `supabase/migrations/` contains user-scoped tables and row-level security policies.

For manual deployment and recovery steps, see [Deployment and rollback](docs/deployment-rollback.md). No deployment is performed by this repository workflow.
For the final review, verification results, and remaining setup, see [Quality pass](docs/quality-pass.md).
For the security migration, compatibility implications and local testing, see [Security remediation](docs/security-remediation.md).
For phase gates, performance evidence, and competition release acceptance, see [Competition release readiness](docs/competition-release-readiness.md).
