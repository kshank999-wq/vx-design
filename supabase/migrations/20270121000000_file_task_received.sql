-- An uploaded file ticks its To do item and names the file; the owner closes the item with Done.
alter table public.owner_file_tasks add column if not exists received_at timestamptz;
alter table public.owner_file_tasks add column if not exists received_file text;

create or replace function public.refresh_owner_file_tasks(p_project uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer := 0; bom uuid;
begin
  if not public.has_project_role(p_project, '{owner,engineer}') then raise exception 'not permitted' using errcode = '42501'; end if;
  -- Tick items whose file is here now (a file attached to a part with that part number, of the right kind). They stay open,
  -- ticked and showing the file, until the owner closes them with Done.
  update public.owner_file_tasks f set received_at = r.created_at, received_file = r.filename
    from (select distinct on (lower(p.mpn), r.kind) lower(p.mpn) as mpn, r.kind, r.filename, r.created_at
            from public.project_references r join public.project_parts p on p.id = r.part_id
           where r.project_id = p_project order by lower(p.mpn), r.kind, r.created_at desc) r
   where f.project_id = p_project and f.status = 'open' and f.received_at is null and f.mpn is not null and r.mpn = lower(f.mpn)
     and ((f.kind = '3d_model' and r.kind = 'model_3d') or (f.kind = 'datasheet' and r.kind = 'datasheet') or (f.kind not in ('3d_model', 'datasheet')));
  select bom_version_id into bom from public.project_bom_parts where project_id = p_project order by loaded_at desc limit 1;
  if bom is null then return 0; end if;
  insert into public.owner_file_tasks (project_id, kind, mpn, manufacturer, title, why, where_to_look)
  select p_project, '3d_model', b.mpn, b.manufacturer,
         format('Get the 3D model (STEP file) for %s%s', b.mpn, coalesce(' by ' || b.manufacturer, '')),
         format('Used by %s on the board: with its real shape the casing and fit checks are exact.', array_to_string(b.refs[1:4], ', ')),
         'The manufacturer''s product page for this part number, usually under Downloads, CAD or 3D model (STEP).'
    from public.project_bom_parts b
   where b.project_id = p_project and b.bom_version_id = bom
     and exists (select 1 from unnest(b.refs) r where r ~ '^(J|U|Y|X|SW|DS|BT|M|LCD|MOD|P|CN)[0-9]')
     and not exists (select 1 from public.part_models m where m.part_id = b.part_id and m.status in ('verified', 'checked'))
     and not exists (select 1 from public.project_references r join public.project_parts p on p.id = r.part_id
                      where r.project_id = p_project and lower(p.mpn) = lower(b.mpn) and r.kind = 'model_3d')
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.refresh_owner_file_tasks(uuid) from public, anon;
grant execute on function public.refresh_owner_file_tasks(uuid) to authenticated;
