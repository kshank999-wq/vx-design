-- Connecting a computer with the VX Design app: start, allow, poll once; the token works and only its hash is stored; a
-- second poll does not hand it out again; only the owner can disconnect it, which stops the token; a connected computer
-- claims work only from its own account's projects. Runs after worker_test.sql (reuses its users).
\set ON_ERROR_STOP on
\o /dev/null

create function pg_temp.act_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), false);
  if p_user is null then execute 'reset role'; else execute 'set role authenticated'; end if;
end;
$$;
create function pg_temp.as_service() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', false);
  execute 'set role service_role';
end;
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
create temp table v (name text primary key, val text);
grant all on v to authenticated, service_role, anon;
create function pg_temp.v(p text) returns text language sql as $$ select val from v where name = p $$;

-- Two subscribers, each with a running run.
insert into auth.users (id, email) values ('dddd0000-0000-0000-0000-0000000000d2', 'dev-b@test') on conflict do nothing;
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
insert into public.projects (id, name) values ('dedededa-0000-0000-0000-000000000001', 'Devices A');
insert into v select 'plan_a', public.create_plan_version('dedededa-0000-0000-0000-000000000001',
  '{"summary": "A", "tasks": [{"key": "a1", "title": "A one", "discipline": "documentation"}]}'::jsonb);
select public.submit_plan(pg_temp.v('plan_a')::uuid);
select public.decide_plan(pg_temp.v('plan_a')::uuid, true);
select public.authorize_run(pg_temp.v('plan_a')::uuid, 'professional', 5, 5, '{low,medium,high}', 2);
select pg_temp.act_as('dddd0000-0000-0000-0000-0000000000d2');
insert into public.projects (id, name) values ('dededede-0000-0000-0000-00000000000b', 'Devices B');
insert into v select 'plan_b', public.create_plan_version('dededede-0000-0000-0000-00000000000b',
  '{"summary": "B", "tasks": [{"key": "b1", "title": "B one", "discipline": "documentation"}]}'::jsonb);
select public.submit_plan(pg_temp.v('plan_b')::uuid);
select public.decide_plan(pg_temp.v('plan_b')::uuid, true);
select public.authorize_run(pg_temp.v('plan_b')::uuid, 'professional', 5, 5, '{low,medium,high}', 2);

-- Signed-in users and visitors cannot reach the app-side functions directly.
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select pg_temp.expect_error($$select public.worker_connect_start('x')$$, '%permission denied%');
select pg_temp.expect_error($$select public.worker_device_by_token('vxd_x')$$, '%permission denied%');
select pg_temp.expect_error($$select public.claim_next_for_account('device:x', '00000000-0000-0000-0000-00000000000a')$$, '%permission denied%');
select pg_temp.expect_error($$select * from vx_private.worker_device_tokens$$, '%permission denied%');
select pg_temp.act_as(null);
set role anon;
select pg_temp.expect_error($$select public.worker_connect_poll('vxc_x')$$, '%permission denied%');
reset role;

-- 1. The app asks; the subscriber allows it in the browser; the app's poll gets the token once.
select pg_temp.as_service();
insert into v select 'start', public.worker_connect_start('Bench PC', 'Windows 11', '1.0.0', '{"kicad": "9.0"}')::text;
select pg_temp.check((pg_temp.v('start')::jsonb->>'device_code') like 'vxc_%', 'device code');
select pg_temp.check(pg_temp.v('start')::jsonb->>'user_code' ~ '^[A-Z2-9]{4}-[A-Z2-9]{4}$', 'user code XXXX-XXXX');
select pg_temp.check(public.worker_connect_poll(pg_temp.v('start')::jsonb->>'device_code')->>'status' = 'pending', 'pending before it is allowed');
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select pg_temp.check(public.computer_connect_info(lower(replace(pg_temp.v('start')::jsonb->>'user_code', '-', '')))->>'device_name' = 'Bench PC',
  'the browser finds the request by its user code, in any case and without the dash');
