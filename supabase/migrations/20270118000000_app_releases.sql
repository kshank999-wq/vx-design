-- Desktop app releases: the signed Windows installer subscribers download, and that installed apps update to.
-- The build (GitHub Actions) proves who it is to the gateway with its identity token; the gateway registers the
-- release, takes the upload into the public "downloads" bucket, and publishes it once the file is in place with the
-- size and checksum the build declared. Only the gateway reads or writes this table (the website and the app ask the
-- gateway for the latest release); the installer files themselves are public downloads.

create table public.app_releases (
  id           uuid primary key default gen_random_uuid(),
  platform     text not null check (platform in ('windows')),
  version      text not null check (version ~ '^\d+\.\d+\.\d+$'),
  file_name    text not null check (file_name ~ '^[A-Za-z0-9._-]{1,120}$'),
  file_path    text not null,
  sha256       text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  size_bytes   bigint not null check (size_bytes > 0 and size_bytes < 2147483648),
  signed       boolean not null default false,
  notes        text,
  commit_sha   text,
  created_at   timestamptz not null default now(),
  published_at timestamptz,
  unique (platform, version)
);
alter table public.app_releases enable row level security;
revoke all on public.app_releases from anon, authenticated;
grant all on public.app_releases to service_role;

do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    -- Public: the download link works without signing in. Only the service (the gateway) writes to it.
    insert into storage.buckets (id, name, public) values ('downloads', 'downloads', true)
    on conflict (id) do nothing;
  end if;
end $$;
