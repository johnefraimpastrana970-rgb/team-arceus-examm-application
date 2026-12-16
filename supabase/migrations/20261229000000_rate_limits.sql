-- Rate limiting and anti-bot protection for the database API.
--
-- PostgREST runs app_private.api_request_guard() before EVERY API request
-- (pgrst.db_pre_request). For requests that change data it counts hits in a
-- fixed time window and refuses the request with HTTP 429 and
-- "[RATE_LIMITED] …" when a limit is passed:
--   • signed-in users are counted per account;
--   • anonymous callers (bots, scripts) are counted per network address.
-- Read-only requests are never counted (PostgREST runs them in read-only
-- transactions) and the server's own service role is never limited.
--
-- Limits are generous for real use (an examination autosaves well under
-- them, and a whole computer lab behind one address is fine because
-- signed-in students are counted per account) and tight where guessing or
-- flooding is the risk: class codes, examination codes, imports, Super
-- Admin roles, appeals, announcements, exports.
--
-- The count lives in the request's own transaction, so a request that FAILS
-- is rolled back with its count: the guard stops floods of requests that
-- succeed (spam, scraping, mass changes). Guessing is stopped where it
-- matters by dedicated counters that are kept on failure: examination codes
-- (10 wrong per 15 min), sign-in codes (attempts per challenge, starts per
-- ID, and per network address below); class codes are 12 characters from a
-- 32-letter alphabet (about 10^18 combinations).
--
-- The guard can never take the API down: any unexpected error inside it is
-- ignored and the request goes on. To switch it off in an emergency:
--   alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config';
-- Safe to re-run.

create schema if not exists app_private;
revoke all on schema app_private from public;
grant usage on schema app_private to anon, authenticated, service_role;

create table if not exists app_private.api_rate_buckets (
  rule text not null,
  who text not null,                          -- 'user:<auth uid>' or 'ip:<md5 of address>'
  window_started_at timestamptz not null default now(),
  hits integer not null default 0 check (hits >= 0),
  primary key (rule, who)
);
create index if not exists api_rate_buckets_window_idx on app_private.api_rate_buckets(window_started_at);
alter table app_private.api_rate_buckets enable row level security;
revoke all on table app_private.api_rate_buckets from public, anon, authenticated;

-- The rules. path_like is matched against the request path, e.g.
-- '/rpc/student_join_academic_class'. One request can hit several rules.
create table if not exists app_private.api_rate_rules (
  rule text primary key,
  path_like text not null,
  user_max integer not null check (user_max > 0),     -- per signed-in account
  anon_max integer not null check (anon_max > 0),     -- per network address when not signed in
  window_seconds integer not null check (window_seconds between 1 and 86400)
);
alter table app_private.api_rate_rules enable row level security;
revoke all on table app_private.api_rate_rules from public, anon, authenticated;

insert into app_private.api_rate_rules(rule, path_like, user_max, anon_max, window_seconds) values
  ('all-writes',        '%',                                         300, 30, 60),
  ('class-code',        '/rpc/student_%academic_class%',              15,  5, 600),
  ('exam-code',         '/rpc/student_unlock_exam',                   15,  5, 600),
  ('exam-integrity',    '/rpc/student_report_exam_integrity',        120,  5, 60),
  ('exam-start',        '/rpc/student_start_exam_attempt',            30,  5, 600),
  ('imports',           '/rpc/%import%',                              30,  5, 600),
  ('exports',           '/rpc/admin_export_%',                        20,  5, 600),
  ('admin-roles',       '/rpc/admin_%admin%',                         15,  5, 600),
  ('admin-password',    '/rpc/admin_password_reset_target',           10,  5, 3600),
  ('appeals',           '/rpc/teacher_portal_submit_appeal',          15,  5, 3600),
  ('announcements',     '/rpc/teacher_portal_save_announcement',      40,  5, 600),
  ('codes',             '/rpc/teacher_%code%',                        60,  5, 600),
  ('masterlist-writes', '/rpc/admin_save_%',                         120,  5, 600)
on conflict (rule) do update
  set path_like = excluded.path_like, user_max = excluded.user_max, anon_max = excluded.anon_max,
      window_seconds = excluded.window_seconds;

create or replace function app_private.api_request_guard()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claims jsonb;
  v_headers jsonb;
  v_role text;
  v_sub text;
  v_ip text;
  v_who text;
  v_path text;
  v_rule record;
  v_hits integer;
  v_started timestamptz;
  v_now timestamptz := clock_timestamp();
  v_block text := null;
  v_retry integer := 0;
