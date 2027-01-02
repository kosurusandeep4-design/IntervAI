begin;
select plan(14);
insert into auth.users(id, aud, role, email, encrypted_password, created_at, updated_at) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'history-a@example.test', '', now(), now()),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'history-b@example.test', '', now(), now());
create temporary table test_report(payload jsonb);
insert into test_report values ('[{"id":"11111111-1111-4111-8111-111111111111","type":"practice","category":"Technical","jobRole":"Backend Developer","experienceLevel":"Intermediate","completedAt":"2026-01-01T00:00:00Z","durationSeconds":60,"answers":[],"score":8,"evaluation":"Report"}]');
grant select on test_report to authenticated;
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
select is(public.intervai_history_state(), 0::bigint, 'Initial generation');
select is(jsonb_array_length(public.intervai_sync_history(0, (select payload from test_report))->'imported'), 1, 'Initial sync succeeds');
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
select is((select count(*) from public.interview_sessions), 0::bigint, 'B cannot read A reports');
select is(public.intervai_delete_history(), 1::bigint, 'B can advance only B generation');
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
select is((select count(*) from public.interview_sessions), 1::bigint, 'B deletion preserves A reports');
select is(public.intervai_delete_history(), 1::bigint, 'A deletion advances generation');
select is((public.intervai_sync_history(0, (select payload from test_report))->>'stale')::boolean, true, 'Earlier sync rejected after deletion');
select is(public.intervai_sync_history(1, (select payload from test_report))->'skipped'->0->>'reason', 'deleted', 'Fresh sync cannot restore deleted ID');
select is((select count(*) from public.interview_sessions), 0::bigint, 'Deleted report remains absent');
select is(jsonb_array_length(public.intervai_sync_history(1, replace((select payload::text from test_report), '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222')::jsonb)->'imported'), 1, 'New report can be saved');
select is(public.intervai_sync_history(1, replace(replace((select payload::text from test_report), '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'), 'Report', 'Changed')::jsonb)->'skipped'->0->>'reason', 'exists', 'Duplicate import is skipped');
select is((select evaluation from public.interview_sessions where id = '22222222-2222-4222-8222-222222222222'), 'Report', 'Existing report is not overwritten');
select throws_ok($$delete from public.interview_sessions$$, '42501', null, 'Direct deletion denied');
select throws_ok($$select * from public.history_deleted_ids$$, '42501', null, 'Tombstones are private');
select * from finish();
rollback;
