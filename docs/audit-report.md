# IntervAI repository audit

**Audit date:** 2027-01-02  
**Audited ref:** `main` at `40a65520dfff8caf72d9b4b1dde4268f2bbee677`  
**Working branch:** `audit/intervai-production-readiness`

## Executive summary

IntervAI has a meaningful foundation: a static responsive frontend, Express API, Gemini-backed question/evaluation flows, a local Whisper worker, Supabase authentication and user-scoped data access, interview state validation, and automated tests. The current priority should be reliability and operational verification rather than adding more visible features.

This was a repository/source audit. It did not execute the application, run the test suites, access production secrets, or change the live Render service. Findings below distinguish source/documentation evidence from checks still required in a real runtime.

## Findings

### P1 — Production behavior is not yet fully verified

The existing quality-pass document reports 33 Node tests and two Python tests, but it also records that authenticated UI changes still need a local browser pass and that real Gemini, Whisper, Supabase RLS, email recovery, and target-runtime behavior remain unverified. Treat the test counts as previously documented results, not as a fresh test run in this audit.

**Action:** Re-run the complete automated suites from a clean checkout, then exercise the critical user journeys against disposable provider accounts and a staging deployment.

### P1 — Interview sessions are process-local

`backend/interview-state.js` stores interview progress in an expiring in-memory store with a two-hour TTL. A process restart loses active sessions; multiple application instances cannot share progress. The UI does preserve a draft and the API fails closed when state is missing, but users may still need to restart an interview.

**Action:** Keep the current single-instance assumption explicit for now; add a clear recovery path and test restart/expiry behavior. Durable shared state is a later architecture change and must not be introduced without reviewing free-tier limits and privacy implications.

### P1 — Rate limiting is process-local

`backend/server.js` implements in-memory per-IP limiters. The quality-pass documentation correctly notes that limits reset on restart and are not shared between instances. This is not a reliable distributed abuse-control boundary.

**Action:** Keep deployment single-instance until a free, appropriately secured shared limiter is selected and tested. Validate proxy/IP handling in the actual host configuration before relying on per-IP limits.

### P1 — External provider and database setup remains an owner-operated prerequisite

The Supabase setup and security-remediation documents state that migrations, RLS tests, email/SMTP configuration, recovery links, account isolation, and concurrent transaction behavior require a disposable test project and manual verification. Backend mocks do not prove those provider behaviors.

**Action:** Create/use a separate test project only when the owner is ready, apply the documented migrations in order, and run the documented RLS and auth checks. Never apply unverified migrations to production.

### P2 — CI automation needs confirmation

A repository-level automated test workflow was not established by the files inspected in this pass. The documented verification commands are manual. Confirm the complete repository tree before treating CI as absent.

**Action:** Inspect workflow configuration and, if no suitable workflow exists, add a GitHub Actions workflow that runs Node tests, Python tests, and syntax checks without secrets or paid services.

### P2 — Frontend and accessibility need a fresh browser pass

The repository includes a design-token stylesheet and substantial app styles/scripts. Source-level presence of responsive and focus-visible rules is encouraging, but it does not prove all screens, dialogs, forms, charts, and interview controls work at narrow widths or with keyboard/screen-reader navigation.

**Action:** Test Dashboard, Practice, Interview, Analytics, History, Achievements, AI Chat Buddy, Settings, and authentication at mobile/tablet/desktop widths. Fix verified issues without changing the established visual direction.

### P2 — Documentation and runtime configuration should be checked against deployment

The README describes local setup and links to quality/security/deployment documents. The deployment guide explicitly requires staging verification and owner approval before changing the existing Render service. Provider quotas and free-plan terms can change.

**Action:** Keep the free-only requirement, document any external quota/dependency clearly, and do not claim guaranteed free usage. Verify actual Render environment variables and deployment behavior without exposing secrets.

## Existing strengths to preserve

- Interview Mode keeps coaching and evaluation out of the live interviewer turns; final evaluation happens after completion.
- Server-held interview progress is used for final evaluation rather than trusting a client-submitted transcript.
- Interview question parsing rejects duplicate/invalid questions and caps follow-ups.
- Authenticated routes check the server-verified account and same-origin protections are present.
- Supabase migrations and RLS tests are present; account history deletion has explicit integrity protections.
- Browser history remains available locally, and legacy data import is explicit rather than automatic.
- Whisper upload validation, size limits, queue limits, timeouts, cleanup, and worker restart handling are implemented.
- Existing automated tests cover important backend, auth, storage, browser-security, and AI response-integrity behavior.

## Recommended execution order

1. Confirm the full repository tree, CI configuration, branch/PR state, and current production deployment metadata.
2. Run the Node and Python test suites and record exact results; fix reproducible failures first.
3. Add/repair secret-free CI automation if needed.
4. Perform a local browser smoke/accessibility/responsive pass and fix verified UI issues.
5. Run provider integration and RLS tests in disposable staging resources only.
6. Review the complete diff and create a pull request; do not merge or deploy to the existing production service without a separate explicit approval.

## Scope and safety

- No production service, secrets, Supabase project, or user data were changed.
- No dependencies were added.
- This audit report is documentation only; it is not a claim that all checks passed.
