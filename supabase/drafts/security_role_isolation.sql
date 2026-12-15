-- =====================================================================
-- DRAFT — ON HOLD — NOT A MIGRATION. DO NOT APPLY WITHOUT APPROVAL.
--
-- This file is in supabase/drafts/ on purpose: `supabase db push` only
-- reads supabase/migrations/. To approve it, copy it into migrations/ with
-- a timestamped name AFTER 20261210000000_masterlist_imports.sql.
--
-- Fixes finding F2 (docs/security/access-control.md §11):
--   A Super Admin's Gmail is not excluded from the student/teacher
--   masterlists. If one is ever added there, the identifier-auth Edge
--   Function creates and confirms a Supabase Auth user for that Gmail by
--   e-mail code alone. That session passes admin__me() and grants
--   Central Management with no password.
--
-- What this does (drops nothing, deletes no rows):
--   1. One e-mail, one role: a Gmail on super_admins cannot be added to a
--      masterlist, and the other way round. Uses the same advisory lock
--      as masterlist_email_guard (hardening migration), so concurrent
--      saves cannot slip past.
--   2. Deny on conflict: admin__me() also refuses an e-mail that appears
--      in portal_identities, so a conflict that existed BEFORE this guard
--      fails closed. The brief says: conflicting roles → deny.
--   3. OPTIONAL (commented out): additionally require a password sign-in
--      (JWT "amr" claim) for Central Management. Verify the amr values in
--      staging first; the recovery link must keep working for
--      admin_record_event.
--   4. F9 note (admin_check_account callable by anon) — see the bottom.
--
-- Pre-check before applying (must return no rows; resolve them by hand):
--   select a.email from public.super_admins a
--    where exists (select 1 from public.student_masterlist s where s.email = a.email)
--       or exists (select 1 from public.teacher_masterlist t where t.email = a.email)
--       or exists (select 1 from public.portal_identities p where p.email = a.email);
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. One e-mail, one role
-- ---------------------------------------------------------------------

create or replace function public.role_isolation_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(new.email));
  v_conflict boolean;
begin
  -- Same lock key as masterlist_email_guard: one e-mail is checked at a time.
  perform pg_advisory_xact_lock(hashtext('masterlist-email'), hashtext(v_email));

  if tg_table_name = 'super_admins' then
    select exists (select 1 from public.student_masterlist s where s.email = v_email)
        or exists (select 1 from public.teacher_masterlist t where t.email = v_email)
      into v_conflict;
  else
    select exists (select 1 from public.super_admins a where a.email = v_email)
      into v_conflict;
  end if;

  if v_conflict then
    -- Deliberately vague: does not say which list holds the e-mail.
    raise exception '[EMAIL_IN_USE] This Gmail cannot be used for this account.';
  end if;
  return new;
end;
$$;

drop trigger if exists student_masterlist_role_isolation on public.student_masterlist;
create trigger student_masterlist_role_isolation
  before insert or update of email on public.student_masterlist
  for each row execute function public.role_isolation_guard();

drop trigger if exists teacher_masterlist_role_isolation on public.teacher_masterlist;
create trigger teacher_masterlist_role_isolation
  before insert or update of email on public.teacher_masterlist
  for each row execute function public.role_isolation_guard();

drop trigger if exists super_admins_role_isolation on public.super_admins;
create trigger super_admins_role_isolation
  before insert or update of email on public.super_admins
  for each row execute function public.role_isolation_guard();

revoke all on function public.role_isolation_guard() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. admin__me(): deny when the e-mail also has a portal identity
--    (Same signature and result as 20261207120000; only adds the
--    "not exists" condition.)
-- ---------------------------------------------------------------------

create or replace function public.admin__me()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_email text;
begin
  select a.email into v_email
    from public.super_admins a
    join auth.users u on lower(u.email) = a.email
   where u.id = auth.uid()
     and a.active
     and u.email_confirmed_at is not null
     and not exists (select 1 from public.portal_identities p where p.email = a.email);
  if v_email is null then
    raise exception '[ADMIN_SESSION_INVALID] Not signed in as an active Super Admin.';
  end if;
  return v_email;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. OPTIONAL — require a password session for Central Management.
--    Before enabling:
--      • confirm in staging which "amr" methods Supabase issues for
--        password sign-in ("password"), e-mail code ("otp") and the
--        recovery link (expected "recovery" or "otp");
--      • admin_record_event('auth.password-change') is called with the
--        RECOVERY token (admin-live.js completePasswordRecovery), so it
--        needs a separate helper that also accepts the recovery method.
--
-- create or replace function public.admin__password_session()
-- returns boolean language sql stable set search_path = '' as $$
--   select exists (
--     select 1 from jsonb_array_elements(coalesce(auth.jwt() -> 'amr', '[]'::jsonb)) e
--      where e ->> 'method' = 'password');
-- $$;
-- …and add "and public.admin__password_session()" to admin__me().

-- ---------------------------------------------------------------------
-- 4. F9 — admin_check_account is executable by anon.
--    It tells an unauthenticated caller whether a Gmail is an active
--    Super Admin that has NOT set a password yet (passwordSet = false).
--    Revoking anon here would break the current first-time "create your
--    password" step on Central management/main.html, so it is NOT changed
--    in this draft. Recommended together with F3 (disable public signups):
--    replace the first-time flow with an invite / password-reset e-mail,
--    then:
--
-- revoke execute on function public.admin_check_account(text) from anon;
-- ---------------------------------------------------------------------
