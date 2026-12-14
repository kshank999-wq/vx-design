-- The VX Design desktop app: a subscriber's own computer working on their own projects.
--
-- Connecting (an OAuth-style device flow, as in VX Drafting): the app asks for a request (worker_connect_start) and gets
-- a secret device code, which it keeps, and a short user code, which it puts in a link it opens in the browser. The
-- signed-in subscriber sees which computer is asking and allows or denies it (computer_connect_decide). The app polls with
-- its device code (worker_connect_poll); once allowed it receives its device token, once. Requests expire after 15
-- minutes. Only hashes of the codes and the token are stored.
--
-- A connected computer holds no database key and no API keys. It talks to vx-design.com with its device token; the
-- website checks the token (worker_device_by_token, service role only), and claims work for it only from projects of
-- the account that connected it (claim_next_for_account). Its worker id is 'device:<id>', so every lease check in the
-- existing functions applies to it unchanged.

create table public.worker_devices (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  os text,
  app_version text,
  capabilities jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz,
  revoked_at timestamptz
);
create index worker_devices_owner_idx on public.worker_devices (owner_id);
alter table public.worker_devices enable row level security;
create policy worker_devices_own on public.worker_devices for select to authenticated using (owner_id = auth.uid());
revoke insert, update, delete on public.worker_devices from anon, authenticated;
comment on table public.worker_devices is 'Computers a subscriber connected with the VX Design app. Written only by the connect functions.';

