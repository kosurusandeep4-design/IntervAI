begin;

select plan(8);

insert into auth.users (
    id,
    aud,
    role,
    email,
    encrypted_password,
    email_confirmed_at,
    raw_app_meta_data,
    raw_user_meta_data,
    created_at,
    updated_at
)
values
    (
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        'authenticated',
        'authenticated',
        'rls-user-a@example.test',
        '',
        now(),
        '{}'::jsonb,
        '{}'::jsonb,
        now(),
        now()
    ),
    (
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        'authenticated',
        'authenticated',
        'rls-user-b@example.test',
        '',
        now(),
        '{}'::jsonb,
        '{}'::jsonb,
        now(),
        now()
    );

insert into public.interview_sessions (
    id,
    user_id,
    mode,
    category,
    job_role,
    experience_level,
    completed_at,
    duration_seconds,
    answers,
    score,
    evaluation
)
values (
    '11111111-1111-4111-8111-111111111111',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'practice',
    'Technical',
    'Backend Developer',
    'Intermediate',
    now(),
    60,
    '[{"question":"Q1","answer":"A1","evaluation":"E1","score":8}]'::jsonb,
    8,
    'User A report'
), (
    '22222222-2222-4222-8222-222222222222',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'practice',
    'Technical',
    'Backend Developer',
    'Intermediate',
    now(),
    60,
    '[{"question":"Q1","answer":"A1","evaluation":"E1","score":7}]'::jsonb,
    7,
    'User B report'
);

insert into public.user_preferences (user_id, preferences)
values
    ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '{"theme":"light"}'::jsonb),
    ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '{"theme":"dark"}'::jsonb);

set local role authenticated;
select set_config(
    'request.jwt.claim.sub',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    true
);
select set_config(
    'request.jwt.claims',
    '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',
    true
);

select is(
    (select count(*) from public.interview_sessions),
    1::bigint,
    'User A can read only User A sessions'
);
select is(
    (select count(*) from public.interview_sessions
     where user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
    0::bigint,
    'User A cannot select User B sessions'
);
select throws_ok(
    $$insert into public.interview_sessions (
        id, user_id, mode, category, job_role, experience_level,
        completed_at, duration_seconds, answers, score, evaluation
    ) values (
        '33333333-3333-4333-8333-333333333333',
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        'interview', 'Technical', 'Backend Developer', 'Intermediate',
        now(), 90, '[]'::jsonb, null, 'forbidden'
    )$$,
    '42501',
    null,
    'User A cannot insert a session for User B'
);
select throws_ok(
    $$update public.interview_sessions
      set evaluation = 'changed by A'
      where user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'$$,
    '42501', null, 'Direct session updates are denied'
);
select throws_ok(
    $$delete from public.interview_sessions
      where user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'$$,
    '42501', null, 'Direct session deletion is denied'
);
select is(
    (select preferences->>'theme' from public.user_preferences),
    'light',
    'User A can read only User A preferences'
);

select set_config(
    'request.jwt.claim.sub',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    true
);
select set_config(
    'request.jwt.claims',
    '{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated","is_anonymous":false}',
    true
);
select is(
    (select evaluation from public.interview_sessions),
    'User B report',
    'User B data is unchanged by User A update and delete attempts'
);
select is(
    (select preferences->>'theme' from public.user_preferences),
    'dark',
    'User B can read only User B preferences'
);

select * from finish();
rollback;
