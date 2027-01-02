# Supabase authentication and data setup

This project uses Supabase Auth for accounts and Supabase Postgres for per-user interview reports and preferences. There are no provider credentials committed in this repository. A project owner must complete provider setup before signup, login, account data, or deletion can work.

## Free plan and email constraints

Supabase currently offers a Free plan with published quotas that include 50,000 monthly active users, 500 MB of database storage, and 5 GB of egress. Free projects may be paused after a week of inactivity. Limits can change; verify the current plan before relying on them.

Supabase's built-in email sender is intended for testing: documented limits include 2 messages per hour and delivery only to project team members. General signup and recovery require a configured custom SMTP provider. For example, Resend currently advertises a no-cost plan of 3,000 emails per month and 100 per day, but sending requires a verified domain and access to its DNS records. The project does not create that account, domain, or credentials.

Check current details:

- [Supabase pricing](https://supabase.com/pricing)
- [Supabase Auth custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp)
- [Resend pricing](https://resend.com/pricing)
- [Resend SMTP setup for Supabase](https://resend.com/docs/send-with-supabase-smtp)

## Manual project setup

1. Create a Supabase organization/project yourself and store its database password safely. Do not paste credentials into source code or commit them.
2. In **Project Settings → API**, copy the project URL and the publishable key. Older projects may call the public key the anon key. Only the publishable/anon key belongs in `SUPABASE_PUBLISHABLE_KEY`; never put the service-role key in the browser.
3. In the Supabase SQL Editor, apply the checked-in migrations in timestamp order to a **new disposable test project**:
   - [`20261224090000_user_data.sql`](../supabase/migrations/20261224090000_user_data.sql) — user-owned preferences and interview sessions.
   - [`20270102130842_harden_auth_rls_policies.sql`](../supabase/migrations/20270102130842_harden_auth_rls_policies.sql) — permanent-user restrictions and hardened ownership policies.
   - [`20270102151425_history_integrity.sql`](../supabase/migrations/20270102151425_history_integrity.sql) — per-user history generations and deletion tombstones.
   
   Do not use the obsolete history migration filename `20261224100000_history_integrity.sql`; it is not in the current repository. The existing production project's recorded migration inventory was read-only checked against these three versions on 2027-01-02. No production migration was applied during that check. Do not run `db push` or apply migrations to production as part of this setup walkthrough.
4. In **Authentication → URL Configuration**, set the Site URL to the test application's actual origin and allow only the local and approved test redirect URLs. Local development uses `http://localhost:3000`. The existing production app is hosted at [https://intervai-guf9.onrender.com](https://intervai-guf9.onrender.com); do not change its provider settings while configuring a disposable test project.
5. Update the signup and password recovery email templates to link to the backend verification callback with the provider's token hash and type, for example:

   ```text
   {{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=signup
   ```

   Use `type=recovery` in the recovery template. Do not substitute or expose access tokens in the URL.
6. Configure a custom SMTP provider under **Authentication → SMTP Settings** for public email delivery. Enter the provider's SMTP host, port, user, and password in the Supabase dashboard, not in this repository. Verify the sender domain and complete a test signup and password recovery.
7. Copy `.env.example` to `backend/.env`, fill in `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SITE_URL`, and `GEMINI_API_KEY`, then start the existing backend from `backend/`. In PowerShell, from the repository root:

   ```powershell
   Copy-Item .env.example backend\\.env
   Set-Location backend
   npm install
   npm start
   ```

   Edit `backend\\.env` before starting. Keep that file private. The service-role key is optional and is required only to delete accounts; if configured, it must remain backend-only.
8. Use a valid Python installation and the existing [`requirements.txt`](../requirements.txt) for local Whisper transcription. From the repository root, install the existing Python requirement with `py -m pip install -r requirements.txt`. No new package is required by the auth UI.
9. Sign up, verify the email, sign in, save a completed report, and verify that it appears after signing in from another browser. Confirm that local browser history still exists after the automatic migration. Then test logout, password recovery, account history deletion, and account deletion only with a disposable test account.

The Supabase SQL isolation assertions are in [`user_data_rls_test.sql`](../supabase/tests/user_data_rls_test.sql) and [`history_integrity_test.sql`](../supabase/tests/history_integrity_test.sql). They require a disposable database with pgTAP available and are not considered passed until run there. Backend tests mock Supabase and do not prove live RLS, email delivery, or provider configuration.

## Data behavior and limits

- Browser records are scoped to the signed-in account. Older unscoped keys remain untouched until the owner explicitly imports them in Settings. Account-scoped completed reports sync to Supabase idempotently, and their browser copies remain available.
- Account reports and preferences are fetched using the verified user's access token. User IDs supplied by the browser are not used to select account ownership.
- Account history deletion and browser-local data clearing are separate actions with separate confirmations.
- Deleting the Supabase account cascades its account-owned rows. Browser-local copies are not silently erased. Deleting account history excludes those local copies from automatic re-import.
- Gemini receives answer text and interview context when the user requests questions, feedback, final evaluation, or a chat response. Whisper receives uploaded recording audio through the app backend for transcription. This app does not directly send the audio file to Gemini.
- Browser data can disappear when browser storage is cleared or the browser evicts it. It is not automatically synchronized until the user signs in and migration succeeds.
- This project does not control Supabase, Gemini, SMTP, or transcription-provider retention. Review their current terms; the UI does not claim their data is encrypted, private, or deleted.
