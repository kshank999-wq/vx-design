-- Build ahead: later steps start on checked results that wait for an OK; nothing is final without the owner's OK;
-- sending a result back redoes only what was built on it. Runs after worker_test.sql (reuses its users).
\set ON_ERROR_STOP on
\o /dev/null

create function pg_temp.act_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), false);
  if p_user is null then execute 'reset role'; else execute 'set role authenticated'; end if;
end;
$$;
create function pg_temp.as_worker() returns void language plpgsql as $$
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

create temp table ids (name text primary key, id uuid);
grant all on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns uuid language sql as $$ select id from ids where name = p_name $$;
create function pg_temp.task(p_key text) returns uuid language sql as
  $$ select id from public.tasks where plan_id = (select id from ids where name = 'plan') and key = p_key $$;
create function pg_temp.status(p_key text) returns text language sql as
  $$ select status::text from public.tasks where id = pg_temp.task(p_key) $$;
-- One worker step: claim, write one output, pass its checks. Returns the execution id.
create function pg_temp.work(p_worker text, p_expect text, p_finish boolean default true) returns uuid language plpgsql as $$
declare
  e public.executions;
  k text;
  a uuid;
begin
  e := public.claim_next_task(p_worker, pg_temp.id('run'), 60);
  select key into k from public.tasks where id = e.task_id;
  if e.id is null or k is distinct from p_expect then raise exception 'expected % to be claimed, got %', p_expect, coalesce(k, 'nothing'); end if;
  a := public.acquire_artifact_lock(e.id, p_worker, k || '/brief', 'report');
  perform public.add_scratch_version(e.id, p_worker, a, 'bdbdbdbd-0000-0000-0000-000000000001/artifacts/' || k || '/' || e.attempt,
    lpad(to_hex(e.attempt), 64, k), 10, 'text/markdown', 'vx-brief', '0.1');
  if p_finish then
    perform public.begin_validation(e.id, p_worker);
    perform public.complete_execution(e.id, p_worker,
      '[{"kind":"acceptance_test","result":"pass","evidence_category":"unverified_assumption","summary":"ok"}]', 'done');
  end if;
  return e.id;
end;
$$;

-- Plan: a (needs sign-off) -> b (no sign-off of its own) -> c (needs sign-off); b -> rfq (quote request to suppliers).
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
insert into public.projects (id, name) values ('bdbdbdbd-0000-0000-0000-000000000001', 'Build ahead test');
insert into ids select 'plan', public.create_plan_version('bdbdbdbd-0000-0000-0000-000000000001', $json${
  "summary": "Build ahead plan",
  "tasks": [
    {"key": "a", "title": "Architecture", "discipline": "documentation", "approval_required": true, "approval_reason": "choice of processor"},
    {"key": "b", "title": "Power budget", "discipline": "documentation", "upstream_keys": ["a"]},
    {"key": "c", "title": "Board notes", "discipline": "documentation", "upstream_keys": ["b"], "approval_required": true, "approval_reason": "own review"},
    {"key": "rfq", "title": "RFQ package", "discipline": "manufacturing", "upstream_keys": ["b"]}
  ]}$json$::jsonb);
select public.submit_plan(pg_temp.id('plan'));
select public.decide_plan(pg_temp.id('plan'), true);
insert into ids select 'run', public.authorize_run(pg_temp.id('plan'), 'professional', 5, 5, '{low,medium,high}', 2);

-- 1. a finishes and waits for its OK; b starts on a's checked result.
select pg_temp.as_worker();
select pg_temp.work('w1', 'a');
select pg_temp.check(pg_temp.status('a') = 'awaiting_approval', 'a waits for its OK');
select pg_temp.check((select count(*) = 1 and bool_and(status = 'scratch') from public.task_usable_outputs(array[pg_temp.task('a')])),
  'a''s checked (unapproved) output is usable by later steps');
select pg_temp.work('w1', 'b');
select pg_temp.check(pg_temp.status('b') = 'awaiting_approval', 'b is never final on its own while a waits');
select pg_temp.check((select built_ahead and reason like '%built ahead on "Architecture"%' from public.approvals
                       where task_id = pg_temp.task('b') and status = 'pending'), 'b says what it was built on');
select pg_temp.check((select count(*) = 0 from public.artifact_versions where produced_by_task_id = pg_temp.task('b') and status = 'committed'),
  'nothing of b is committed');

