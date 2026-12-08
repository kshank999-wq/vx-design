-- Build ahead: the design keeps going while results wait for the owner's OK.
--
-- * A step may start once every step it depends on is done OR has a result that passed every VX Design check and is
--   only waiting for the owner's OK (complete_execution never lets a failing check reach awaiting_approval).
-- * Nothing built that way becomes final on its own: it always stops for the owner's OK, and that OK can only be
--   given once the earlier steps it was built on are approved. A step that only stopped because it was built ahead
--   (it would not otherwise need review) is approved together with the earlier step, when that step is approved.
-- * Sending a result back redoes only the steps built on it: waiting results are withdrawn, steps in progress stop at
--   their next checkpoint and start again, and finished-but-failed ones are queued again.
-- * Approving or sending back continues a run that had stopped only because it was waiting for the owner.

alter table public.tasks add column redo_pending boolean not null default false;
comment on column public.tasks.redo_pending is
  'An earlier step this one was built on was sent back: stop at the next checkpoint and start again with its new result.';
alter table public.approvals add column built_ahead boolean not null default false;
comment on column public.approvals.built_ahead is
  'The step stopped for an OK only because it was built on results still waiting for one; approved with them.';

-- Does this upstream step count as "usable" for steps after it?
create function public.upstream_usable(p_up public.tasks) returns boolean
language sql stable as $$
  select p_up.status = 'complete' or (p_up.status = 'awaiting_approval' and not p_up.redo_pending);
$$;

-- Steps that send work outside (quote requests to suppliers) only start on approved results: releases hold committed
-- files only. Same words the worker uses to recognise an RFQ step.
create function public.needs_approved_inputs(p_task public.tasks) returns boolean
language sql immutable as $$
  select p_task.discipline = 'manufacturing'
     and (p_task.key || ' ' || p_task.title) ~* '\m(rfq|quotes?|quotations?|vendors?|suppliers?|contracts?|sourcing package|tender)\M';
$$;

create or replace function public.task_claimable(p_task public.tasks, p_run public.runs) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_task.status = 'ready'
     and not p_task.redo_pending
     and public.task_in_run_scope(p_task, p_run)
     and p_task.attempts - p_task.retry_base
         + case when (public.resumable_execution(p_task)).id is null then 1 else 0 end
         <= least(p_run.max_retries_per_task + 1, p_task.max_attempts)
     and not exists (
       select 1 from public.task_dependencies d
       join public.tasks up on up.id = d.depends_on_task_id
       where d.task_id = p_task.id
         and not (up.status = 'complete' or (public.upstream_usable(up) and not public.needs_approved_inputs(p_task))))
     and (not (select pr.stage_gates from public.projects pr where pr.id = p_task.project_id)
          or public.stage_unlocked(p_task.project_id, p_task.stage));
$$;

-- The steps this one depends on that are not approved yet (titles, in plan order).
create function public.unapproved_upstream(p_task uuid) returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(up.title order by up.position), '{}')
    from public.task_dependencies d join public.tasks up on up.id = d.depends_on_task_id
   where d.task_id = p_task and up.status <> 'complete';
$$;

-- What later steps read from these steps: committed outputs of finished steps, and the newest checked version of each
-- output of steps waiting for an OK (current attempt only). One row per step and output, newest first.
create function public.task_usable_outputs(p_tasks uuid[])
returns table (task_id uuid, version_id uuid, artifact_id uuid, version integer, status public.artifact_version_status,
               storage_path text, content_type text, tool_config jsonb, name text, kind public.artifact_kind)
language sql stable security definer set search_path = '' as $$
  with candidates as (
    select ta.task_id, v.id, v.artifact_id, v.version, v.status, v.storage_path, v.content_type, v.tool_config,
           a.name, a.kind, 0 as pref
      from public.task_artifacts ta
      join public.artifact_versions v on v.id = ta.artifact_version_id
      join public.artifacts a on a.id = v.artifact_id
     where ta.task_id = any (p_tasks) and ta.role = 'output' and v.status = 'committed'
    union all
    select t.id, v.id, v.artifact_id, v.version, v.status, v.storage_path, v.content_type, v.tool_config,
           a.name, a.kind, 1 as pref
      from public.tasks t
      join public.artifact_versions v on v.produced_by_task_id = t.id
      join public.artifacts a on a.id = v.artifact_id
     where t.id = any (p_tasks) and t.status = 'awaiting_approval' and not t.redo_pending
       and v.status = 'scratch' and v.validated_at is not null
       and v.produced_by_execution_id = any (public.attempt_execution_ids(t.id, t.attempts))
  )
  select task_id, id, artifact_id, version, status, storage_path, content_type, tool_config, name, kind
    from (select distinct on (task_id, artifact_id) * from candidates
           order by task_id, artifact_id, pref desc, version desc) best
   order by task_id, version desc;
