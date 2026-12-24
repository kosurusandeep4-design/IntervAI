create table if not exists public.user_preferences (
    user_id uuid primary key references auth.users (id) on delete cascade,
    preferences jsonb not null default '{}'::jsonb,
    updated_at timestamptz not null default now(),
    constraint user_preferences_object check (jsonb_typeof(preferences) = 'object')
);

create table if not exists public.interview_sessions (
    id uuid primary key,
    user_id uuid not null references auth.users (id) on delete cascade,
    mode text not null check (mode in ('practice', 'interview')),
    category text not null check (category in ('HR', 'Technical', 'Java')),
    job_role text not null check (job_role in (
        'Java Developer',
        'Frontend Developer',
        'Backend Developer',
        'Data Analyst',
        'Full Stack Developer'
    )),
    experience_level text not null check (experience_level in (
        'Fresher',
        'Intermediate',
        'Experienced'
    )),
    completed_at timestamptz not null,
    duration_seconds integer not null check (duration_seconds >= 0),
    answers jsonb not null check (jsonb_typeof(answers) = 'array'),
    score numeric(4, 2) check (score is null or score between 0 and 10),
    evaluation text not null check (length(evaluation) between 1 and 60000),
    created_at timestamptz not null default now()
);

create index if not exists interview_sessions_user_completed_idx
    on public.interview_sessions (user_id, completed_at desc);

alter table public.user_preferences enable row level security;
alter table public.interview_sessions enable row level security;

revoke all on table public.user_preferences from anon, authenticated;
revoke all on table public.interview_sessions from anon, authenticated;

grant select, insert, update, delete
    on table public.user_preferences to authenticated;
grant select, insert, update, delete
    on table public.interview_sessions to authenticated;

create policy "Users manage their own preferences"
    on public.user_preferences
    for all
    to authenticated
    using ((select auth.uid()) = user_id)
    with check ((select auth.uid()) = user_id);

create policy "Users manage their own interview sessions"
    on public.interview_sessions
    for all
    to authenticated
    using ((select auth.uid()) = user_id)
    with check ((select auth.uid()) = user_id);
