-- Additive history coordination. Existing report rows are unchanged.
-- Only these user-bound RPCs may write reports after this migration.
begin;

create table public.history_sync_state (
    user_id uuid primary key references auth.users(id) on delete cascade,
    generation bigint not null default 0
);
create table public.history_deleted_ids (
    user_id uuid not null references auth.users(id) on delete cascade,
    report_id uuid not null,
    primary key (user_id, report_id)
);
alter table public.history_sync_state enable row level security;
alter table public.history_deleted_ids enable row level security;
revoke all on public.history_sync_state, public.history_deleted_ids from anon, authenticated;
revoke insert, update, delete on public.interview_sessions from authenticated;

create function public.intervai_history_state() returns bigint
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); g bigint;
begin
    if uid is null then raise exception 'Authentication required'; end if;
    insert into public.history_sync_state(user_id) values (uid) on conflict do nothing;
    select generation into g from public.history_sync_state where user_id = uid;
    return g;
end $$;

create function public.intervai_delete_history() returns bigint
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); g bigint;
begin
    if uid is null then raise exception 'Authentication required'; end if;
    insert into public.history_sync_state(user_id) values (uid) on conflict do nothing;
    perform 1 from public.history_sync_state where user_id = uid for update;
    insert into public.history_deleted_ids(user_id, report_id)
        select uid, id from public.interview_sessions where user_id = uid
        on conflict do nothing;
    delete from public.interview_sessions where user_id = uid;
    update public.history_sync_state set generation = generation + 1 where user_id = uid
        returning generation into g;
    return g;
end $$;

create function public.intervai_sync_history(p_generation bigint, p_sessions jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); g bigint; item jsonb; rid uuid; n integer;
    imported jsonb := '[]'::jsonb; skipped jsonb := '[]'::jsonb;
begin
    if uid is null then raise exception 'Authentication required'; end if;
    if jsonb_typeof(p_sessions) is distinct from 'array' or jsonb_array_length(p_sessions) > 50 then
        raise exception 'Invalid report batch';
    end if;
    insert into public.history_sync_state(user_id) values (uid) on conflict do nothing;
    select generation into g from public.history_sync_state where user_id = uid for update;
    if p_generation is distinct from g then
        return jsonb_build_object('stale', true, 'generation', g);
    end if;
    for item in select value from jsonb_array_elements(p_sessions) loop
        rid := (item->>'id')::uuid;
        if exists (select 1 from public.history_deleted_ids where user_id = uid and report_id = rid) then
            skipped := skipped || jsonb_build_array(jsonb_build_object('id', rid, 'reason', 'deleted'));
            continue;
        end if;
        insert into public.interview_sessions(id, user_id, mode, category, job_role, experience_level,
            completed_at, duration_seconds, answers, score, evaluation)
        values (rid, uid, item->>'type', item->>'category', item->>'jobRole', item->>'experienceLevel',
            (item->>'completedAt')::timestamptz, (item->>'durationSeconds')::integer,
            item->'answers', (item->>'score')::numeric, item->>'evaluation')
        on conflict (id) do nothing;
        get diagnostics n = row_count;
        if n = 1 then imported := imported || jsonb_build_array(rid);
        else skipped := skipped || jsonb_build_array(jsonb_build_object('id', rid, 'reason', 'exists')); end if;
    end loop;
    return jsonb_build_object('generation', g, 'imported', imported, 'skipped', skipped);
end $$;

revoke all on function public.intervai_history_state() from public, anon;
revoke all on function public.intervai_delete_history() from public, anon;
revoke all on function public.intervai_sync_history(bigint, jsonb) from public, anon;
grant execute on function public.intervai_history_state(), public.intervai_delete_history(),
    public.intervai_sync_history(bigint, jsonb) to authenticated;
commit;
