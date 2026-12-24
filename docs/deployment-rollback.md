# Deployment and rollback plan

This is a plan only. No production service has been configured or changed, and this branch must not be deployed or merged without the owner's approval.

## Before any future deployment

1. Confirm the exact approved commit and review its complete diff.
2. Back up the current production configuration and data using the hosting and database providers' supported mechanisms. Do not copy secrets into Git.
3. Create and test a separate Supabase project first. Apply the migration, configure email redirects and custom SMTP, and run backend and RLS tests with disposable accounts.
4. Set required secrets only in the hosting provider's environment settings: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SITE_URL`, and the existing AI/transcription settings. Add `SUPABASE_SERVICE_ROLE_KEY` only if account deletion is enabled and protect it as a secret.
5. Deploy to a separate preview/staging service. Verify registration, email verification, login, history migration, multi-user isolation, interview completion, voice transcription, account deletion, and responsive layouts.
6. Obtain explicit approval before changing the existing Render production service at `https://intervai-guf9.onrender.com`.

## Rollback

If a production deployment is approved later and fails:

1. Stop further deploys and retain logs plus the failing commit identifier.
2. Use Render's deploy history to redeploy the last known-good production revision; do not overwrite or delete the existing service configuration.
3. If a database migration has already been applied, do not blindly drop tables or roll back data. The migration is additive, but assess writes made after deployment and prepare a reviewed, data-preserving database recovery plan.
4. Verify the previous application health endpoint and a representative non-destructive user flow.
5. Keep this redesign branch separate from `main` until an explicit merge approval.

Rollback has not been exercised. The existing production deployment remains unchanged during development.
