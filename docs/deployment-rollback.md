# Deployment and rollback plan

## Current production topology

- Application: [https://intervai-guf9.onrender.com](https://intervai-guf9.onrender.com)
- Hosting: Render web service `IntervAI`, currently on the Free plan in Singapore.
- Repository branch: `main`.
- Deployment trigger: Render auto-deploys commits pushed to `main`.
- Database and authentication: Supabase. The production project is separate from disposable test projects.

Routine application-code changes may follow the repository's reviewed pull-request and CI workflow. A merge to `main` triggers the configured Render deployment. Verify the exact commit and wait for Render to report the deployment as `live` before calling it deployed.

This document does not authorize production database writes, migrations, secret changes, provider-plan upgrades, destructive account/data operations, or changes to the service's billing/configuration. Those require separate explicit approval. Keep the application and provider services on free tiers; do not add paid dependencies or hidden recurring costs.

## Before a code deployment

1. Confirm the target branch, exact commit, complete diff, and intended scope.
2. Ensure required GitHub Actions checks pass on the proposed commit.
3. Confirm the change does not introduce paid dependencies, paid provider requirements, new secrets, or a production database migration.
4. Confirm the existing Render service is healthy and identify the last known-good deployment.
5. Merge through a reviewed pull request. Do not push directly to `main` as a shortcut.
6. Watch the Render deployment for the exact merge commit. Verify the deployment reaches `live`, the server starts, and the Whisper worker reports ready where applicable.
7. Perform safe smoke checks. Do not use production user data or run destructive flows as part of a smoke test.

## Database and provider changes

- Use a disposable Supabase project and disposable users for migration, RLS, email, recovery, session-refresh, and account-isolation tests.
- Apply checked-in migrations to a new test project in timestamp order: `20261224090000_user_data.sql`, `20270102130842_harden_auth_rls_policies.sql`, then `20270102151425_history_integrity.sql`.
- The production migration inventory was read-only checked against the current repository versions on 2027-01-02. No production migration was applied during that check.
- Never run a production `db push` or alter production tables, policies, Auth settings, SMTP, or secrets without explicit approval and a reviewed recovery plan.
- Never put provider secrets in Git, frontend code, logs, or chat. A service-role key, if configured, must remain backend-only.

## Rollback

If a production code deployment fails:

1. Stop further merges and retain the failing commit, deployment ID, and relevant logs.
2. Use Render's deploy history to redeploy the last known-good application revision. Do not delete or recreate the existing service.
3. Confirm the rollback deployment reaches `live` and the server starts successfully.
4. Verify the home page and a representative non-destructive health/API route. Recheck the Whisper worker startup where applicable.
5. Record the cause and open a focused fix pull request. Do not bypass CI or force-push over the reviewed branch.

If a production database migration or provider configuration change has been separately approved and later causes an incident, do not blindly drop tables, reverse schema changes, rotate secrets, or roll back data. Stop writes where safe, preserve logs, assess changes made after the migration, and prepare a reviewed, data-preserving recovery plan before acting. History deletion tombstones and user ownership policies must not be removed as a shortcut.

## Known limitations

- The Render Free service may cold-start or be suspended after inactivity; allow for startup delay during a demo.
- The current service uses one process. In-memory rate limits and interview runtime state do not coordinate across instances and may reset on restart.
- The production service and database have not been subjected to a full disaster-recovery or rollback exercise. Treat rollback steps as a documented procedure, not as a tested guarantee.
- Real-browser acceptance journeys and hosted disposable-account checks must be completed before claiming full release acceptance.