-- 2. The quote request waits for approved results; c starts and is still running when a is sent back.
insert into ids select 'ec', pg_temp.work('w2', 'c', false);
select pg_temp.check((select (public.claim_next_task('w3', pg_temp.id('run'), 60)).id is null), 'rfq does not build ahead');
select pg_temp.check(public.heartbeat_execution(pg_temp.id('ec'), 'w2') = 'continue', 'c keeps going');

-- 3. Approval order: b cannot be approved before a.
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select pg_temp.expect_error($$select public.decide_task(pg_temp.task('b'), true)$$, '%Give your OK to "Architecture" first%');

-- 4. Sending a back redoes only what was built on it.
select public.decide_task(pg_temp.task('a'), false, 'Use the other processor');
select pg_temp.check(pg_temp.status('a') = 'ready', 'a goes back for rework');
select pg_temp.check(pg_temp.status('b') = 'ready', 'b is queued again');
select pg_temp.check((select status = 'withdrawn' from public.approvals where task_id = pg_temp.task('b') order by requested_at desc limit 1),
  'b''s waiting result is withdrawn');
select pg_temp.check((select retry_base = attempts and not redo_pending from public.tasks where id = pg_temp.task('b')), 'b gets a fresh allowance');
select pg_temp.check((select redo_pending from public.tasks where id = pg_temp.task('c')), 'running c is told to redo');
select pg_temp.as_worker();
select pg_temp.check(public.heartbeat_execution(pg_temp.id('ec'), 'w2') = 'redo', 'c''s worker hears "redo"');
select public.yield_execution(pg_temp.id('ec'), 'w2', 'an earlier step was sent back, so this starts again with its new result');
select pg_temp.check(pg_temp.status('c') = 'ready', 'c queued again');
select pg_temp.check((select status = 'canceled' from public.executions where id = pg_temp.id('ec')), 'c''s old attempt is not resumed');
select pg_temp.check((select count(*) = 0 from public.task_usable_outputs(array[pg_temp.task('a')])), 'a has nothing usable while reworked');

-- 5. Rework a; b and c build ahead again. Meanwhile the run had stopped, waiting for the owner.
select pg_temp.work('w1', 'a');
select pg_temp.work('w1', 'b');
select pg_temp.work('w2', 'c');
select pg_temp.check((select not built_ahead and reason like 'own review; built ahead on "Power budget"%' from public.approvals
                       where task_id = pg_temp.task('c') and status = 'pending'), 'c needs its own review too');
select pg_temp.act_as(null);
update public.runs set status = 'stopped', stop_reason = 'Nothing more can run without your input.', finished_at = now()
 where id = pg_temp.id('run');

-- 6. One OK on a: b (which only waited because it was built ahead) is approved with it; c keeps its own review.
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select public.decide_task(pg_temp.task('a'), true, 'Good');
select pg_temp.check(pg_temp.status('a') = 'complete' and pg_temp.status('b') = 'complete', 'a and b are final');
select pg_temp.check((select count(*) = 1 from public.artifact_versions where produced_by_task_id = pg_temp.task('b') and status = 'committed'),
  'b''s result is committed');
select pg_temp.check(pg_temp.status('c') = 'awaiting_approval', 'c still waits for its own review');
select pg_temp.check((select status = 'running' and stop_reason is null from public.runs where id = pg_temp.id('run')),
  'the run that was waiting for the owner continues');
select public.decide_task(pg_temp.task('c'), true, 'Fine');
select pg_temp.check(pg_temp.status('c') = 'complete', 'c approved once b is final');

-- 7. Now the quote request starts, on approved results only.
select pg_temp.as_worker();
insert into ids select 'erfq', (public.claim_next_task('w3', pg_temp.id('run'), 60)).id;
select pg_temp.check((select e.task_id = pg_temp.task('rfq') from public.executions e where e.id = pg_temp.id('erfq')),
  'rfq starts once what it needs is approved');

-- 8. A run the owner stopped is not restarted by a decision.
select pg_temp.act_as(null);
update public.runs set status = 'stopped', stop_reason = 'Stopped by the owner.' where id = pg_temp.id('run');
select pg_temp.check(public.resume_waiting_run(pg_temp.id('plan')) is null, 'owner-stopped run stays stopped');

\o
\echo All build-ahead tests passed.
