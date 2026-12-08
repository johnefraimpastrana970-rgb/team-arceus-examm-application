create table if not exists public.portal_identities (
  id uuid primary key default gen_random_uuid(),
  portal text not null check (portal in ('student', 'teacher')),
  external_id text not null check (external_id = upper(btrim(external_id))),
  email text not null check (email = lower(btrim(email)) and position('@' in email) > 1),
  display_name text not null default '',
  attributes jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  auth_user_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (portal, external_id),
  unique (portal, email)
);

create table if not exists public.user_profiles (
  auth_user_id uuid not null references auth.users (id) on delete cascade,
  portal text not null check (portal in ('student', 'teacher')),
  external_id text not null,
  display_name text not null default '',
  attributes jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (auth_user_id, portal),
  unique (portal, external_id)
);

create table if not exists public.auth_challenges (
  id uuid primary key default gen_random_uuid(),
  portal text not null check (portal in ('student', 'teacher')),
  identity_id uuid references public.portal_identities (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '5 minutes'),
  last_sent_at timestamptz not null default now(),
  attempts integer not null default 0 check (attempts >= 0),
  resends integer not null default 0 check (resends >= 0),
  status text not null default 'active' check (status in ('active', 'completed', 'expired'))
);

create table if not exists public.auth_start_limits (
  identifier_hash text primary key,
  window_started_at timestamptz not null default now(),
  request_count integer not null default 0 check (request_count >= 0)
);

create index if not exists auth_challenges_expires_at_idx
  on public.auth_challenges (expires_at);

create index if not exists auth_start_limits_window_started_at_idx
  on public.auth_start_limits (window_started_at);

alter table public.portal_identities enable row level security;
alter table public.user_profiles enable row level security;
alter table public.auth_challenges enable row level security;
alter table public.auth_start_limits enable row level security;

revoke all on public.portal_identities from public, anon, authenticated;
revoke all on public.auth_challenges from public, anon, authenticated;
revoke all on public.auth_start_limits from public, anon, authenticated;
revoke all on public.user_profiles from public, anon, authenticated;
grant all on public.portal_identities to service_role;
grant all on public.auth_challenges to service_role;
grant all on public.auth_start_limits to service_role;
grant all on public.user_profiles to service_role;
grant select on public.user_profiles to authenticated;

drop policy if exists "Users can read their own profile" on public.user_profiles;
create policy "Users can read their own profile"
  on public.user_profiles for select to authenticated
  using (auth_user_id = (select auth.uid()));

create or replace function public.allow_identifier_auth_start(p_identifier_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_count integer;
begin
  insert into public.auth_start_limits (identifier_hash, window_started_at, request_count)
  values (p_identifier_hash, now(), 1)
  on conflict (identifier_hash) do update
    set window_started_at = case
          when public.auth_start_limits.window_started_at <= now() - interval '15 minutes' then now()
          else public.auth_start_limits.window_started_at
        end,
        request_count = case
          when public.auth_start_limits.window_started_at <= now() - interval '15 minutes' then 1
          else public.auth_start_limits.request_count + 1
        end
  returning request_count into current_count;

  return current_count <= 5;
end;
$$;

create or replace function public.consume_identifier_auth_attempt(p_challenge_id uuid, p_portal text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  consumed_id uuid;
begin
  update public.auth_challenges
     set attempts = attempts + 1
   where id = p_challenge_id
     and portal = p_portal
     and status = 'active'
     and expires_at > now()
     and attempts < 5
  returning id into consumed_id;

  return consumed_id is not null;
end;
$$;

create or replace function public.consume_identifier_auth_resend(p_challenge_id uuid, p_portal text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  result_identity_id uuid;
begin
  update public.auth_challenges
     set resends = resends + 1,
         last_sent_at = now()
   where id = p_challenge_id
     and portal = p_portal
     and status = 'active'
     and expires_at > now()
     and identity_id is not null
     and resends < 3
     and last_sent_at <= now() - interval '60 seconds'
  returning identity_id into result_identity_id;

  return result_identity_id;
end;
$$;

create or replace function public.complete_identifier_auth_challenge(p_challenge_id uuid, p_portal text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.auth_challenges
     set status = 'completed'
   where id = p_challenge_id
     and portal = p_portal
     and status = 'active'
     and expires_at > now();
end;
$$;

revoke all on function public.allow_identifier_auth_start(text) from public, anon, authenticated;
revoke all on function public.consume_identifier_auth_attempt(uuid, text) from public, anon, authenticated;
revoke all on function public.consume_identifier_auth_resend(uuid, text) from public, anon, authenticated;
revoke all on function public.complete_identifier_auth_challenge(uuid, text) from public, anon, authenticated;
grant execute on function public.allow_identifier_auth_start(text) to service_role;
grant execute on function public.consume_identifier_auth_attempt(uuid, text) to service_role;
grant execute on function public.consume_identifier_auth_resend(uuid, text) to service_role;
grant execute on function public.complete_identifier_auth_challenge(uuid, text) to service_role;
