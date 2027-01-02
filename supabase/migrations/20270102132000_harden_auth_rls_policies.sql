-- The hosted project may have an optional RLS DDL event trigger that is not
-- part of Supabase's default local stack. Restrict it when it is installed.
do $body$
begin
    if to_regprocedure('public.rls_auto_enable()') is not null then
        execute 'revoke execute on function public.rls_auto_enable() from public, anon, authenticated';
    end if;
end
$body$;

-- Keep row ownership checks and explicitly exclude anonymous Supabase Auth users.
-- The restrictive policies ensure future permissive policies cannot bypass this rule.
drop policy if exists "Permanent users only" on public.user_preferences;
create policy "Permanent users only"
    on public.user_preferences
    as restrictive
    for all
    to authenticated
    using ((select (auth.jwt()->>'is_anonymous')::boolean) is false)
    with check ((select (auth.jwt()->>'is_anonymous')::boolean) is false);

drop policy if exists "Permanent users only" on public.interview_sessions;
create policy "Permanent users only"
    on public.interview_sessions
    as restrictive
    for all
    to authenticated
    using ((select (auth.jwt()->>'is_anonymous')::boolean) is false)
    with check ((select (auth.jwt()->>'is_anonymous')::boolean) is false);

drop policy if exists "Permanent users only" on public.interview_runtime_states;
create policy "Permanent users only"
    on public.interview_runtime_states
    as restrictive
    for all
    to authenticated
    using ((select (auth.jwt()->>'is_anonymous')::boolean) is false)
    with check ((select (auth.jwt()->>'is_anonymous')::boolean) is false);

-- Retain the original owner check, now also excluding anonymous users.
drop policy if exists "Users manage their own preferences" on public.user_preferences;
create policy "Users manage their own preferences"
    on public.user_preferences
    for all
    to authenticated
    using (
        (select auth.uid()) = user_id
        and (select (auth.jwt()->>'is_anonymous')::boolean) is false
    )
    with check (
        (select auth.uid()) = user_id
        and (select (auth.jwt()->>'is_anonymous')::boolean) is false
    );

drop policy if exists "Users manage their own interview sessions" on public.interview_sessions;
create policy "Users manage their own interview sessions"
    on public.interview_sessions
    for all
    to authenticated
    using (
        (select auth.uid()) = user_id
        and (select (auth.jwt()->>'is_anonymous')::boolean) is false
    )
    with check (
        (select auth.uid()) = user_id
        and (select (auth.jwt()->>'is_anonymous')::boolean) is false
    );

drop policy if exists "Users manage their own active interview state" on public.interview_runtime_states;
create policy "Users manage their own active interview state"
    on public.interview_runtime_states
    for all
    to authenticated
    using (
        (select auth.uid()) = user_id
        and (select (auth.jwt()->>'is_anonymous')::boolean) is false
    )
    with check (
        (select auth.uid()) = user_id
        and (select (auth.jwt()->>'is_anonymous')::boolean) is false
    );
