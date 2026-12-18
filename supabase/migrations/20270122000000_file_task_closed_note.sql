-- Why a To do item was closed by "Check for duplicates" (the item it repeats), shown in the closed list.
alter table public.owner_file_tasks add column if not exists closed_note text;