select public.computer_connect_decide(pg_temp.v('start')::jsonb->>'user_code', true, 'Lab bench');
select pg_temp.expect_error(format($$select public.computer_connect_decide(%L, true)$$, pg_temp.v('start')::jsonb->>'user_code'), '%already been approved%');
select pg_temp.as_service();
insert into v select 'poll', public.worker_connect_poll(pg_temp.v('start')::jsonb->>'device_code')::text;
select pg_temp.check(pg_temp.v('poll')::jsonb->>'status' = 'approved' and (pg_temp.v('poll')::jsonb->>'device_token') like 'vxd_%', 'approved with a token');
insert into v values ('tok', pg_temp.v('poll')::jsonb->>'device_token');
select pg_temp.check(public.worker_connect_poll(pg_temp.v('start')::jsonb->>'device_code')->>'status' = 'expired', 'the token is handed out once');
select pg_temp.check((public.worker_device_by_token(pg_temp.v('tok'))).owner_id = '00000000-0000-0000-0000-00000000000a'
  and (public.worker_device_by_token(pg_temp.v('tok'))).name = 'Lab bench', 'the token finds the computer and its owner');
select pg_temp.check((public.worker_device_by_token(pg_temp.v('tok') || 'x')).id is null, 'a wrong token finds nothing');
reset role;
select pg_temp.check(not exists (select 1 from vx_private.worker_device_tokens where token_hash = pg_temp.v('tok')), 'only the hash is stored');
insert into v select 'dev', (public.worker_device_by_token(pg_temp.v('tok'))).id::text;

-- 2. The owner sees their computer; another subscriber does not, and cannot disconnect it.
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select pg_temp.check((select count(*) = 1 from public.worker_devices), 'the owner sees their computer');
do $$ begin update public.worker_devices set name = 'x', owner_id = 'dddd0000-0000-0000-0000-0000000000d2'; exception when insufficient_privilege then null; end $$;
select pg_temp.check((select name = 'Lab bench' from public.worker_devices), 'the owner cannot change it directly');
select pg_temp.act_as('dddd0000-0000-0000-0000-0000000000d2');
select pg_temp.check((select count(*) = 0 from public.worker_devices), 'others do not');
select pg_temp.expect_error(format($$select public.computer_disconnect(%L)$$, pg_temp.v('dev')), '%no such connected computer%');

-- 3. A computer claims only its own account's work (claims for account B: B's project, never A's; then nothing), and
-- never past its account's task slots (account A's are all in use by the earlier tests).
select pg_temp.as_service();
insert into v select 'claim1', (public.claim_next_for_account('device:' || pg_temp.v('dev'), 'dddd0000-0000-0000-0000-0000000000d2', 60, null)).project_id::text;
select pg_temp.check(pg_temp.v('claim1') = 'dededede-0000-0000-0000-00000000000b', 'claims from its own account''s project');
select pg_temp.check((public.claim_next_for_account('device:' || pg_temp.v('dev'), 'dddd0000-0000-0000-0000-0000000000d2', 60, null)).id is null,
  'never from another account''s project');
select pg_temp.check(public.account_quota_problem('00000000-0000-0000-0000-00000000000a', 'task') is not null
  and (public.claim_next_for_account('device:z', '00000000-0000-0000-0000-00000000000a', 60, null)).id is null, 'respects the account''s task slots');

-- 4. Disconnecting stops the token and hands its work back.
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select public.computer_disconnect(pg_temp.v('dev')::uuid);
select pg_temp.as_service();
select pg_temp.check((public.worker_device_by_token(pg_temp.v('tok'))).id is null, 'a disconnected computer''s token stops working');
reset role;
select pg_temp.check((select heartbeat_at < now() - interval '1 hour' from public.executions where worker_id = 'device:' || pg_temp.v('dev')),
  'its running work is handed back (lease expired)');

-- 5. A denied request never gets a token.
select pg_temp.as_service();
insert into v select 'start2', public.worker_connect_start('Other')::text;
select pg_temp.act_as('dddd0000-0000-0000-0000-0000000000d2');
select public.computer_connect_decide(pg_temp.v('start2')::jsonb->>'user_code', false);
select pg_temp.as_service();
select pg_temp.check(public.worker_connect_poll(pg_temp.v('start2')::jsonb->>'device_code')->>'status' = 'denied', 'denied');
reset role;

\o
-- Leave no running runs behind for the tests after this one (they count active runs per account).
delete from public.projects where id in ('dedededa-0000-0000-0000-000000000001', 'dededede-0000-0000-0000-00000000000b');
delete from public.worker_devices;
delete from auth.users where id = 'dddd0000-0000-0000-0000-0000000000d2';
\o
\echo All worker device tests passed.