begin
  begin
    -- Reads are not counted (and cannot be: PostgREST runs them read-only).
    if current_setting('transaction_read_only', true) = 'on' then return; end if;

    v_claims := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
    v_role := coalesce(nullif(v_claims->>'role', ''), current_user);
    if v_role = 'service_role' then return; end if;               -- the server itself (edge functions)

    v_path := lower(coalesce(nullif(current_setting('request.path', true), ''), ''));
    if v_path = '' then return; end if;                           -- not an API request

    v_headers := coalesce(nullif(current_setting('request.headers', true), '')::jsonb, '{}'::jsonb);
    v_ip := coalesce(nullif(btrim(v_headers->>'cf-connecting-ip'), ''),
                     nullif(btrim(split_part(coalesce(v_headers->>'x-forwarded-for', ''), ',', 1)), ''),
                     nullif(btrim(v_headers->>'x-real-ip'), ''),
                     'unknown');
    v_sub := nullif(v_claims->>'sub', '');
    v_who := case when v_role = 'authenticated' and v_sub is not null then 'user:' || v_sub
                  else 'ip:' || md5(v_ip) end;

    for v_rule in select * from app_private.api_rate_rules r where v_path like r.path_like order by r.rule
    loop
      insert into app_private.api_rate_buckets as b (rule, who, window_started_at, hits)
      values (v_rule.rule, v_who, v_now, 1)
      on conflict (rule, who) do update
        set window_started_at = case when b.window_started_at <= v_now - make_interval(secs => v_rule.window_seconds)
                                     then v_now else b.window_started_at end,
            hits = case when b.window_started_at <= v_now - make_interval(secs => v_rule.window_seconds)
                        then 1 else b.hits + 1 end
      returning hits, window_started_at into v_hits, v_started;
      if v_hits > (case when v_who like 'user:%' then v_rule.user_max else v_rule.anon_max end) then
        v_block := v_rule.rule;
        v_retry := greatest(1, ceil(extract(epoch from (v_started + make_interval(secs => v_rule.window_seconds) - v_now)))::integer);
        exit;
      end if;
    end loop;

    -- Old buckets are cleared now and then.
    if random() < 0.01 then
      delete from app_private.api_rate_buckets where window_started_at < v_now - interval '1 day';
    end if;
  exception when others then
    return;                                                        -- never break the API because of the guard
  end;

  if v_block is not null then
    raise sqlstate 'PT429' using
      message = '[RATE_LIMITED] Too many requests. Wait ' ||
                case when v_retry >= 120 then ceil(v_retry / 60.0)::integer || ' minutes' else v_retry || ' seconds' end ||
                ' and try again.',
      detail = jsonb_build_object('retryAfter', v_retry, 'rule', v_block)::text;
  end if;
end;
$$;

revoke all on function app_private.api_request_guard() from public;
grant execute on function app_private.api_request_guard() to anon, authenticated, service_role;

-- Turn the guard on for the API (only where PostgREST's login role exists).
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticator') then
    execute 'alter role authenticator set pgrst.db_pre_request = ''app_private.api_request_guard''';
    perform pg_notify('pgrst', 'reload config');
  end if;
end;
$$;

-- Sign-in codes: also limit by network address (the edge function checks
-- this before e-mailing a code; 120 per 15 minutes per address, so a lab
-- of students signing in together still works, but a bot trying many IDs
-- does not). Service role only.
create or replace function public.allow_identifier_auth_ip(p_ip_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hits integer;
begin
  if coalesce(length(p_ip_hash), 0) not between 16 and 128 then return true; end if;
  insert into app_private.api_rate_buckets as b (rule, who, window_started_at, hits)
  values ('signin-ip', 'ip:' || p_ip_hash, clock_timestamp(), 1)
  on conflict (rule, who) do update
    set window_started_at = case when b.window_started_at <= clock_timestamp() - interval '15 minutes'
                                 then clock_timestamp() else b.window_started_at end,
        hits = case when b.window_started_at <= clock_timestamp() - interval '15 minutes' then 1 else b.hits + 1 end
  returning hits into v_hits;
  return v_hits <= 120;
end;
$$;

revoke all on function public.allow_identifier_auth_ip(text) from public, anon, authenticated;
grant execute on function public.allow_identifier_auth_ip(text) to service_role;
