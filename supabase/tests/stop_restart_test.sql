-- Stop and restart: a plan request can be canceled (and asked again), a worker holding it cannot save its result
-- afterwards, and "Stop everything" cancels every plan request and run of the project. Runs after worker_test.sql.
\set ON_ERROR_STOP on
\o /dev/null

create function pg_temp.act_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), false);
  if p_user is null then execute 'reset role'; else execute 'set role authenticated'; end if;
end;
$$;
create function pg_temp.as_worker() returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', '', false); execute 'set role service_role'; end;
$$;
create function pg_temp.expect_error(p_sql text, p_like text) returns void language plpgsql as $$
declare v_err text;
begin
  begin execute p_sql; exception when others then v_err := sqlerrm; end;
  if v_err is null then raise exception 'statement should have failed but succeeded: %', p_sql;
  elsif v_err not like p_like then raise exception 'expected error like "%", got "%"', p_like, v_err; end if;
end;
$$;
create function pg_temp.check(p_ok boolean, p_msg text) returns void language plpgsql as $$
begin if not coalesce(p_ok, false) then raise exception 'check failed: %', p_msg; end if; end;
$$;
create temp table ids (name text primary key, id uuid);
grant all on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns uuid language sql as $$ select id from ids where name = p_name $$;

insert into public.projects (id, name, created_by) values ('5705a0a0-0000-0000-0000-000000000001', 'Stop test', '00000000-0000-0000-0000-00000000000a');
insert into public.plans (id, project_id, version, status, generator)
values ('5705a0a0-0000-0000-0000-0000000000a1', '5705a0a0-0000-0000-0000-000000000001', 1, 'draft', '{}'),
       ('5705a0a0-0000-0000-0000-0000000000a2', '5705a0a0-0000-0000-0000-000000000001', 2, 'draft', '{}');

-- A plan request waiting for a worker: cancel it, then asking again is allowed.
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
insert into ids select 'req1', public.request_plan('5705a0a0-0000-0000-0000-000000000001', '{"requirements": [{"refCode": "R1"}]}');
select pg_temp.expect_error($$select public.request_plan('5705a0a0-0000-0000-0000-000000000001', '{"requirements": [{"refCode": "R1"}]}')$$, '%already being generated%');
select public.cancel_plan_request(pg_temp.id('req1'));
select pg_temp.check((select status = 'canceled' and completed_at is not null from public.plan_requests where id = pg_temp.id('req1')), 'the request is canceled');
insert into ids select 'req2', public.request_plan('5705a0a0-0000-0000-0000-000000000001', '{"requirements": [{"refCode": "R1"}]}');

-- A worker holds the new one; after a cancel it cannot save its plan.
select pg_temp.as_worker();
select pg_temp.check((select (public.claim_plan_request('w-stop')).id = pg_temp.id('req2')), 'the worker takes the new request (not the canceled one)');
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select public.cancel_plan_request(pg_temp.id('req2'));
select pg_temp.as_worker();
select pg_temp.expect_error($$select public.complete_plan_request(pg_temp.id('req2'), 'w-stop', '{}'::jsonb, 'm')$$, '%not held by this worker%');
select pg_temp.check((select (public.claim_plan_request('w-stop')).id is null), 'nothing left to claim');

-- Stop everything: a queued plan request and two active runs are canceled; a finished run is left alone.
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
insert into ids select 'req3', public.request_plan('5705a0a0-0000-0000-0000-000000000001', '{"requirements": [{"refCode": "R1"}]}');
reset role;
-- (account run limits are tested elsewhere; skip them for this setup)
set session_replication_role = replica;
insert into public.runs (project_id, plan_id, mode, max_ai_spend_usd, max_compute_spend_usd, status) values
  ('5705a0a0-0000-0000-0000-000000000001', '5705a0a0-0000-0000-0000-0000000000a1', 'guided', 1, 1, 'running'),
  ('5705a0a0-0000-0000-0000-000000000001', '5705a0a0-0000-0000-0000-0000000000a2', 'guided', 1, 1, 'paused'),
  ('5705a0a0-0000-0000-0000-000000000001', '5705a0a0-0000-0000-0000-0000000000a1', 'guided', 1, 1, 'completed');
set session_replication_role = origin;
-- Someone outside the project cannot stop it.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000ff');
select pg_temp.expect_error($$select public.stop_project_work('5705a0a0-0000-0000-0000-000000000001')$$, '%');
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select pg_temp.check((select public.stop_project_work('5705a0a0-0000-0000-0000-000000000001') = '{"plan_requests": 1, "runs": 2}'::jsonb), 'one request and two runs stopped');
reset role;
select pg_temp.check((select count(*) = 2 from public.runs where project_id = '5705a0a0-0000-0000-0000-000000000001' and status = 'canceled'), 'active runs canceled');
select pg_temp.check((select count(*) = 1 from public.runs where project_id = '5705a0a0-0000-0000-0000-000000000001' and status = 'completed'), 'finished run kept');
select pg_temp.check((select status = 'canceled' from public.plan_requests where id = pg_temp.id('req3')), 'queued request canceled');
\o
\echo All stop and restart tests passed.
