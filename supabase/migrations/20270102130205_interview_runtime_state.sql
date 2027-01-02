create table if not exists public.interview_runtime_states (
    id text primary key check (id ~ '^[0-9a-f]{64}$'),
    user_id uuid not null references auth.users (id) on delete cascade,
    state jsonb not null check (jsonb_typeof(state) = 'object'),
    expires_at timestamptz not null,
    created_at timestamptz not null default now()
);

create index if not exists interview_runtime_states_user_expiry_idx
    on public.interview_runtime_states (user_id, expires_at);

create index if not exists interview_runtime_states_expiry_idx
    on public.interview_runtime_states (expires_at);

alter table public.interview_runtime_states enable row level security;

revoke all on table public.interview_runtime_states from anon, authenticated;
grant select, insert, update, delete
    on table public.interview_runtime_states to authenticated;

create policy "Users manage their own active interview state"
    on public.interview_runtime_states
    for all
    to authenticated
    using ((select auth.uid()) = user_id)
    with check ((select auth.uid()) = user_id);