create table vx_private.worker_device_tokens (
  device_id uuid primary key references public.worker_devices (id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now()
);

create table vx_private.worker_connect_requests (
  id uuid primary key default gen_random_uuid(),
  device_code_hash text not null unique,
  user_code_hash text not null unique,
  device_name text not null check (char_length(device_name) between 1 and 80),
  os text,
  app_version text,
  capabilities jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'approved', 'denied', 'used')),
  owner_id uuid references auth.users (id) on delete cascade,
  decided_at timestamptz,
  device_id uuid references public.worker_devices (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index worker_connect_requests_expires_idx on vx_private.worker_connect_requests (expires_at);
revoke all on vx_private.worker_device_tokens, vx_private.worker_connect_requests from public, anon, authenticated;

create function vx_private.sha256_hex(p text) returns text
language sql immutable set search_path = '' as $$ select encode(sha256(convert_to(coalesce(p, ''), 'UTF8')), 'hex') $$;

create function vx_private.normalize_code(p text) returns text
language sql immutable set search_path = '' as $$ select upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')) $$;

-- 244 random bits (two version-4 UUIDs), as hex.
create function vx_private.random_hex() returns text
language sql volatile set search_path = '' as $$
  select replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
$$;

create function public.worker_connect_start(p_device_name text, p_os text default null, p_app_version text default null,
                                             p_capabilities jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_hex text := vx_private.random_hex();
  v_user text := '';
  v_device text := 'vxc_' || vx_private.random_hex();
  v_name text := left(btrim(coalesce(p_device_name, '')), 80);
  v_expires timestamptz := now() + interval '15 minutes';
begin
  delete from vx_private.worker_connect_requests where expires_at < now() - interval '1 day';
  if (select count(*) from vx_private.worker_connect_requests where status = 'pending' and expires_at > now()) >= 2000 then
    raise exception 'too many connection requests; try again in a few minutes';
  end if;
  if v_name = '' then v_name := 'Computer'; end if;
  for i in 0..7 loop
    v_user := v_user || substr(v_alphabet, (('x' || substr(v_hex, i * 2 + 1, 2))::bit(8)::int % 32) + 1, 1);
  end loop;
  insert into vx_private.worker_connect_requests (device_code_hash, user_code_hash, device_name, os, app_version, capabilities, expires_at)
  values (vx_private.sha256_hex(v_device), vx_private.sha256_hex(v_user), v_name, left(p_os, 100), left(p_app_version, 40),
          coalesce(p_capabilities, '{}'::jsonb), v_expires);
  return jsonb_build_object('device_code', v_device, 'user_code', substr(v_user, 1, 4) || '-' || substr(v_user, 5, 4),
                            'expires_at', v_expires, 'interval', 3);
end $$;

-- What the browser shows before the subscriber decides.
create function public.computer_connect_info(p_user_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v vx_private.worker_connect_requests;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  select * into v from vx_private.worker_connect_requests where user_code_hash = vx_private.sha256_hex(vx_private.normalize_code(p_user_code));
  if v.id is null or v.expires_at < now() then raise exception 'this connection link has expired: start again from the app'; end if;
  return jsonb_build_object('device_name', v.device_name, 'os', v.os, 'app_version', v.app_version, 'status', v.status,
                            'capabilities', v.capabilities, 'expires_at', v.expires_at);
end $$;

create function public.computer_connect_decide(p_user_code text, p_approve boolean, p_device_name text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v vx_private.worker_connect_requests;
  v_name text;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  select * into v from vx_private.worker_connect_requests
   where user_code_hash = vx_private.sha256_hex(vx_private.normalize_code(p_user_code)) for update;
  if v.id is null or v.expires_at < now() then raise exception 'this connection link has expired: start again from the app'; end if;
  if v.status <> 'pending' then raise exception 'this computer has already been %', v.status; end if;
  v_name := coalesce(nullif(left(btrim(coalesce(p_device_name, '')), 80), ''), v.device_name);
  update vx_private.worker_connect_requests
     set status = case when p_approve then 'approved' else 'denied' end, owner_id = auth.uid(), decided_at = now(), device_name = v_name
   where id = v.id;
  return jsonb_build_object('status', case when p_approve then 'approved' else 'denied' end, 'device_name', v_name);
end $$;

-- The app's poll. Hands out the device token once, when the request has been allowed.
create function public.worker_connect_poll(p_device_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v vx_private.worker_connect_requests;
  v_id uuid;
  v_token text := 'vxd_' || vx_private.random_hex();
begin
  select * into v from vx_private.worker_connect_requests where device_code_hash = vx_private.sha256_hex(p_device_code) for update;
  if v.id is null then raise exception 'unknown connection request'; end if;
  if v.status = 'denied' then return jsonb_build_object('status', 'denied'); end if;
  if v.status = 'used' or v.expires_at < now() then return jsonb_build_object('status', 'expired'); end if;
  if v.status = 'pending' then return jsonb_build_object('status', 'pending', 'expires_at', v.expires_at); end if;
  insert into public.worker_devices (owner_id, name, os, app_version, capabilities, last_seen_at)
  values (v.owner_id, v.device_name, v.os, v.app_version, v.capabilities, now()) returning id into v_id;
  insert into vx_private.worker_device_tokens (device_id, token_hash) values (v_id, vx_private.sha256_hex(v_token));
  update vx_private.worker_connect_requests set status = 'used', device_id = v_id where id = v.id;
  return jsonb_build_object('status', 'approved', 'device_id', v_id, 'device_name', v.device_name, 'device_token', v_token);
end $$;

-- The subscriber disconnects one of their computers: its token stops working at once, and work it held is handed back.
create function public.computer_disconnect(p_device_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.worker_devices set revoked_at = now() where id = p_device_id and owner_id = auth.uid() and revoked_at is null;
  if not found then raise exception 'no such connected computer'; end if;
  delete from vx_private.worker_device_tokens where device_id = p_device_id;
  update public.executions set heartbeat_at = now() - interval '1 day' where worker_id = 'device:' || p_device_id and status = 'running';
end $$;

-- The website's check of a device token (service role only). Returns the device, or nothing.
create function public.worker_device_by_token(p_token text) returns public.worker_devices
language plpgsql security definer set search_path = '' as $$
declare v public.worker_devices;
begin
  select d.* into v from vx_private.worker_device_tokens t join public.worker_devices d on d.id = t.device_id
   where t.token_hash = vx_private.sha256_hex(p_token) and d.revoked_at is null;
  if v.id is not null and (v.last_seen_at is null or v.last_seen_at < now() - interval '30 seconds') then
    update public.worker_devices set last_seen_at = now() where id = v.id;
  end if;
  return v;
end $$;

-- claim_next_fair for one account's computer: only that account's running runs.
create function public.claim_next_for_account(p_worker_id text, p_account uuid, p_lease_seconds integer default 60,
                                              p_disciplines text[] default null) returns public.executions
language plpgsql security definer set search_path = '' as $$
declare
  c record;
  v_exec public.executions;
begin
  perform pg_advisory_xact_lock(hashtextextended('vx-account:' || p_account::text, 0));
  if public.account_quota_problem(p_account, 'task') is not null then return null; end if;
  for c in
    select r.id as run_id from public.runs r join public.projects p on p.id = r.project_id
     where r.status = 'running' and p.created_by = p_account
       and exists (select 1 from public.tasks t where t.plan_id = r.plan_id and t.status = 'ready'
                     and (p_disciplines is null or t.discipline::text = any (p_disciplines)))
     order by (select count(*) from public.executions e where e.run_id = r.id and e.status = 'running'), r.started_at
  loop
    v_exec := public.claim_next_task(p_worker_id, c.run_id, p_lease_seconds, p_disciplines);
    if v_exec.id is not null then return v_exec; end if;
  end loop;
  return null;
end $$;

revoke all on function vx_private.sha256_hex(text), vx_private.normalize_code(text), vx_private.random_hex() from public, anon, authenticated;
revoke all on function public.worker_connect_start(text, text, text, jsonb), public.worker_connect_poll(text),
  public.computer_connect_info(text), public.computer_connect_decide(text, boolean, text), public.computer_disconnect(uuid),
  public.worker_device_by_token(text), public.claim_next_for_account(text, uuid, integer, text[]) from public, anon, authenticated;
-- The app reaches these through the website (service role); the subscriber's browser calls the decide/info/revoke ones.
grant execute on function public.computer_connect_info(text), public.computer_connect_decide(text, boolean, text),
  public.computer_disconnect(uuid) to authenticated;
grant execute on function public.worker_connect_start(text, text, text, jsonb), public.worker_connect_poll(text),
  public.worker_device_by_token(text), public.claim_next_for_account(text, uuid, integer, text[]) to service_role;
