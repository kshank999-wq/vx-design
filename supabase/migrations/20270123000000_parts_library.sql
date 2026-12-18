-- The VX Design parts library (owner decision 18 Dec 2026): datasheets, 3D models, drawings and KiCad symbols/footprints
-- that a project attaches to a part are shared with every VX Design user, so a part's files are uploaded once.
-- A file marked NDA stays in its project only. Other users see the part number, the maker, the file and its date, never
-- which project or person it came from.

alter table public.project_references add column if not exists nda boolean not null default false;
-- Files uploaded before the library existed were uploaded without that promise: they stay private until shared.
do $$ begin
  if not exists (select 1 from public.project_references where nda) then update public.project_references set nda = true; end if;
end $$;

-- A project file that is in the library: attached to a part, a part-file kind, not under NDA.
create or replace function public.is_library_file(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.project_references r
                  where r.storage_path = p_name and r.part_id is not null and not r.nda
                    and (r.kind in ('datasheet', 'model_3d', 'drawing') or (r.kind = 'other' and r.filename ~* '\.(kicad_sym|kicad_mod)$')));
$$;
revoke all on function public.is_library_file(text) from public, anon;
grant execute on function public.is_library_file(text) to authenticated;

do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    drop policy if exists "everyone reads parts library files" on storage.objects;
    create policy "everyone reads parts library files" on storage.objects for select to authenticated
      using (bucket_id = 'project-files' and public.is_library_file(name));
  end if;
end;
$$;

-- The library: one row per distinct file (the newest copy), searchable by part number, maker or file name. p_exclude
-- leaves out one project's own files (the To do page offers files from elsewhere).
create or replace function public.parts_library(p_query text default null, p_exclude uuid default null, p_limit integer default 300)
returns table (id uuid, mpn text, manufacturer text, kind text, filename text, size_bytes bigint, added_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select x.id, x.mpn, x.manufacturer, x.kind, x.filename, x.size_bytes, x.created_at
    from (select distinct on (r.sha256) r.id, p.mpn, p.manufacturer, r.kind, r.filename, r.size_bytes, r.created_at
            from public.project_references r join public.project_parts p on p.id = r.part_id
           where not r.nda and (r.kind in ('datasheet', 'model_3d', 'drawing') or (r.kind = 'other' and r.filename ~* '\.(kicad_sym|kicad_mod)$'))
             and (p_exclude is null or r.project_id <> p_exclude)
             and (coalesce(trim(p_query), '') = '' or p.mpn ilike '%' || trim(p_query) || '%' or p.manufacturer ilike '%' || trim(p_query) || '%'
                  or r.filename ilike '%' || trim(p_query) || '%')
           order by r.sha256, r.created_at desc) x
   where auth.uid() is not null
   order by x.mpn, x.kind, x.created_at desc
   limit least(greatest(coalesce(p_limit, 300), 1), 2000);
$$;
revoke all on function public.parts_library(text, uuid, integer) from public, anon;
grant execute on function public.parts_library(text, uuid, integer) to authenticated;

-- Where a library file is stored, for downloading or copying it (only while it is in the library).
create or replace function public.library_file(p_id uuid) returns table (storage_path text, filename text, mime_type text, kind text, sha256 text, size_bytes bigint)
language sql stable security definer set search_path = '' as $$
  select r.storage_path, r.filename, r.mime_type, r.kind, r.sha256, r.size_bytes from public.project_references r
   where r.id = p_id and auth.uid() is not null and public.is_library_file(r.storage_path);
$$;
revoke all on function public.library_file(uuid) from public, anon;
grant execute on function public.library_file(uuid) to authenticated;

-- Mark a project file NDA (kept in the project) or share it in the library. Owners and engineers of the project.
create or replace function public.set_reference_nda(p_id uuid, p_nda boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_project uuid;
begin
  select project_id into v_project from public.project_references where id = p_id;
  if v_project is null then raise exception 'file not found'; end if;
  if not public.has_project_role(v_project, '{owner,engineer}') then raise exception 'only owners and engineers can change this' using errcode = '42501'; end if;
  update public.project_references set nda = coalesce(p_nda, true) where id = p_id;
end;
$$;
revoke all on function public.set_reference_nda(uuid, boolean) from public, anon;
grant execute on function public.set_reference_nda(uuid, boolean) to authenticated;
