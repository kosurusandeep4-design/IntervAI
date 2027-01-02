# Security remediation and local testing

## Database migrations

For a **new disposable Supabase test project**, apply the checked-in migrations in timestamp order:

1. `supabase/migrations/20261224090000_user_data.sql` — creates user-owned preferences and interview-session tables with row-level security.
2. `supabase/migrations/20270102130842_harden_auth_rls_policies.sql` — adds permanent-user restrictions and hardens the owner policies.
3. `supabase/migrations/20270102151425_history_integrity.sql` — adds per-user history generations and deleted-report tombstones.

Do not use the obsolete filename `20261224100000_history_integrity.sql`; it is not present in the current repository. The hosted project's recorded migration inventory was read-only checked against the current three versions on 2027-01-02. No hosted migration was applied during that check. Never run a production `db push` as part of this test procedure.

The history migration adds per-user generations and deleted-report IDs. It leaves existing report and preference rows intact. The three user-bound RPCs serialize sync and deletion using the same per-user row lock. Deletion records IDs before removing the explicitly selected account history. A stale generation is rejected, and a deleted ID remains blocked even with a fresh generation. Local copies remain untouched.

The migration revokes direct authenticated inserts, updates and deletes on `interview_sessions`. Reads retain the existing RLS policies. Older application versions that write this table directly will stop working after migration. Deploying the compatible API and applying the migration must be coordinated in a disposable project. Old tabs must reload and cannot safely perform writes without the account header and history generation. Do not restore direct write grants as a rollback shortcut, since that bypasses deletion protection. A rollback needs a reviewed compatible API and must retain the tombstones.

Run both SQL test files in a disposable project with pgTAP available. They use transactions and roll back test data. The history tests cover both orderings of sync and deletion, stale generations, tombstones and account isolation. Concurrent transaction behavior also needs a two-connection database test in the target environment.

## Browser data

Unscoped legacy data is never automatically imported. Settings offers per-record review and explicit selection. Reports are inserted without overwriting existing IDs. Non-UUID legacy IDs are deterministically mapped per account. Chat messages can be added without replacing existing messages. Preferences and drafts are copied only if the account has no existing copy. Source records remain untouched. The separate legacy-clear action explicitly removes shared browser records after confirmation.

Client-supplied reports, including imported interview reports, are not independently verified. The live interview evaluation endpoint uses only server-held progress. Browser storage remains readable to anyone with access to that browser profile.

## Runtime and configuration

No new environment variables or dependencies are required. Use the existing Supabase URL and publishable/anon key, `SITE_URL`, `GEMINI_API_KEY`, and the configured Python runtime. The service-role key remains optional and is used only for account deletion.

Recovery grants expire after ten minutes and are single-use. Interview progress expires after two hours. Both are held in the Node process and fail closed on restart. A restarted or multi-instance service cannot resume those sessions. Keep the current single-process deployment for testing. Durable multi-instance progress would require a separately reviewed server-only store. Users can copy their saved draft before starting a new interview.

Use a disposable test Supabase project with the email callback templates, redirect URLs and SMTP configured. Test actual recovery links, RLS, concurrent database transactions, Gemini structured output and streaming, Whisper and responsive browser behavior before any production database change.
