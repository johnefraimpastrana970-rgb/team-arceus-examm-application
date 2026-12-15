-- =====================================================================
-- DRAFT — ON HOLD — NOT A MIGRATION. DO NOT APPLY WITHOUT APPROVAL.
--
-- This file is in supabase/drafts/ on purpose: `supabase db push` only
-- reads supabase/migrations/. To approve it, copy it into migrations/ with
-- a timestamped name AFTER the last applied migration.
--
-- Server-side security event log (docs/security/access-control.md §10).
-- The browser keeps its own small buffer (js/security/security-log.js),
-- but the user can edit that, so it is never trusted. This table is the
-- authoritative record, written only by the server.
--
-- What this adds (drops nothing, changes no existing table or function):
--   1. public.security_events: append-only, RLS on, no browser access.
--   2. security__record(): the only way in. Granted to service_role only
--      (Edge Functions), plus other SECURITY DEFINER functions.
--   3. admin_list_security_events() / admin_security_summary(): read-only
--      views for Super Admins, gated by admin__me().
--   4. A 180-day retention purge, scheduled with pg_cron when it exists.
--
-- Privacy rules (same as the client buffer):
--   * No passwords, OTPs, tokens, e-mails, names, student/employee IDs,
--     answers, IP addresses or user agents.
--   * The actor is OPAQUE: actor_ref is the HMAC-SHA-256 hex that
--     identifier-auth already computes for rate limiting
--     (identifierHash(portal, identifier, secret)). The database never
--     sees the identifier itself, and the hash can't be reversed without
--     the secret. It exists only to spot repeated failures for one account.
--   * Free text is not accepted: every field is checked against a fixed
--     list or a strict pattern.
--
-- IMPORTANT — transactions: an event recorded inside a request that
-- then fails (raise exception) is ROLLED BACK with it. So refusals must be
-- recorded by the caller that survives the refusal:
--   * identifier-auth (Edge Function, service_role): rate-limited starts,
--     wrong / expired codes, locked challenges, IDs not eligible, role
--     conflicts. It calls security__record() as its own request, then
--     returns the error to the browser.
--   * Successful admin actions that change security state (account status,
--     session revocation) can record inside their own transaction.
--   * RPCs refused by admin__me() can't log themselves (the raise rolls the
--     insert back). Those appear in the Supabase API logs. Do not "fix" this
--     with dblink/autonomous transactions.
--
-- Pre-checks before applying:
--   * public.admin__me() exists (central_management migration).
--   * Optional: pg_cron enabled (Dashboard -> Database -> Extensions) for
--     the daily purge. Without it, run the purge function by hand.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Table
-- ---------------------------------------------------------------------

create table if not exists public.security_events (
  id        bigint generated always as identity primary key,
  at        timestamptz not null default now(),
  event     text not null,
  env       text not null,
  actor_ref text,
  reason    text not null default '',
  code      text not null default '',
  constraint security_events_event_chk check (event in (
    'auth.start_limited',      -- too many sign-in starts for one identifier (429)
    'auth.code_failed',        -- wrong or expired one-time code
    'auth.code_locked',        -- attempts used up; challenge closed
    'auth.not_eligible',       -- identifier not on the masterlist / not active
    'auth.role_conflict',      -- one e-mail on two roles (finding F2): denied
    'session.revoked',         -- sessions ended by an administrator
    'account.status_changed',  -- enrolled / inactive / on leave / separated ...
    'permission.denied',       -- an allowed caller asked for a resource outside its scope
    'exam_code.invalid'        -- wrong exam code (repeated tries = guessing)
  )),
  constraint security_events_env_chk check (env in ('student', 'teacher', 'admin', 'gateway')),
  constraint security_events_actor_chk check (actor_ref is null or actor_ref ~ '^[0-9a-f]{64}$'),
  constraint security_events_reason_chk check (reason ~ '^[a-z-]{0,32}$'),
  constraint security_events_code_chk check (code ~ '^[A-Z_]{0,40}$')
);

comment on table public.security_events is
  'Append-only server security log. No personal data: actor_ref is an opaque HMAC. Read via admin_list_security_events().';

-- Read newest-first (list), per event (summary) and per actor (repeated failures).
create index if not exists security_events_at_idx on public.security_events (at desc, id desc);
create index if not exists security_events_event_at_idx on public.security_events (event, at desc);
create index if not exists security_events_actor_at_idx on public.security_events (actor_ref, at desc)
  where actor_ref is not null;

alter table public.security_events enable row level security;
-- No policies on purpose: nobody reads or writes the table directly.
revoke all on public.security_events from public, anon, authenticated;
grant all on public.security_events to service_role;

-- ---------------------------------------------------------------------
-- 2. Append-only (the retention purge is the only delete)
-- ---------------------------------------------------------------------

create or replace function public.security_events_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and current_setting('app.security_events_purge', true) = 'on' then
    return old;
  end if;
  raise exception '[NOT_ALLOWED] The security event log is append-only.';
end;
$$;

drop trigger if exists security_events_append_only on public.security_events;
create trigger security_events_append_only
  before update or delete on public.security_events
  for each row execute function public.security_events_append_only();

drop trigger if exists security_events_no_truncate on public.security_events;
create trigger security_events_no_truncate
  before truncate on public.security_events
  for each statement execute function public.security_events_append_only();

-- ---------------------------------------------------------------------
-- 3. Writing: security__record (server only)
-- ---------------------------------------------------------------------

