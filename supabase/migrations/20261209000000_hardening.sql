-- =====================================================================
-- Hardening — tightens what 20261207000000_identity_auth and
-- 20261207120000_central_management already created.
--
-- Changes nothing in the browser-facing API (admin_* functions keep the
-- same names, arguments and results). Drops no table, column or row.
--
--   1. Private by default: new tables/functions in "public" are no longer
--      auto-granted to anon/authenticated. Future migrations must grant
--      explicitly (as the existing ones already do).
--   2. Missing indexes on foreign keys and the activity-log sort order.
--   3. class_masterlists.teacher_id must name a teacher on the masterlist.
--   4. E-mail uniqueness is checked at commit, so a CSV import that swaps
--      Gmails between two people no longer fails half-way.
--   5. A Gmail can't be on the student AND the teacher masterlist, even
--      when two Super Admins save at the same moment.
--   6. The admin activity log is really append-only (no edit/delete).
--   7. Old retry keys and sign-in challenges are purged daily.
--
-- Apply AFTER 20261207120000_central_management.sql. Safe to re-run.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Private by default
--    Supabase's defaults grant every new table/function in "public" to
--    anon + authenticated. Turn that off so a forgotten REVOKE in a later
--    migration can't expose data. (Existing objects are not affected.)
-- ---------------------------------------------------------------------

alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon, authenticated;
alter default privileges revoke execute on functions from public;

-- ---------------------------------------------------------------------
-- 2. Indexes
-- ---------------------------------------------------------------------

-- FK auth_challenges.identity_id (on delete cascade) had no index.
create index if not exists auth_challenges_identity_id_idx
  on public.auth_challenges (identity_id);

-- FK portal_identities.auth_user_id (on delete set null) had no index.
create index if not exists portal_identities_auth_user_id_idx
  on public.portal_identities (auth_user_id) where auth_user_id is not null;

-- Lookups of a teacher's class masterlists.
create index if not exists class_masterlists_teacher_id_idx
  on public.class_masterlists (teacher_id);

-- The activity log is always read "order by at desc, id desc".
create index if not exists admin_activity_at_id_idx
  on public.admin_activity (at desc, id desc);
drop index if exists public.admin_activity_at_idx;

-- ---------------------------------------------------------------------
-- 3. class_masterlists.teacher_id -> teacher_masterlist
--    Added NOT VALID (enforced for new/changed rows), then validated if
--    the existing rows allow it. If validation fails a NOTICE says so and
--    the rest of this migration still applies.
-- ---------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.class_masterlists'::regclass
                    and conname = 'class_masterlists_teacher_id_fkey') then
    alter table public.class_masterlists
      add constraint class_masterlists_teacher_id_fkey
      foreign key (teacher_id) references public.teacher_masterlist (employee_id)
      on update cascade not valid;
  end if;
  begin
    alter table public.class_masterlists validate constraint class_masterlists_teacher_id_fkey;
  exception when foreign_key_violation then
    raise notice 'class_masterlists has rows whose teacher_id is not on teacher_masterlist; new rows are checked, old ones are not. Fix them, then run: alter table public.class_masterlists validate constraint class_masterlists_teacher_id_fkey;';
  end;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. E-mail uniqueness checked at commit (deferrable, initially deferred)
--    The import writes rows one by one; swapping two Gmails inside one
--    file used to hit the unique constraint mid-way and abort the whole
--    import. Duplicates are still impossible once the transaction ends.
--    (None of these constraints is used as an ON CONFLICT target.)
-- ---------------------------------------------------------------------

do $$
declare
  r record;
begin
  for r in
    select c.conname, c.conrelid::regclass as tbl, pg_get_constraintdef(c.oid) as def
      from pg_constraint c
     where c.contype = 'u'
       and not c.condeferrable
       and (   (c.conrelid = 'public.student_masterlist'::regclass and pg_get_constraintdef(c.oid) = 'UNIQUE (email)')
            or (c.conrelid = 'public.teacher_masterlist'::regclass and pg_get_constraintdef(c.oid) = 'UNIQUE (email)')
            or (c.conrelid = 'public.portal_identities'::regclass  and pg_get_constraintdef(c.oid) = 'UNIQUE (portal, email)'))
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
    execute format('alter table %s add constraint %I %s deferrable initially deferred', r.tbl, r.conname, r.def);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. One Gmail, one person — across both masterlists
