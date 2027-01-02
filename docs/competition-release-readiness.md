# IntervAI competition and release readiness

## Release principles

- Preserve the existing frontend, layout, styles, navigation, and dark-mode behavior during the reliability phases.
- Use only free-tier tools and services. Do not add a dependency or provider that requires a paid plan, payment card, or hidden recurring cost.
- Keep interview content private to the signed-in account. Use disposable accounts for security testing.
- A green CI run is evidence for automated tests only; it is not proof of live provider, browser, microphone, email, or production behavior.
- Do not apply database migrations, change production secrets, or deploy a new application revision without the required approval.

## Phase 3 — provider, database, and security verification

### Automated gates

- [ ] Node/Vitest suite passes on the exact release commit.
- [ ] JavaScript syntax checks pass.
- [ ] Python unit tests pass, including CPU-quota detection, VAD bounds, no-speech handling, and decoder failures.
- [ ] A clean local Supabase stack applies every checked-in migration in timestamp order.
- [ ] pgTAP tests pass for user-data ownership, runtime-state ownership, anonymous-user denial, history deletion, tombstones, and write restrictions.
- [ ] Auth integration test passes for login, HttpOnly cookies, server-side session verification, refresh-token renewal, and cross-origin rejection.
- [ ] Repository migration filenames match the migration versions recorded by the target database before any future `db push`.

### Hosted-project checks

Use a separate disposable Supabase project and disposable users. Do not use production user accounts or production data for these checks.

- [ ] Signup and email verification.
- [ ] Login and logout.
- [ ] Password recovery and password reset link.
- [ ] Session refresh after access-token expiry.
- [ ] Account A cannot read, modify, or delete Account B's reports, preferences, or runtime state.
- [ ] Anonymous users cannot access permanent-account records.
- [ ] History deletion cannot be undone by stale browser sync or a later import.
- [ ] Concurrent history sync/deletion behavior is checked using two database connections.
- [ ] Review Supabase Auth leaked-password protection and all security-advisor findings. Do not weaken the user-bound SECURITY DEFINER RPC grants to silence warnings.

### Known operational cautions

- The checked-in migration sequence now matches the hosted database's three recorded versions (`20270102130205`, `20270102130842`, and `20270102151425`) after PR #45 removed a duplicate copy of the auth-RLS migration. A read-only hosted migration inventory confirmed the match. Do not run a hosted `db push` as part of this verification.
- The history RPCs are user-bound through `auth.uid()`; direct table write grants remain revoked.
- The current app rate limiters are process-local. They reset on restart and are not shared across multiple instances.
- Guest interview progress remains process-local; authenticated interview progress is persisted in Supabase with a two-hour expiry.

## Phase 4 — performance and reliability

### Measurements to record

For every measurement, record the deployment commit, request ID, audio duration, cold/warm worker state, and provider/model. Compare like-for-like inputs.

| Area | Measure | Current recorded evidence |
|---|---|---|
| Practice question | End-to-end API time | 555 ms after PR #40 |
| Practice evaluation | First token and total stream time | 6.014 s first token; 6.639 s total after PR #40 |
| Whisper | Decode, inference, total, real-time factor | 12.594 s total for 7.14 s audio; RTF 1.764 after PR #41 |
| Interview Mode | First question and answer-turn latency | Re-measure on current deployment |
| Chat Buddy | First token and total response time | Re-measure on current deployment |
| History | Load, sync, and deletion latency | Re-measure with test accounts |

The Whisper measurements show that CPU inference, not upload or audio decoding, is the dominant cost. The current production model is `base.en` with CPU int8 and conservative VAD. VAD did not improve the latest 7.14-second sample. Do not silently switch to `tiny.en`: benchmark transcript accuracy and latency on the same representative audio set before considering that quality trade-off.

### Reliability gates

- [ ] Repeated requests do not duplicate interview turns or save the same answer twice.
- [ ] A transient Gemini failure before streaming starts is retried safely.
- [ ] An interrupted stream falls back cleanly without losing the evaluation result.
- [ ] Client disconnects abort upstream AI work where supported.
- [ ] Whisper worker startup, crash, restart, timeout, and queue-full paths return controlled errors.
- [ ] Uploaded temporary audio files are removed on success and failure.
- [ ] No secrets, raw access tokens, or full candidate audio/transcripts are written to logs.
- [ ] Static asset caching does not cache the HTML shell or authenticated API responses.
- [ ] Performance is measured on the deployed service; local or mocked tests are not presented as production timings.

