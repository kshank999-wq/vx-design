-- Plan addenda are labelled after the version they continue: 12B, 12C; ordinary versions get no label.
\set ON_ERROR_STOP on
\o /dev/null
create function pg_temp.check(p_ok boolean, p_msg text) returns void language plpgsql as $$
begin if not coalesce(p_ok, false) then raise exception 'check failed: %', p_msg; end if; end;
$$;

insert into public.projects (id, name, created_by) values ('adadadad-0000-0000-0000-000000000001', 'Addendum test', '00000000-0000-0000-0000-00000000000a');
insert into public.plans (project_id, version, status, generator)
select 'adadadad-0000-0000-0000-000000000001', v, 'draft', '{}'::jsonb from generate_series(1, 12) v;
insert into public.plans (project_id, version, status, generator)
values ('adadadad-0000-0000-0000-000000000001', 13, 'draft', '{"addendum": {"of_version": 12, "remaining": "x", "problems": []}}');
select pg_temp.check((select label = '12B' from public.plans where project_id = 'adadadad-0000-0000-0000-000000000001' and version = 13), 'first addendum to v12 is 12B');
insert into public.plans (project_id, version, status, generator)
values ('adadadad-0000-0000-0000-000000000001', 14, 'draft', '{"addendum": {"of_version": 12}}');
select pg_temp.check((select label = '12C' from public.plans where project_id = 'adadadad-0000-0000-0000-000000000001' and version = 14), 'the next is 12C');
insert into public.plans (project_id, version, status, generator)
values ('adadadad-0000-0000-0000-000000000001', 15, 'draft', '{"revision": {"from_version": 14}}');
select pg_temp.check((select label is null from public.plans where project_id = 'adadadad-0000-0000-0000-000000000001' and version = 15), 'an ordinary version has no label');
\o
\echo All plan addendum tests passed.