-- Bad input is dropped to '' / null rather than failing the caller's
-- request: logging must never block a sign-in or an admin action. An
-- unknown event or environment is the one hard error (a coding mistake).
create or replace function public.security__record(
  p_event     text,
  p_env       text,
  p_actor_ref text default null,
  p_reason    text default '',
  p_code      text default ''
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.security_events (event, env, actor_ref, reason, code)
  values (
    p_event,
    p_env,
    case when p_actor_ref ~ '^[0-9a-f]{64}$' then p_actor_ref end,
    case when coalesce(p_reason, '') ~ '^[a-z-]{0,32}$' then coalesce(p_reason, '') else '' end,
    case when coalesce(p_code, '') ~ '^[A-Z_]{0,40}$' then coalesce(p_code, '') else '' end
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Reading: Super Admins only (each call checks admin__me())
-- ---------------------------------------------------------------------

-- Newest first, keyset pagination: pass the last item's (at, id) as the
-- cursor for the next page. Optional filter by event.
create or replace function public.admin_list_security_events(
  p_before_at timestamptz default null,
  p_before_id bigint default null,
  p_event     text default null,
  p_limit     integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me    text := public.admin__me();
  v_limit integer := least(200, greatest(10, coalesce(p_limit, 50)));
  v_items jsonb;
  v_last  record;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', e.id, 'at', e.at, 'event', e.event, 'env', e.env,
           -- Show only a short prefix: enough to see "same account again".
           'actor', case when e.actor_ref is null then null else left(e.actor_ref, 12) end,
           'reason', e.reason, 'code', e.code) order by e.at desc, e.id desc), '[]'::jsonb)
    into v_items
    from (select * from public.security_events s
           where (p_event is null or s.event = p_event)
             and (p_before_at is null or (s.at, s.id) < (p_before_at, coalesce(p_before_id, 9223372036854775807)))
           order by s.at desc, s.id desc
           limit v_limit) e;

  select (x ->> 'at')::timestamptz as at, (x ->> 'id')::bigint as id
    into v_last
    from jsonb_array_elements(v_items) with ordinality as t(x, n)
   order by n desc limit 1;

  return jsonb_build_object(
    'items', v_items,
    'next', case when jsonb_array_length(v_items) = v_limit
                 then jsonb_build_object('beforeAt', v_last.at, 'beforeId', v_last.id) end);
end;
$$;

-- Counts per event in the last p_hours, and accounts with repeated
-- sign-in failures (5 or more), the main "suspicious pattern".
create or replace function public.admin_security_summary(p_hours integer default 24)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me    text := public.admin__me();
  v_since timestamptz := now() - make_interval(hours => least(720, greatest(1, coalesce(p_hours, 24))));
begin
  return jsonb_build_object(
    'since', v_since,
    'byEvent', coalesce((select jsonb_object_agg(event, n)
                           from (select event, count(*) as n from public.security_events
                                  where at >= v_since group by event) c), '{}'::jsonb),
    'repeatedFailures', coalesce((select jsonb_agg(jsonb_build_object('actor', left(actor_ref, 12), 'count', n, 'last', last_at)
                                                   order by n desc)
                                    from (select actor_ref, count(*) as n, max(at) as last_at
                                            from public.security_events
                                           where at >= v_since
                                             and actor_ref is not null
                                             and event in ('auth.code_failed', 'auth.code_locked', 'auth.start_limited', 'exam_code.invalid')
                                           group by actor_ref
                                          having count(*) >= 5
                                           order by count(*) desc
                                           limit 20) r), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Retention: 180 days
-- ---------------------------------------------------------------------

create or replace function public.maintenance_purge_security_events()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  perform set_config('app.security_events_purge', 'on', true);   -- this transaction only
  delete from public.security_events where at < now() - interval '180 days';
  get diagnostics v_n = row_count;
  perform set_config('app.security_events_purge', 'off', true);
  return v_n;
end;
$$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('purge-security-events', '29 3 * * *', 'select public.maintenance_purge_security_events()');
  else
    raise notice 'pg_cron is not enabled: maintenance_purge_security_events() was created but not scheduled.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Function privileges
--    Supabase grants EXECUTE on new functions to anon/authenticated by
--    default. Take it away, then grant only what each caller needs.
-- ---------------------------------------------------------------------

revoke all on function public.security_events_append_only() from public, anon, authenticated;
revoke all on function public.security__record(text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.maintenance_purge_security_events() from public, anon, authenticated;
revoke all on function public.admin_list_security_events(timestamptz, bigint, text, integer) from public, anon;
revoke all on function public.admin_security_summary(integer) from public, anon;

grant execute on function public.security__record(text, text, text, text, text) to service_role;
grant execute on function public.maintenance_purge_security_events() to service_role;
grant execute on function public.admin_list_security_events(timestamptz, bigint, text, integer) to authenticated;
grant execute on function public.admin_security_summary(integer) to authenticated;

-- ---------------------------------------------------------------------
-- After applying (separate, also needs approval): identifier-auth calls
--   service.rpc("security__record", { p_event: "auth.code_failed",
--     p_env: portal, p_actor_ref: keyHash, p_reason: "", p_code: "INVALID_CODE" })
-- at each refusal, using the keyHash it already computes. Never pass the
-- identifier, the e-mail or the code itself.
--
-- Verify (as a signed-in Super Admin, then as a student session):
--   select public.admin_security_summary(24);         -- works / [ADMIN_SESSION_INVALID]
--   select * from public.security_events;             -- permission denied for both
-- =====================================================================
