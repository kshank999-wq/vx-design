-- Plan addenda: when the design stalls, a new plan version is written from where it stands (finished work kept, every
-- hold-up given a solution). It is stored like any version (version 13 after 12, so ordering and approval are unchanged)
-- but labelled as an addendum to the plan it continues: 12B, then 12C. The generator records which version it continues
-- (generator.addendum.of_version); the label is set here, so web-made and worker-made addenda are labelled the same way.

alter table public.plans add column if not exists label text;
comment on column public.plans.label is
  'Shown instead of the version number when set: an addendum to version N is labelled NB, NC, ... (null for ordinary versions).';

create or replace function public.plan_addendum_label() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_base integer;
  v_n integer;
begin
  if new.label is not null or jsonb_typeof(new.generator -> 'addendum') <> 'object' then return new; end if;
  v_base := (new.generator -> 'addendum' ->> 'of_version')::integer;
  if v_base is null then return new; end if;
  -- B for the first addendum to a version, then C, D, ... (the version itself counts as A).
  select count(*) into v_n from public.plans where project_id = new.project_id and label ~ ('^' || v_base || '[B-Z]$');
  new.label := v_base || chr(ascii('B') + least(v_n, 24));
  return new;
end;
$$;
revoke all on function public.plan_addendum_label() from public, anon, authenticated;

drop trigger if exists plans_addendum_label on public.plans;
create trigger plans_addendum_label before insert on public.plans
  for each row execute function public.plan_addendum_label();
