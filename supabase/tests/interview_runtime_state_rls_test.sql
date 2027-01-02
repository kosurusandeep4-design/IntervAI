begin;

select plan(10);

insert into auth.users (
    id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
values
    (
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        'authenticated', 'authenticated', 'runtime-a@example.test', '',
        now(), '{}'::jsonb, '{}'::jsonb, now(), now()
    ),
    (
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        'authenticated', 'authenticated', 'runtime-b@example.test', '',
        now(), '{}'::jsonb, '{}'::jsonb, now(), now()
    );

insert into public.interview_runtime_states (id, user_id, state, expires_at)
values
    (
        repeat('a', 64),
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        '{"status":"active","question":1}'::jsonb,
        now() + interval '1 hour'
    ),
    (
        repeat('b', 64),
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        '{"status":"private","question":4}'::jsonb,
        now() + interval '1 hour'
    );

set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config(
    'request.jwt.claims',
    '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',
    true
);

select is(
    (select count(*) from public.interview_runtime_states),
    1::bigint,
    'User A sees only their active interview state'
);
select is(
    (select state->>'status' from public.interview_runtime_states),
    'active',
    'User A can read their own interview state'
);
select results_eq(
    $$insert into public.interview_runtime_states (id, user_id, state, expires_at)
      values (repeat('c', 64), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              '{"status":"new"}'::jsonb, now() + interval '1 hour')
      returning id$$,
    $$select repeat('c', 64)::text$$,
    'User A can create their own interview state'
);
select throws_ok(
    $$insert into public.interview_runtime_states (id, user_id, state, expires_at)
      values (repeat('d', 64), 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
              '{"status":"forbidden"}'::jsonb, now() + interval '1 hour')$$,
    '42501', null,
    'User A cannot create interview state for User B'
);
select is(
    (with changed as (
        update public.interview_runtime_states
        set state = '{"status":"tampered"}'::jsonb
        where id = repeat('b', 64)
        returning id
    ) select count(*) from changed),
    0::bigint,
    'User A cannot update User B interview state'
);
select is(
    (with removed as (
        delete from public.interview_runtime_states
        where id = repeat('b', 64)
        returning id
    ) select count(*) from removed),
    0::bigint,
    'User A cannot delete User B interview state'
);
select throws_ok(
    $$update public.interview_runtime_states
      set user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
      where id = repeat('a', 64)$$,
    '42501', null,
    'User A cannot transfer their interview state to User B'
);

select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config(
    'request.jwt.claims',
    '{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated","is_anonymous":false}',
    true
);
select is(
    (select state->>'status' from public.interview_runtime_states),
    'private',
    'User B state remains unchanged after User A attacks'
);

select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config(
    'request.jwt.claims',
    '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":true}',
    true
);
select is(
    (select count(*) from public.interview_runtime_states),
    0::bigint,
    'Anonymous Auth users cannot read permanent-user interview state'
);
select throws_ok(
    $$insert into public.interview_runtime_states (id, user_id, state, expires_at)
      values (repeat('e', 64), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              '{"status":"anonymous"}'::jsonb, now() + interval '1 hour')$$,
    '42501', null,
    'Anonymous Auth users cannot create interview state'
);

select * from finish();
rollback;
