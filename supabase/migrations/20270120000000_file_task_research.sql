-- What the distributors (Mouser, DigiKey, Nexar/Octopart) say about a To do item's part: found or not, its datasheet and
-- product pages, whether a 3D model exists, and whether the datasheet was fetched and attached. Shown on the To do page.
alter table public.owner_file_tasks add column if not exists research jsonb;
alter table public.owner_file_tasks add column if not exists researched_at timestamptz;