## Phase 5 — competition and release acceptance

### Critical user journeys

- [ ] Guest opens the app and starts Practice Mode.
- [ ] Practice Mode asks five questions and displays the final evaluation only after completion.
- [ ] Typed answers and microphone answers both work.
- [ ] No-speech and unsupported-audio errors are clear and recoverable.
- [ ] Interview Mode asks ten main questions; follow-ups do not count toward the ten.
- [ ] Interview Mode allows no more than two follow-ups in total.
- [ ] Interview Mode shows no score, strengths, weaknesses, tips, or coaching before the interview ends.
- [ ] Final Interview Mode evaluation is available only after server-verified completion.
- [ ] History, Analytics, Achievements, Settings, and AI Chat Buddy work without breaking existing saved data.
- [ ] Signed-in account data stays isolated; guest mode remains usable without account setup.
- [ ] Reload, sign-out, session expiry, and a normal server restart fail safely and explain when a guest interview must be restarted.

### Demo readiness

- [ ] Use a fresh browser profile and a clean demo account.
- [ ] Confirm the production deployment commit before the demo.
- [ ] Prepare one Practice Mode scenario and one Interview Mode scenario.
- [ ] Verify microphone permissions and a working fallback to typed answers.
- [ ] Keep a short, non-sensitive demo dataset; never expose real candidate reports.
- [ ] Confirm provider quotas and free-tier limits before the event.
- [ ] Keep a known-good Render deployment available for rollback.
- [ ] Do not claim a feature is verified until its corresponding real journey has passed.

## Current verified baseline (2027-01-02)

- PR #38 Whisper diagnostic logging was merged and deployed.
- PR #39 PyAV compatibility fix was merged and deployed; a real transcription completed successfully.
- PR #40 general latency optimization was merged and deployed.
- PR #41 conservative Whisper VAD tuning was merged and deployed. Production logs confirm the VAD configuration loaded.
- Practice evaluation streaming and fallback have been confirmed in a real browser in an earlier test.
- Phase 3 verification changes were merged to `main` in PR #42 (merge commit `1ea509f6dba8997b278faafdd02ce07b85499e14`). Both CI workflows passed on the merged code: Node/Vitest, JavaScript syntax, Python unit tests, clean local Supabase migrations, pgTAP RLS tests, and disposable local Supabase Auth integration.
- The documentation and release checklist were merged in PR #43 (merge commit `95393b015c40d368089e14ad3a20275fb5eca2ab`). The matching Render deployment completed successfully and is live.
- PR #45 removed the duplicate auth-RLS migration and aligned the checked-in migration versions with the hosted migration inventory; the change passed both CI workflows and was deployed to Render (commit `31fd69fef51226b1296fefdafba268c0969891f6`). No hosted migration was applied.
- The Supabase security advisor reports leaked-password protection disabled. The Supabase organization is on the Free plan, and Supabase documents leaked-password protection as Pro-plan-and-above; do not upgrade or add a paid dependency to enable it. Record this as a known free-tier limitation.
- The advisor also reports six RLS initialization-plan warnings and three authenticated SECURITY DEFINER RPC warnings. The policies use scalar subselects for auth claims, and the three history RPCs are intentionally granted to authenticated users because the app calls them; their implementations enforce `auth.uid()` ownership and the history tables have no direct authenticated grants. Do not revoke those RPC grants just to silence the advisor.
- Hosted-project signup/email flows, disposable hosted-account isolation, password recovery, and live account-isolation checks remain unverified.
- Real-browser critical journeys and current-deployment latency measurements for Interview Mode, Chat Buddy, and History remain outstanding. Practice evaluation streaming/fallback and one real Whisper transcription have previously been confirmed, but that does not verify every release journey.

## Final release decision

Release only when the automated gates pass on the release commit, the critical user journeys pass in a real browser, hosted database checks pass in a disposable project, and the owner approves the production deployment. If any gate is not verified, record it as a known limitation rather than silently marking it complete.