--    admin_save_* already checks this, but two saves at the same moment
--    could both pass. This trigger serializes on the e-mail and re-checks.
-- ---------------------------------------------------------------------

create or replace function public.masterlist_email_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner text;
begin
  perform pg_advisory_xact_lock(hashtext('masterlist-email'), hashtext(new.email));
  if tg_table_name = 'student_masterlist' then
    select t.employee_id into v_owner from public.teacher_masterlist t where t.email = new.email limit 1;
  else
    select s.student_id into v_owner from public.student_masterlist s where s.email = new.email limit 1;
  end if;
  if v_owner is not null then
    raise exception '[EMAIL_IN_USE] This Gmail is already on a masterlist for %.', v_owner;
  end if;
  return new;
end;
$$;

drop trigger if exists student_masterlist_email_guard on public.student_masterlist;
create trigger student_masterlist_email_guard
  before insert or update of email on public.student_masterlist
  for each row execute function public.masterlist_email_guard();

drop trigger if exists teacher_masterlist_email_guard on public.teacher_masterlist;
create trigger teacher_masterlist_email_guard
  before insert or update of email on public.teacher_masterlist
  for each row execute function public.masterlist_email_guard();

-- ---------------------------------------------------------------------
-- 6. Activity log is append-only
--    To purge old entries deliberately, an owner can run
--    "alter table public.admin_activity disable trigger user", delete,
--    then "enable trigger user".
-- ---------------------------------------------------------------------

create or replace function public.activity_log_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '[NOT_ALLOWED] The activity log is append-only.';
end;
$$;

drop trigger if exists admin_activity_append_only on public.admin_activity;
create trigger admin_activity_append_only
  before update or delete on public.admin_activity
  for each row execute function public.activity_log_append_only();

drop trigger if exists admin_activity_no_truncate on public.admin_activity;
create trigger admin_activity_no_truncate
  before truncate on public.admin_activity
  for each statement execute function public.activity_log_append_only();

-- ---------------------------------------------------------------------
-- 7. Purge expired rows
--    admin_idempotency kept every import result (names + IDs) forever.
--    Retry keys only matter for minutes; keep them 7 days.
--    Sign-in challenges/limits are also cleaned by identifier-auth on
--    each start; this covers quiet periods.
-- ---------------------------------------------------------------------

create or replace function public.maintenance_purge_expired()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_idem integer; v_chal integer; v_lim integer;
begin
  delete from public.admin_idempotency where created_at < now() - interval '7 days';
  get diagnostics v_idem = row_count;
  delete from public.auth_challenges where expires_at < now() - interval '1 day';
  get diagnostics v_chal = row_count;
  delete from public.auth_start_limits where window_started_at < now() - interval '1 day';
  get diagnostics v_lim = row_count;
  return jsonb_build_object('admin_idempotency', v_idem, 'auth_challenges', v_chal, 'auth_start_limits', v_lim);
end;
$$;

-- Schedule daily at 03:17 UTC if pg_cron is enabled
-- (Dashboard -> Database -> Extensions -> pg_cron). Otherwise run
-- "select public.maintenance_purge_expired();" now and then.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('purge-expired-rows', '17 3 * * *', 'select public.maintenance_purge_expired()');
  else
    raise notice 'pg_cron is not enabled: maintenance_purge_expired() was created but not scheduled.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Privileges for the functions added here (never callable by the browser)
-- ---------------------------------------------------------------------

revoke all on function public.masterlist_email_guard() from public, anon, authenticated;
revoke all on function public.activity_log_append_only() from public, anon, authenticated;
revoke all on function public.maintenance_purge_expired() from public, anon, authenticated;
grant execute on function public.maintenance_purge_expired() to service_role;
