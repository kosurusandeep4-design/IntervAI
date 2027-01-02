# IntervAI production-readiness audit

**Updated:** 2027-01-02  
**Audited ref:** `main` at `0e34d10f053df337e8fea889c1ee74b9716d647d`  
**Scope:** repository source, migrations, automated CI configuration, and recorded verification evidence.

## Executive summary

IntervAI has a solid foundation: a static frontend, Express API, Gemini-backed interview and evaluation flows, local Whisper transcription, Supabase authentication and account-scoped data, durable authenticated interview-session persistence, and automated tests.

This update reconciles the original audit with changes that have since landed on `main`. In particular, the earlier finding that every interview session was process-local is no longer accurate: authenticated sessions use Supabase-backed runtime state. The remaining priorities are real browser verification, provider/RLS verification in a disposable project, and deployment/runtime checks—not adding features for their own sake.

## Verification completed

- The repository's GitHub Actions workflow completed successfully on the audited `main` commit.
- The successful CI run completed dependency installation, the Node/Vitest test suite, JavaScript syntax checks, and Python unit tests.
- Source inspection confirms authenticated interview state is persisted through `backend/interview-persistence.js` and the `interview_runtime_states` table. The migration enables RLS, restricts rows to the owning user, and excludes anonymous users through the follow-up hardening migration.
- Recent merged changes add bounded retries for transient Gemini failures, abort AI work when clients disconnect, clearer no-speech transcription feedback, and keyboard focus containment for the mobile navigation.
- No production deployment, production credentials, or production user data were changed during this documentation refresh.

A green CI run verifies the automated checks only. It does not prove that external provider configuration, database migrations, email delivery, microphone permissions, or the deployed runtime work correctly.

## Current findings

### P1 — Provider and deployment behavior still needs owner-operated verification

The automated suites use mocked provider responses. They do not prove live Gemini behavior, Whisper availability and performance on the target host, Supabase session refresh, email signup/recovery, or account isolation against a real database.

**Action:** Use a separate disposable Supabase project and test accounts. Apply migrations in order, run the SQL/RLS tests, and exercise signup, login, recovery, refresh, account isolation, and history deletion. Verify real Gemini and Whisper behavior in staging. Do not run unverified migrations against production.

### P1 — Rate limiting remains process-local

The AI and transcription limiters in `backend/server.js` use in-memory state. Limits reset on process restart and are not shared across instances. The current design should therefore remain a single-instance deployment unless a suitable shared limiter and trusted proxy configuration are selected and tested.

**Action:** Keep the single-instance assumption explicit. Validate client IP handling on the actual host before relying on per-IP limits. Evaluate a shared limiter only after reviewing security, privacy, and free-tier constraints.

### P1 — Authenticated and guest interview persistence have different guarantees

Authenticated interview progress is stored in Supabase with a two-hour expiry and user ownership checks. Guest-local interview progress still uses an in-memory expiring store and can be lost on process restart. Durable authenticated persistence depends on the runtime table migration being applied successfully in the configured Supabase project.

**Action:** Confirm the migration and RLS behavior in disposable staging. Keep the guest limitation clear in the UI and documentation; do not imply guest sessions survive server restarts.

### P2 — Browser, responsive, and accessibility verification remains incomplete

The source includes responsive layouts, visible focus styles, keyboard handling, and reduced-motion styles. Those source-level protections do not prove every screen and interaction works across actual devices and assistive technologies.

**Action:** Complete a browser pass for Dashboard, Practice, Interview, Analytics, History, Achievements, AI Coach, Settings, and authentication at mobile, tablet, and desktop widths. Check keyboard-only navigation, focus return, dialogs, form labels/errors, contrast, zoom/reflow, and reduced-motion behavior. Fix only reproducible issues while preserving the current visual direction.

### P2 — Free-tier operation cannot be guaranteed by the application

IntervAI is intended to use free tools and services, but provider quotas, rate limits, and free-plan terms can change. The application cannot verify account billing settings or guarantee uninterrupted free usage.

**Action:** Keep paid dependencies out of the project, document external quotas and setup requirements, and verify provider billing controls in the owner's accounts.

## Strengths to preserve

- Interview Mode does not coach, score, or evaluate during the live interview; evaluation occurs only after completion.
- Interview evaluation uses server-held interview history rather than trusting a client-submitted transcript.
- Interview questions are validated, duplicates are rejected, and follow-ups are capped.
- Authenticated interview runtime state is persisted with user ownership checks and expiry; guest sessions remain process-local.
- Authenticated routes verify the server-side user and same-origin protections are applied to mutating AI routes.
- Supabase migrations and RLS tests exist for user data and history integrity.
- Whisper uploads have validation, size limits, queue limits, timeouts, cleanup, and worker-restart handling.
- CI runs Node tests, JavaScript syntax checks, and Python unit tests without requiring provider secrets.

## Recommended next steps

1. Complete the local browser/responsive/accessibility pass and fix reproducible defects on a feature branch.
2. Verify Supabase migrations and RLS tests in a disposable project with disposable accounts.
3. Exercise real Gemini and Whisper integration in staging, including cancellation and transient-failure behavior.
4. Verify host configuration, proxy/IP behavior, logs, and restart behavior without exposing secrets.
5. Review each change and its CI result before merging. Do not deploy to the existing production service without separate explicit approval.

## Scope and safety

- This is a source and CI evidence review, not a live production certification.
- No production service, credentials, database, or user data were changed.
- No dependencies were added.
- The free-only constraint remains in force.
- Main/live changes remain gated on verification and separate approval.
