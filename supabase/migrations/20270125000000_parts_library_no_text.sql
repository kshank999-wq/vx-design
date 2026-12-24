-- Plain-text notes that come inside part download packages (part_info.txt and the like) are not datasheets: kept out of the parts library.
create or replace function public.is_library_file(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.project_references r
                  where r.storage_path = p_name and r.part_id is not null and not r.nda
                    and (r.kind in ('datasheet', 'model_3d', 'drawing') or (r.kind = 'other' and r.filename ~* '\.(kicad_sym|kicad_mod)$'))
                    and r.filename !~* '\.(txt|md)$');
$$;
create or replace function public.parts_library(p_query text default null, p_exclude uuid default null, p_limit integer default 300)
returns table (id uuid, mpn text, manufacturer text, kind text, filename text, size_bytes bigint, added_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select x.id, x.mpn, x.manufacturer, x.kind, x.filename, x.size_bytes, x.created_at
    from (select distinct on (r.sha256) r.id, p.mpn, p.manufacturer, r.kind, r.filename, r.size_bytes, r.created_at
            from public.project_references r join public.project_parts p on p.id = r.part_id
           where not r.nda and (r.kind in ('datasheet', 'model_3d', 'drawing') or (r.kind = 'other' and r.filename ~* '\.(kicad_sym|kicad_mod)$'))
                    and r.filename !~* '\.(txt|md)$'
             and (p_exclude is null or r.project_id <> p_exclude)
             and (coalesce(trim(p_query), '') = '' or p.mpn ilike '%' || trim(p_query) || '%' or p.manufacturer ilike '%' || trim(p_query) || '%'
                  or r.filename ilike '%' || trim(p_query) || '%')
           order by r.sha256, r.created_at desc) x
   where auth.uid() is not null
   order by x.mpn, x.kind, x.created_at desc
   limit least(greatest(coalesce(p_limit, 300), 1), 2000);
$$;