$$;
revoke all on function public.task_usable_outputs(uuid[]) from public, anon;
revoke all on function public.task_usable_outputs(uuid[]) from authenticated;
grant execute on function public.task_usable_outputs(uuid[]) to service_role;

-- A step whose earlier step was sent back: once it is no longer running, it is queued again from scratch (its old
-- interrupted attempt is not resumed, since it was built on the old result).
create function public.redo_task_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.redo_pending and new.status in ('ready', 'failed', 'blocked') then
    new.status := 'ready';
    new.retry_base := new.attempts;
    new.interruptions := 0;
    new.blocker_reason := null;
    new.redo_pending := false;
    update public.executions set status = 'canceled',
           error = coalesce(error || '; ', '') || 'an earlier step was sent back, so this starts again'
     where task_id = new.id and status = 'interrupted';
  end if;
  return new;
end;
$$;
create trigger tasks_redo_guard before update on public.tasks
  for each row execute function public.redo_task_guard();

-- Redo everything built on this step (transitively). Returns how many steps were affected.
create function public.redo_downstream(p_task uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_ids uuid[];
  v_n integer := 0;
begin
  with recursive down as (
    select d.task_id as id from public.task_dependencies d where d.depends_on_task_id = p_task
    union
    select d.task_id from public.task_dependencies d join down on d.depends_on_task_id = down.id
  ) select coalesce(array_agg(id), '{}') into v_ids from down;

  update public.approvals set status = 'withdrawn', responded_by = auth.uid(), responded_at = now(),
         response_note = 'Withdrawn: an earlier step it was built on was sent back, so it is redone.'
   where task_id = any (v_ids) and status = 'pending';
  -- Waiting, failed, blocked or queued: queued again now (the guard above resets them).
  update public.tasks set redo_pending = true, status = 'ready'
   where id = any (v_ids) and status in ('awaiting_approval', 'failed', 'blocked', 'ready');
  get diagnostics v_n = row_count;
  -- In progress: stops at its next checkpoint (heartbeat says "redo"), then the guard queues it again.
  update public.tasks set redo_pending = true where id = any (v_ids) and status in ('running', 'validating');
  return v_n + (select count(*) from public.tasks where id = any (v_ids) and redo_pending);
end;
$$;

-- Steps that stopped only because they were built ahead, now that what they were built on is approved.
create function public.settle_built_ahead(p_plan uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  t record;
  v_n integer := 0;
  v_more boolean := true;
begin
  while v_more loop
    v_more := false;
    for t in select tk.id, tk.attempts, tk.project_id from public.tasks tk
               where tk.plan_id = p_plan and tk.status = 'awaiting_approval' and not tk.redo_pending
                 and cardinality(public.unapproved_upstream(tk.id)) = 0
                 and exists (select 1 from public.approvals a where a.task_id = tk.id and a.status = 'pending' and a.built_ahead)
                 and not exists (select 1 from public.approvals a where a.task_id = tk.id and a.status = 'pending' and not a.built_ahead)
               order by tk.position loop
      update public.approvals set status = 'approved', responded_by = auth.uid(), responded_at = now(),
             response_note = 'Approved with the earlier step it was built on (it needed no separate review).'
       where task_id = t.id and status = 'pending';
      perform public.commit_task_outputs(t.id, t.attempts);
      update public.tasks set status = 'complete' where id = t.id;
      perform public.worker_audit(t.project_id, 'task.approved', 'task', t.id, jsonb_build_object('built_ahead', true));
      v_n := v_n + 1;
      v_more := true;
    end loop;
  end loop;
  return v_n;
end;
$$;

-- Continue the plan's run that stopped only because it was waiting for the owner (not one the owner stopped).
create function public.resume_waiting_run(p_plan uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  r public.runs;
begin
  if exists (select 1 from public.runs where plan_id = p_plan and status in ('pending', 'running', 'paused')) then return null; end if;
  if (select status from public.plans where id = p_plan) <> 'approved' then return null; end if;
  select * into r from public.runs where plan_id = p_plan order by created_at desc limit 1 for update;
  if r.id is null or r.status <> 'stopped'
     or not (coalesce(r.stop_reason, '') like 'Nothing more can run%' or coalesce(r.stop_reason, '') ~ '^Waiting for S\d sign-off') then
    return null;
  end if;
  update public.runs set status = 'running', stop_reason = null, finished_at = null, report = null, paused_at = null where id = r.id;
  perform public.worker_audit(r.project_id, 'run.continued', 'run', r.id, jsonb_build_object('reason', 'owner decision'));
  return r.id;
end;
$$;

create or replace function public.decide_task(p_task_id uuid, p_approve boolean, p_note text default null) returns public.task_status
language plpgsql security definer set search_path = '' as $$
declare
  v_task public.tasks;
  v_committed integer;
  v_waiting text[];
  v_redone integer := 0;
begin
  select * into v_task from public.tasks where id = p_task_id for update;
  if not found or not public.has_project_role(v_task.project_id, '{owner,reviewer,client}') then
    raise exception 'task not found or not permitted';
  end if;
  if v_task.status <> 'awaiting_approval' then
    raise exception 'task is %, not awaiting approval', v_task.status;
  end if;
  if not p_approve and coalesce(btrim(p_note), '') = '' then
    raise exception 'say what needs to change when returning a task';
  end if;
  v_waiting := public.unapproved_upstream(p_task_id);
  if p_approve and cardinality(v_waiting) > 0 then
    raise exception 'Give your OK to "%" first: this result was built on it.', array_to_string(v_waiting, '", "');
  end if;

  update public.approvals
     set status = case when p_approve then 'approved' else 'rejected' end::public.approval_status,
         responded_by = auth.uid(), responded_at = now(), response_note = p_note
   where task_id = p_task_id and status = 'pending';

  if p_approve then
    v_committed := public.commit_task_outputs(p_task_id, v_task.attempts);
    update public.tasks set status = 'complete' where id = p_task_id;
    perform public.settle_built_ahead(v_task.plan_id);
  else
    -- Rework: the reviewer's note is passed to the next attempt; it gets a fresh retry allowance. What was built on it
    -- is redone with the new result.
    update public.tasks set status = 'ready', retry_base = attempts, interruptions = 0 where id = p_task_id;
    v_redone := public.redo_downstream(p_task_id);
  end if;
  perform public.worker_audit(v_task.project_id, case when p_approve then 'task.approved' else 'task.returned' end,
                              'task', p_task_id, jsonb_build_object('note', p_note, 'committed_versions', v_committed, 'redone', v_redone));
  perform public.resume_waiting_run(v_task.plan_id);
  return case when p_approve then 'complete' else 'ready' end::public.task_status;
end;
$$;

-- Approve every waiting result of a plan, earlier steps first (overnight continue). Returns how many.
create function public.approve_waiting_in_order(p_plan uuid, p_note text) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  t record;
  v_n integer := 0;
  v_more boolean := true;
begin
  while v_more loop
    v_more := false;
    for t in select id from public.tasks where plan_id = p_plan and status = 'awaiting_approval'
               and cardinality(public.unapproved_upstream(id)) = 0 order by position loop
      if (select status from public.tasks where id = t.id) = 'awaiting_approval' then
        perform public.decide_task(t.id, true, p_note);
        v_n := v_n + 1;
        v_more := true;
      end if;
    end loop;
  end loop;
  return v_n;
end;
$$;

create or replace function public.continue_run(p_run uuid, p_ai numeric, p_auto_approve boolean,
                                    p_retry_failed boolean default true, p_include_critical boolean default false,
                                    p_compute numeric default null) returns text
language plpgsql security definer set search_path = '' as $$
declare
  r public.runs;
  n integer := 0;
  v_retried integer := 0;
begin
  select * into r from public.runs where id = p_run for update;
  if r.id is null or not public.has_project_role(r.project_id, '{owner,engineer}') then raise exception 'run not found or not permitted'; end if;
  if r.status in ('canceled', 'failed') then raise exception 'a % run cannot be continued: start a new one', r.status; end if;
  if exists (select 1 from public.runs o where o.plan_id = r.plan_id and o.id <> r.id and o.status in ('pending', 'running', 'paused')) then
    raise exception 'another run of this plan is active';
  end if;
  if (select status from public.plans where id = r.plan_id) <> 'approved' then raise exception 'the plan is no longer the approved baseline'; end if;
  if p_include_critical and not public.has_project_role(r.project_id, '{owner}') then
    raise exception 'only the project owner can authorize critical-risk tasks';
  end if;
  if p_auto_approve then
    n := public.approve_waiting_in_order(r.plan_id, 'Approved: every VX Design check passed (continued as an overnight run).');
  end if;
  if coalesce(p_retry_failed, true) then
    -- The status trigger gives each a fresh retry allowance and clears the blocker.
    -- Failed steps, and steps blocked only because their worker kept being stopped (updates, restarts).
    update public.tasks set status = 'ready' where plan_id = r.plan_id
       and deferred_at is null
       and (status = 'failed' or (status = 'blocked' and blocker_reason like 'interrupted %'));
    get diagnostics v_retried = row_count;
  end if;
  -- decide_task may already have set it going again; this sets the run's limits either way.
  update public.runs set status = 'running', stop_reason = null, finished_at = null, report = null, paused_at = null,
         max_ai_spend_usd = greatest(max_ai_spend_usd, coalesce(p_ai, 0)),
         max_compute_spend_usd = greatest(max_compute_spend_usd, coalesce(p_compute, 0)),
         allowed_risk_levels = case when p_include_critical and not ('critical' = any (allowed_risk_levels))
                                    then allowed_risk_levels || 'critical'::public.risk_level else allowed_risk_levels end,
         stop_conditions = stop_conditions || jsonb_build_object('auto_approve', coalesce(p_auto_approve, false)),
         started_by = case when p_auto_approve then auth.uid() else started_by end
   where id = r.id;
  insert into public.audit_events (project_id, actor_id, actor_type, event_type, entity_type, entity_id, payload)
  values (r.project_id, auth.uid(), 'user', 'run.continued', 'run', r.id,
          jsonb_build_object('ai_usd', greatest(r.max_ai_spend_usd, coalesce(p_ai, 0)), 'auto_approve', p_auto_approve, 'approved_waiting', n,
                             'retried_failed', v_retried, 'include_critical', coalesce(p_include_critical, false)));
  return format('%s', n);
end;
$$;

-- "redo" tells a running step that an earlier step it was built on was sent back.
create or replace function public.heartbeat_execution(p_execution_id uuid, p_worker_id text, p_checkpoint jsonb default null)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_exec public.executions;
  v_run_status public.run_status;
begin
  update public.executions
     set heartbeat_at = now(),
         checkpoint = coalesce(p_checkpoint, checkpoint),
         checkpoint_seq = checkpoint_seq + case when p_checkpoint is null then 0 else 1 end
   where id = p_execution_id and status = 'running' and worker_id = p_worker_id
  returning * into v_exec;
  if not found then
    return 'lost';
  end if;
  if (select redo_pending from public.tasks where id = v_exec.task_id) then return 'redo'; end if;
  select status into v_run_status from public.runs where id = v_exec.run_id;
  return case when v_run_status = 'running' then 'continue' else 'yield' end;
end;
$$;

create or replace function public.complete_execution(p_execution_id uuid, p_worker_id text, p_validations jsonb,
                                          p_summary text default null, p_review_reason text default null)
returns public.task_status
language plpgsql security definer set search_path = '' as $$
declare
  v_exec public.executions := public.held_execution(p_execution_id, p_worker_id);
  v_task public.tasks;
  v_run  public.runs;
  v_v jsonb;
  v_gate text;
  v_status public.task_status;
  v_committed integer := 0;
  v_waiting text[];
  v_built_ahead boolean := false;
begin
  select * into v_task from public.tasks where id = v_exec.task_id for update;
  if v_task.status <> 'validating' then
    raise exception 'task % is %, expected validating', v_task.id, v_task.status;
  end if;
  select * into v_run from public.runs where id = v_exec.run_id;

  -- An earlier step was sent back while this ran: the result is built on the old one, so start again.
  if v_task.redo_pending then
    update public.executions set status = 'canceled', finished_at = now(), summary = p_summary,
           error = 'an earlier step was sent back, so this starts again with its new result' where id = v_exec.id;
    update public.tasks set status = 'ready', assigned_worker = null where id = v_task.id;
    perform public.release_locks(v_exec.id);
    perform public.worker_audit(v_exec.project_id, 'execution.redone', 'execution', v_exec.id, '{}'::jsonb);
    return 'ready';
  end if;

  for v_v in select * from jsonb_array_elements(coalesce(p_validations, '[]'::jsonb)) loop
    if v_v ->> 'result' in ('fail', 'error') then
      raise exception 'complete_execution called with a failing validation (%); use fail_execution', v_v ->> 'summary';
    end if;
    insert into public.validations (project_id, task_id, execution_id, artifact_version_id, kind, result,
                                    evidence_category, summary, details, tool_name, tool_version)
    values (v_exec.project_id, v_task.id, v_exec.id, (v_v ->> 'artifact_version_id')::uuid,
            (v_v ->> 'kind')::public.validation_kind, (v_v ->> 'result')::public.validation_result,
            (v_v ->> 'evidence_category')::public.evidence_category, v_v ->> 'summary',
            coalesce(v_v -> 'details', '{}'::jsonb), v_v ->> 'tool_name', v_v ->> 'tool_version');
  end loop;

  update public.artifact_versions set validated_at = now()
   where produced_by_task_id = v_task.id and status = 'scratch' and validated_at is null
     and produced_by_execution_id = any (public.attempt_execution_ids(v_task.id, v_exec.attempt));

  -- Sign-off: the plan's approval policy always applies; Guided mode also gates design disciplines.
  v_gate := case
    when p_review_reason is not null then p_review_reason
    when coalesce((v_task.approval_policy ->> 'required')::boolean, false)
      then coalesce(v_task.approval_policy ->> 'reason', 'approval required by the plan')
    when v_run.mode = 'guided' and v_task.discipline in
         ('architecture', 'components', 'schematic', 'pcb_layout', 'power', 'mechanical', 'enclosure')
      then format('Guided mode: %s results need your review', v_task.discipline)
  end;

  -- Built ahead on results still waiting for an OK: never final on its own.
  v_waiting := public.unapproved_upstream(v_task.id);
  if cardinality(v_waiting) > 0 then
    v_built_ahead := v_gate is null;
    v_gate := coalesce(v_gate || '; ', '') || format('built ahead on "%s", which still waits for your OK', array_to_string(v_waiting, '", "'));
  end if;

  -- Overnight runs (stop_conditions.auto_approve): a result that would stop for sign-off is approved on the run's
  -- authority instead, because it completed with every check passing (failing checks never reach this function).
  -- The approval is recorded with what it would have asked, so it can be read and reversed later.
  if v_gate is not null and cardinality(v_waiting) = 0
     and coalesce((v_run.stop_conditions ->> 'auto_approve')::boolean, false) and v_run.started_by is not null then
    insert into public.approvals (project_id, task_id, reason, requested_by, status, responded_by, responded_at, response_note)
    values (v_exec.project_id, v_task.id, v_gate, null, 'approved', v_run.started_by, now(),
            'Approved automatically: every VX Design check passed (overnight run; the run''s owner authorized this).');
    v_gate := null;
  end if;

  if v_gate is not null then
    update public.tasks set status = 'awaiting_approval', assigned_worker = null where id = v_task.id;
    insert into public.approvals (project_id, task_id, reason, requested_by, built_ahead)
    values (v_exec.project_id, v_task.id, v_gate, null, v_built_ahead);
    v_status := 'awaiting_approval';
  else
    v_committed := public.commit_task_outputs(v_task.id, v_exec.attempt);
    update public.tasks set status = 'complete', assigned_worker = null where id = v_task.id;
    v_status := 'complete';
  end if;

  update public.executions set status = 'succeeded', finished_at = now(), summary = p_summary where id = v_exec.id;
  perform public.release_locks(v_exec.id);
  perform public.worker_audit(v_exec.project_id, 'execution.succeeded', 'execution', v_exec.id,
                              jsonb_build_object('task_status', v_status, 'committed_versions', v_committed, 'gate', v_gate,
                                                 'built_ahead', cardinality(v_waiting) > 0));
  return v_status;
end;
$$;

revoke all on function public.redo_task_guard(), public.upstream_usable(public.tasks), public.needs_approved_inputs(public.tasks), public.unapproved_upstream(uuid), public.redo_downstream(uuid),
  public.settle_built_ahead(uuid), public.resume_waiting_run(uuid), public.approve_waiting_in_order(uuid, text) from public, anon, authenticated;
grant execute on function public.unapproved_upstream(uuid) to service_role;
