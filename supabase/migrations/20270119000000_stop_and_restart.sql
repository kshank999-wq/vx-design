-- Stop and restart: a plan request waiting for (or held by) a worker can be canceled, and "Stop everything" cancels
-- every plan request and run of a project in one go. Restarting is the existing "Start it again" on a run and
-- "Plan the way forward" / "Generate plan" on the plan page, which are free again once nothing is queued.

alter table public.plan_requests drop constraint plan_requests_status_check;
alter table public.plan_requests add constraint plan_requests_status_check
  check (status in ('queued', 'running', 'done', 'failed', 'canceled'));

-- Cancel one plan request. A worker still working on it finds it no longer held when it finishes
-- (complete_plan_request refuses), so nothing it writes is kept.
create function public.cancel_plan_request(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.plan_requests;
begin
  select * into v from public.plan_requests where id = p_id for update;
  if not found then raise exception 'plan request not found'; end if;
  perform public.need_role(v.project_id, '{owner,engineer}', 'cancel plan generation');
  if v.status not in ('queued', 'running') then return; end if;
  update public.plan_requests set status = 'canceled', error = 'canceled by user', claimed_by = null, completed_at = now() where id = p_id;
  perform public.worker_audit(v.project_id, 'plan.canceled', 'plan_request', p_id, jsonb_build_object('from', v.status));
end;
$$;

-- Stop everything on a project: cancel its plan requests and runs. Finished work is kept; running steps stop at
-- their next checkpoint (as with Cancel on a run). Returns how many of each were stopped.
create function public.stop_project_work(p_project uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_plans integer; v_runs integer;
begin
  perform public.need_role(p_project, '{owner,engineer}', 'stop work');
  with c as (
    update public.plan_requests set status = 'canceled', error = 'canceled by user (stop everything)', claimed_by = null, completed_at = now()
     where project_id = p_project and status in ('queued', 'running') returning id)
  select count(*) into v_plans from c;
  with c as (
    update public.runs set status = 'canceled', paused_at = null, finished_at = now(), stop_reason = 'canceled by user (stop everything)'
     where project_id = p_project and status in ('running', 'paused', 'pending') returning id)
  select count(*) into v_runs from c;
  perform public.worker_audit(p_project, 'project.stop_all', 'project', p_project, jsonb_build_object('plan_requests', v_plans, 'runs', v_runs));
  return jsonb_build_object('plan_requests', v_plans, 'runs', v_runs);
end;
$$;

revoke all on function public.cancel_plan_request(uuid), public.stop_project_work(uuid) from public, anon;
grant execute on function public.cancel_plan_request(uuid), public.stop_project_work(uuid) to authenticated;
