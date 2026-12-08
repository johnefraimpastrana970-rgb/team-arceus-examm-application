-- =====================================================================
-- Phase 1 — Central Management (Super Admin) on the database.
--
-- Adds (does not change or drop anything from 20261207000000_identity_auth):
--   super_admins            who may use Central Management (by Auth e-mail)
--   student_masterlist      the registrar's central student masterlist
--   teacher_masterlist      the teacher masterlist
--   class_masterlists (+ class_masterlist_students)   teacher-uploaded lists
--   admin_activity          append-only audit log of Super Admin actions
--
-- Security model
--   • RLS is enabled on every table and nothing is granted to anon /
--     authenticated: the browser can never read or write these tables.
--   • The Central Management pages call the admin_* functions below
--     (SECURITY DEFINER). Each one first calls admin__me(), which allows
--     only a signed-in Supabase Auth user whose confirmed e-mail is an
--     active row of super_admins. Everything else is refused.
--   • Masterlist rows are copied into public.portal_identities by
--     triggers, so the existing identifier-auth function (student/teacher
--     sign-in by ID + e-mail code) uses the masterlists. "active" there =
--     enrolled student / active teacher.
--   • Errors are raised as "[CODE] message"; the frontend maps CODE.
--
-- Apply AFTER 20261207000000_identity_auth.sql. Safe to re-run.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------

create table if not exists public.super_admins (
  email text primary key check (email = lower(btrim(email)) and position('@' in email) > 1),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.super_admins (email) values
  ('johnefraimpastrana970@gmail.com'),
  ('gonzalesrobin01@gmail.com')
on conflict (email) do nothing;

create table if not exists public.student_masterlist (
  student_id text primary key check (student_id ~ '^[A-Z0-9][A-Z0-9-]{3,19}$'),
  last_name  text not null check (btrim(last_name) <> '' and length(last_name) <= 60),
  first_name text not null check (btrim(first_name) <> '' and length(first_name) <= 60),
  program    text not null check (btrim(program) <> '' and length(program) <= 80),
  year_level smallint not null check (year_level between 1 and 6),
  section    text not null check (section ~ '^[A-Z]{2,8} - [0-9][A-Z]$'),
  status     text not null default 'enrolled' check (status in ('enrolled', 'inactive', 'on-leave', 'graduated')),
  email      text not null unique check (email = lower(btrim(email)) and email ~ '^[a-z0-9]([a-z0-9._+-]*[a-z0-9])?@gmail\.com$'),
  version    integer not null default 1,
  updated_at timestamptz not null default now(),
  updated_by text not null default ''
);

create table if not exists public.teacher_masterlist (
  employee_id text primary key check (employee_id ~ '^T-[0-9]{4}-[0-9]{4}$'),
  honorific   text not null default '' check (honorific in ('', 'Engr.', 'Dr.', 'Prof.', 'Mr.', 'Ms.', 'Mrs.', 'Arch.')),
  last_name   text not null check (btrim(last_name) <> '' and length(last_name) <= 60),
  first_name  text not null check (btrim(first_name) <> '' and length(first_name) <= 60),
  title       text not null check (btrim(title) <> '' and length(title) <= 60),
  department  text not null check (btrim(department) <> '' and length(department) <= 100),
  status      text not null default 'active' check (status in ('active', 'inactive', 'on-leave', 'separated')),
  email       text not null unique check (email = lower(btrim(email)) and email ~ '^[a-z0-9]([a-z0-9._+-]*[a-z0-9])?@gmail\.com$'),
  version     integer not null default 1,
  updated_at  timestamptz not null default now(),
  updated_by  text not null default ''
);

create table if not exists public.class_masterlists (
  class_id    text primary key,
  teacher_id  text not null,
  class_label text not null,
  file_name   text not null default '',
  uploaded_at timestamptz not null default now(),
  version     integer not null default 1
);

create table if not exists public.class_masterlist_students (
  class_id   text not null references public.class_masterlists (class_id) on delete cascade,
  student_id text not null references public.student_masterlist (student_id) on update cascade,
  primary key (class_id, student_id)
);

create table if not exists public.admin_activity (
  id     bigint generated always as identity primary key,
  at     timestamptz not null default now(),
  actor  text not null,
  action text not null,
  target text not null default '',
  result text not null default 'success'
);

create table if not exists public.admin_idempotency (
  actor_email text not null,
  operation   text not null,
  request_key text not null,
  request_hash text not null,
  response    jsonb not null,
  created_at  timestamptz not null default now(),
  primary key (actor_email, operation, request_key)
);

create index if not exists student_masterlist_name_idx on public.student_masterlist (last_name, first_name);
create index if not exists student_masterlist_program_idx on public.student_masterlist (program);
create index if not exists teacher_masterlist_name_idx on public.teacher_masterlist (last_name, first_name);
create index if not exists class_masterlist_students_student_idx on public.class_masterlist_students (student_id);
create index if not exists admin_activity_at_idx on public.admin_activity (at desc);
create index if not exists admin_idempotency_created_at_idx on public.admin_idempotency (created_at);

alter table public.super_admins enable row level security;
alter table public.student_masterlist enable row level security;
alter table public.teacher_masterlist enable row level security;
alter table public.class_masterlists enable row level security;
alter table public.class_masterlist_students enable row level security;
alter table public.admin_activity enable row level security;
alter table public.admin_idempotency enable row level security;

revoke all on public.super_admins, public.student_masterlist, public.teacher_masterlist,
  public.class_masterlists, public.class_masterlist_students, public.admin_activity, public.admin_idempotency
  from public, anon, authenticated;
grant all on public.super_admins, public.student_masterlist, public.teacher_masterlist,
  public.class_masterlists, public.class_masterlist_students, public.admin_activity, public.admin_idempotency
  to service_role;

-- ---------------------------------------------------------------------
-- 2. Internal helpers (admin__*) — not callable from the browser
-- ---------------------------------------------------------------------

-- The signed-in Super Admin's e-mail, or an error.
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
     and u.email_confirmed_at is not null;
  if v_email is null then
    raise exception '[ADMIN_SESSION_INVALID] Not signed in as an active Super Admin.';
  end if;
  return v_email;
end;
$$;

create or replace function public.admin__log(p_actor text, p_action text, p_target text, p_result text default 'success')
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.admin_activity (actor, action, target, result)
  values (p_actor, p_action, left(coalesce(p_target, ''), 500), coalesce(p_result, 'success'));
$$;

create or replace function public.admin__status_label(p_status text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_status
    when 'enrolled' then 'Enrolled' when 'inactive' then 'Inactive' when 'on-leave' then 'On leave'
    when 'graduated' then 'Graduated' when 'active' then 'Active' when 'separated' then 'Separated'
    else p_status end;
$$;

-- Who already uses this Gmail (student ID or employee ID), other than p_except.
create or replace function public.admin__email_owner(p_email text, p_except text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select s.student_id from public.student_masterlist s where s.email = p_email and s.student_id <> coalesce(p_except, '') limit 1),
    (select t.employee_id from public.teacher_masterlist t where t.email = p_email and t.employee_id <> coalesce(p_except, '') limit 1));
$$;

create or replace function public.admin__clean(p_value text, p_max integer)
returns text
language sql
immutable
set search_path = ''
as $$
  select left(btrim(regexp_replace(coalesce(p_value, ''), '\s+', ' ', 'g')), p_max);
$$;

-- Validate + normalize one student. -> { rec: {...}, problems: [...] }
create or replace function public.admin__check_student(r jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_id   text := upper(regexp_replace(coalesce(r->>'studentId', ''), '\s', '', 'g'));
  v_ln   text := public.admin__clean(r->>'lastName', 60);
  v_fn   text := public.admin__clean(r->>'firstName', 60);
  v_prog text := public.admin__clean(r->>'program', 80);
  v_yl_t text := btrim(coalesce(r->>'yearLevel', ''));
  v_yl   integer;
  v_sec  text := upper(btrim(coalesce(r->>'section', '')));
  v_st   text := lower(btrim(coalesce(nullif(r->>'status', ''), 'enrolled')));
  v_em   text := lower(btrim(coalesce(nullif(r->>'email', ''), r->>'gclassEmail', '')));
  p      text[] := '{}';
begin
  if v_id !~ '^[A-Z0-9][A-Z0-9-]{3,19}$' then p := array_append(p, 'Student ID must be 4–20 letters, digits or hyphens.'); end if;
  if v_ln = '' or v_ln !~ '^[[:alpha:]][[:alpha:] .''-]*$' then p := array_append(p, 'Last name is required (letters, spaces, . '' - only).'); end if;
  if v_fn = '' or v_fn !~ '^[[:alpha:]][[:alpha:] .''-]*$' then p := array_append(p, 'First name is required (letters, spaces, . '' - only).'); end if;
  if v_prog = '' then p := array_append(p, 'Program is required.'); end if;
  if v_yl_t ~ '^[0-9]{1,2}$' then v_yl := v_yl_t::integer; end if;
  if v_yl is null or v_yl < 1 or v_yl > 6 then p := array_append(p, 'Year level must be 1 to 6.'); end if;
  v_sec := regexp_replace(v_sec, '^([A-Z]{2,8})\s*-?\s*([0-9][A-Z])$', '\1 - \2');
  if v_sec !~ '^[A-Z]{2,8} - [0-9][A-Z]$' then p := array_append(p, 'Section must look like BSCE - 3A.'); end if;
  if v_st not in ('enrolled', 'inactive', 'on-leave', 'graduated') then p := array_append(p, 'Status must be one of: enrolled, inactive, on-leave, graduated.'); end if;
  if v_em !~ '^[a-z0-9]([a-z0-9._+-]*[a-z0-9])?@gmail\.com$' then p := array_append(p, 'Gmail: enter a valid @gmail.com address.'); end if;
  return jsonb_build_object(
    'rec', jsonb_build_object('student_id', v_id, 'last_name', v_ln, 'first_name', v_fn, 'program', v_prog,
                              'year_level', v_yl, 'section', v_sec, 'status', v_st, 'email', v_em),
    'problems', to_jsonb(p));
end;
$$;

-- Validate + normalize one teacher. -> { rec: {...}, problems: [...] }
create or replace function public.admin__check_teacher(r jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_id   text := upper(regexp_replace(coalesce(r->>'employeeId', ''), '\s', '', 'g'));
  v_hon  text := btrim(coalesce(r->>'honorific', ''));
  v_ln   text := public.admin__clean(r->>'lastName', 60);
  v_fn   text := public.admin__clean(r->>'firstName', 60);
  v_ti   text := public.admin__clean(r->>'title', 60);
  v_dep  text := public.admin__clean(r->>'department', 100);
  v_st   text := lower(btrim(coalesce(nullif(r->>'status', ''), 'active')));
  v_em   text := lower(btrim(coalesce(r->>'email', '')));
  p      text[] := '{}';
begin
  if v_id !~ '^T-[0-9]{4}-[0-9]{4}$' then p := array_append(p, 'Employee ID must look like T-2026-0001.'); end if;
  if not (v_hon = any (array['', 'Engr.', 'Dr.', 'Prof.', 'Mr.', 'Ms.', 'Mrs.', 'Arch.'])) then
    p := array_append(p, 'Honorific must be blank or one of: Engr., Dr., Prof., Mr., Ms., Mrs., Arch.');
  end if;
  if v_ln = '' or v_ln !~ '^[[:alpha:]][[:alpha:] .''-]*$' then p := array_append(p, 'Last name is required (letters, spaces, . '' - only).'); end if;
  if v_fn = '' or v_fn !~ '^[[:alpha:]][[:alpha:] .''-]*$' then p := array_append(p, 'First name is required (letters, spaces, . '' - only).'); end if;
  if v_ti = '' then p := array_append(p, 'Title / position is required.'); end if;
  if v_dep = '' then p := array_append(p, 'Department is required.'); end if;
  if v_st not in ('active', 'inactive', 'on-leave', 'separated') then p := array_append(p, 'Status must be one of: active, inactive, on-leave, separated.'); end if;
  if v_em !~ '^[a-z0-9]([a-z0-9._+-]*[a-z0-9])?@gmail\.com$' then p := array_append(p, 'Gmail: enter a valid @gmail.com address.'); end if;
  return jsonb_build_object(
    'rec', jsonb_build_object('employee_id', v_id, 'honorific', v_hon, 'last_name', v_ln, 'first_name', v_fn,
                              'title', v_ti, 'department', v_dep, 'status', v_st, 'email', v_em),
    'problems', to_jsonb(p));
end;
$$;

create or replace function public.admin__student_changes(cur public.student_masterlist, rec jsonb)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array_remove(array[
    case when cur.last_name  is distinct from rec->>'last_name'  then 'lastName' end,
    case when cur.first_name is distinct from rec->>'first_name' then 'firstName' end,
    case when cur.program    is distinct from rec->>'program'    then 'program' end,
    case when cur.year_level::text is distinct from rec->>'year_level' then 'yearLevel' end,
    case when cur.section    is distinct from rec->>'section'    then 'section' end,
    case when cur.status     is distinct from rec->>'status'     then 'status' end,
    case when cur.email      is distinct from rec->>'email'      then 'gclassEmail' end
  ], null);
$$;

create or replace function public.admin__teacher_changes(cur public.teacher_masterlist, rec jsonb)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array_remove(array[
    case when cur.honorific  is distinct from rec->>'honorific'  then 'honorific' end,
    case when cur.last_name  is distinct from rec->>'last_name'  then 'lastName' end,
    case when cur.first_name is distinct from rec->>'first_name' then 'firstName' end,
    case when cur.title      is distinct from rec->>'title'      then 'title' end,
    case when cur.department is distinct from rec->>'department' then 'department' end,
    case when cur.status     is distinct from rec->>'status'     then 'status' end,
    case when cur.email      is distinct from rec->>'email'      then 'email' end
  ], null);
$$;

create or replace function public.admin__upsert_student(rec jsonb, p_by text)
returns public.student_masterlist
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.student_masterlist;
begin
  insert into public.student_masterlist as t
    (student_id, last_name, first_name, program, year_level, section, status, email, version, updated_at, updated_by)
  values (rec->>'student_id', rec->>'last_name', rec->>'first_name', rec->>'program', (rec->>'year_level')::smallint,
          rec->>'section', rec->>'status', rec->>'email', 1, now(), p_by)
  on conflict (student_id) do update
    set last_name = excluded.last_name, first_name = excluded.first_name, program = excluded.program,
        year_level = excluded.year_level, section = excluded.section, status = excluded.status, email = excluded.email,
        version = t.version + 1, updated_at = now(), updated_by = p_by
  returning * into v_row;
  return v_row;
end;
$$;

create or replace function public.admin__upsert_teacher(rec jsonb, p_by text)
returns public.teacher_masterlist
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.teacher_masterlist;
begin
  insert into public.teacher_masterlist as t
    (employee_id, honorific, last_name, first_name, title, department, status, email, version, updated_at, updated_by)
  values (rec->>'employee_id', rec->>'honorific', rec->>'last_name', rec->>'first_name', rec->>'title',
          rec->>'department', rec->>'status', rec->>'email', 1, now(), p_by)
  on conflict (employee_id) do update
    set honorific = excluded.honorific, last_name = excluded.last_name, first_name = excluded.first_name,
        title = excluded.title, department = excluded.department, status = excluded.status, email = excluded.email,
        version = t.version + 1, updated_at = now(), updated_by = p_by
  returning * into v_row;
  return v_row;
end;
$$;

create or replace function public.admin__teacher_name(t public.teacher_masterlist)
returns text
language sql
immutable
set search_path = ''
as $$
  select btrim(concat_ws(' ', nullif(t.honorific, ''), t.first_name, t.last_name));
$$;

-- JSON shape used by the Student Masterlist page.
create or replace function public.admin__student_json(s public.student_masterlist, p_full boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid; v_uemail text; v_created timestamptz; j jsonb;
begin
  select i.auth_user_id into v_uid from public.portal_identities i where i.portal = 'student' and i.external_id = s.student_id;
  if v_uid is not null then
    select lower(u.email), u.created_at into v_uemail, v_created from auth.users u where u.id = v_uid;
  end if;
  j := jsonb_build_object(
    'studentId', s.student_id, 'lastName', s.last_name, 'firstName', s.first_name,
    'fullName', s.last_name || ', ' || s.first_name, 'program', s.program, 'yearLevel', s.year_level,
    'section', s.section, 'status', s.status, 'statusLabel', public.admin__status_label(s.status),
    'gclassEmail', s.email, 'version', s.version, 'updatedAt', s.updated_at, 'updatedBy', s.updated_by,
    'account', jsonb_build_object(
      'activated', v_uid is not null, 'activatedAt', v_created,
      'via', case when v_uid is not null then 'central-masterlist' end,
      'emailDiffers', coalesce(v_uemail is not null and v_uemail <> s.email, false)));
  if p_full then
    j := j || jsonb_build_object('classMasterlists', coalesce((
      select jsonb_agg(c.class_label order by c.class_label)
        from public.class_masterlist_students cs join public.class_masterlists c on c.class_id = cs.class_id
       where cs.student_id = s.student_id), '[]'::jsonb));
  end if;
  return j;
end;
$$;

-- JSON shape used by the Teacher Masterlist page.
create or replace function public.admin__teacher_json(t public.teacher_masterlist, p_full boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid; v_first timestamptz; v_last timestamptz; j jsonb;
begin
  select i.auth_user_id into v_uid from public.portal_identities i where i.portal = 'teacher' and i.external_id = t.employee_id;
  if v_uid is not null then
    select u.created_at, u.last_sign_in_at into v_first, v_last from auth.users u where u.id = v_uid;
  end if;
  j := jsonb_build_object(
    'employeeId', t.employee_id, 'honorific', t.honorific, 'lastName', t.last_name, 'firstName', t.first_name,
    'fullName', public.admin__teacher_name(t), 'sortName', t.last_name || ', ' || t.first_name,
    'title', t.title, 'department', t.department, 'status', t.status, 'statusLabel', public.admin__status_label(t.status),
    'email', t.email, 'version', t.version, 'updatedAt', t.updated_at, 'updatedBy', t.updated_by,
    'portal', jsonb_build_object('signedIn', v_uid is not null, 'firstSignInAt', v_first, 'lastSignInAt', v_last));
  if p_full then
    j := j || jsonb_build_object('classMasterlists', coalesce((
      select jsonb_agg(c.class_label order by c.class_label) from public.class_masterlists c where c.teacher_id = t.employee_id), '[]'::jsonb));
  end if;
  return j;
end;
$$;

create or replace function public.admin__like(p_q text)
returns text
language sql
immutable
set search_path = ''
as $$
  select '%' || replace(replace(replace(lower(btrim(coalesce(p_q, ''))), '\', '\\'), '%', '\%'), '_', '\_') || '%';
$$;

create or replace function public.admin__student_matches(s public.student_masterlist, p_like text, p_status text, p_program text, p_account text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (coalesce(p_status, '') = '' or s.status = p_status)
     and (coalesce(p_program, '') = '' or s.program = p_program)
     and (p_like = '%%' or lower(concat_ws(' | ', s.student_id, s.first_name || ' ' || s.last_name,
            s.last_name || ' ' || s.first_name, s.last_name || ', ' || s.first_name, s.section, s.email)) like p_like)
     and (coalesce(p_account, '') = ''
          or (p_account = 'activated') = exists (select 1 from public.portal_identities i
                where i.portal = 'student' and i.external_id = s.student_id and i.auth_user_id is not null));
$$;

create or replace function public.admin__teacher_matches(t public.teacher_masterlist, p_like text, p_status text, p_department text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select (coalesce(p_status, '') = '' or t.status = p_status)
     and (coalesce(p_department, '') = '' or t.department = p_department)
     and (p_like = '%%' or lower(concat_ws(' | ', t.employee_id, t.first_name || ' ' || t.last_name,
            t.last_name || ' ' || t.first_name, t.title, t.department, t.email)) like p_like);
$$;

-- ---------------------------------------------------------------------
-- 3. Keep portal_identities (used by the identifier-auth sign-in) in step
-- ---------------------------------------------------------------------

create or replace function public.student_masterlist_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.portal_identities as current_identity
    (portal, external_id, email, display_name, attributes, active, updated_at)
  values ('student', new.student_id, new.email, new.first_name || ' ' || new.last_name,
          jsonb_build_object('lastName', new.last_name, 'firstName', new.first_name, 'program', new.program,
                             'yearLevel', new.year_level, 'section', new.section, 'status', new.status),
          new.status = 'enrolled', now())
  on conflict (portal, external_id) do update
    set email = case when current_identity.auth_user_id is null then excluded.email else current_identity.email end,
        display_name = excluded.display_name, attributes = excluded.attributes,
        active = excluded.active, updated_at = now();
  return new;
end;
$$;

create or replace function public.teacher_masterlist_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.portal_identities as current_identity
    (portal, external_id, email, display_name, attributes, active, updated_at)
  values ('teacher', new.employee_id, new.email, public.admin__teacher_name(new),
          jsonb_build_object('honorific', new.honorific, 'lastName', new.last_name, 'firstName', new.first_name,
                             'title', new.title, 'department', new.department, 'status', new.status),
          new.status = 'active', now())
  on conflict (portal, external_id) do update
    set email = case when current_identity.auth_user_id is null then excluded.email else current_identity.email end,
        display_name = excluded.display_name, attributes = excluded.attributes,
        active = excluded.active, updated_at = now();
  return new;
end;
$$;

drop trigger if exists student_masterlist_sync on public.student_masterlist;
create trigger student_masterlist_sync after insert or update on public.student_masterlist
  for each row execute function public.student_masterlist_sync();

drop trigger if exists teacher_masterlist_sync on public.teacher_masterlist;
create trigger teacher_masterlist_sync after insert or update on public.teacher_masterlist
  for each row execute function public.teacher_masterlist_sync();

-- ---------------------------------------------------------------------
-- 4. API for the Central Management pages (admin_*)
-- ---------------------------------------------------------------------

create or replace function public.admin_profile()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
begin
  return jsonb_build_object(
    'adminId', v_me, 'email', v_me, 'fullName', v_me, 'office', 'Super Admin', 'role', 'super-admin',
    'maskedEmail', left(v_me, 2) || '•••••@' || split_part(v_me, '@', 2),
    'access', jsonb_build_array('dashboard', 'students.read', 'students.write', 'students.import', 'students.export',
      'teachers.read', 'teachers.write', 'teachers.import', 'teachers.export', 'class-masterlists.read', 'activity.read'));
end;
$$;

create or replace function public.admin_check_account(p_email text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_password_set boolean := true;
begin
  if exists (select 1 from public.super_admins where email = v_email and active) then
    select coalesce(length(u.encrypted_password) > 0, false)
      into v_password_set
      from auth.users u
     where lower(u.email) = v_email;
    if not found then v_password_set := false; end if;
  end if;
  return jsonb_build_object('email', v_email, 'passwordSet', v_password_set);
end;
$$;

create or replace function public.admin_record_sign_in()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
begin
  perform public.admin__log(v_me, 'auth.sign-in', 'Central Management');
  return public.admin_profile();
end;
$$;

create or replace function public.admin_record_event(p_action text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
begin
  if p_action not in ('auth.sign-out', 'auth.password-set', 'auth.password-change') then
    raise exception '[VALIDATION] Unknown event.';
  end if;
  perform public.admin__log(v_me, p_action, 'Central Management');
end;
$$;

create or replace function public.admin_list_admins()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'adminId', a.email,
      'email', a.email,
      'active', a.active,
      'passwordSet', coalesce(length(u.encrypted_password) > 0, false),
      'passwordSetAt', u.updated_at,
      'isMe', a.email = v_me
    ) order by a.email)
    from public.super_admins a
    left join auth.users u on lower(u.email) = a.email
  ), '[]'::jsonb);
end;
$$;



create or replace function public.admin_password_reset_target(p_admin_id text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_target text := lower(btrim(coalesce(p_admin_id, '')));
begin
  if v_target = v_me then
    raise exception '[NOT_ALLOWED] You cannot reset your own password here.';
  end if;
  if not exists (select 1 from public.super_admins where email = v_target and active) then
    raise exception '[NOT_FOUND] This active Super Admin account was not found.';
  end if;
  perform public.admin__log(v_me, 'auth.password-reset-request', v_target);
  return v_target;
end;
$$;

create or replace function public.admin_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_students integer; v_enrolled integer; v_activated integer; v_teachers integer; v_active_t integer; v_signed_t integer;
  v_lists integer; v_attention integer;
begin
  select count(*), count(*) filter (where status = 'enrolled') into v_students, v_enrolled from public.student_masterlist;
  select count(*) into v_activated from public.student_masterlist s
    join public.portal_identities i on i.portal = 'student' and i.external_id = s.student_id and i.auth_user_id is not null;
  select count(*), count(*) filter (where status = 'active') into v_teachers, v_active_t from public.teacher_masterlist;
  select count(*) into v_signed_t from public.teacher_masterlist t
    join public.portal_identities i on i.portal = 'teacher' and i.external_id = t.employee_id and i.auth_user_id is not null;
  select count(*) into v_lists from public.class_masterlists;
  select count(distinct cs.class_id) into v_attention from public.class_masterlist_students cs
    left join public.student_masterlist s on s.student_id = cs.student_id where coalesce(s.status, '') <> 'enrolled';
  return jsonb_build_object(
    'totals', jsonb_build_object('students', v_students, 'enrolled', v_enrolled, 'inactive', v_students - v_enrolled,
      'activated', v_activated, 'notActivated', v_students - v_activated, 'classMasterlists', v_lists,
      'classMasterlistsNeedingAttention', v_attention, 'teachers', v_teachers, 'activeTeachers', v_active_t,
      'teachersSignedIn', v_signed_t),
    'programs', coalesce((select jsonb_agg(jsonb_build_object('program', x.program, 'count', x.n) order by x.program)
                            from (select program, count(*) as n from public.student_masterlist group by program) x), '[]'::jsonb),
    'activity', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'actor', a.actor, 'action', a.action,
                            'target', a.target, 'result', a.result, 'at', a.at) order by a.at desc, a.id desc)
                            from (select * from public.admin_activity order by at desc, id desc limit 6) a), '[]'::jsonb));
end;
$$;

-- ---- students --------------------------------------------------------

create or replace function public.admin_list_students(p_q text default null, p_status text default null, p_program text default null,
                                                     p_account text default null, p_page integer default 1, p_page_size integer default 25)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_like text := public.admin__like(p_q);
  v_size integer := least(100, greatest(5, coalesce(p_page_size, 25)));
  v_total integer; v_pages integer; v_page integer; v_items jsonb;
begin
  select count(*) into v_total from public.student_masterlist s
   where public.admin__student_matches(s, v_like, p_status, p_program, p_account);
  v_pages := greatest(1, ceil(v_total::numeric / v_size)::integer);
  v_page := least(v_pages, greatest(1, coalesce(p_page, 1)));
  select coalesce(jsonb_agg(public.admin__student_json(x.s, false) order by (x.s).last_name, (x.s).first_name, (x.s).student_id), '[]'::jsonb)
    into v_items
    from (select s from public.student_masterlist s
           where public.admin__student_matches(s, v_like, p_status, p_program, p_account)
           order by s.last_name, s.first_name, s.student_id
           limit v_size offset (v_page - 1) * v_size) x;
  return jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pages', v_pages, 'pageSize', v_size,
    'programs', coalesce((select jsonb_agg(distinct program order by program) from public.student_masterlist), '[]'::jsonb));
end;
$$;

create or replace function public.admin_get_student(p_student_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_row public.student_masterlist;
begin
  select * into v_row from public.student_masterlist where student_id = upper(btrim(coalesce(p_student_id, '')));
  if not found then raise exception '[NOT_FOUND] No student with this ID is on the central masterlist.'; end if;
  perform public.admin__log(v_me, 'student.view', v_row.student_id);
  return public.admin__student_json(v_row, true);
end;
$$;

create or replace function public.admin_save_student(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_chk jsonb; v_rec jsonb; v_cur public.student_masterlist; v_had boolean; v_saved public.student_masterlist;
  v_create boolean := coalesce((p->>'create')::boolean, false);
  v_base integer := case when coalesce(p->>'baseVersion', '') ~ '^[0-9]+$' then (p->>'baseVersion')::integer end;
  v_owner text; v_changes text[] := '{}'; v_warnings text[] := '{}';
begin
  v_chk := public.admin__check_student(p);
  if jsonb_array_length(v_chk->'problems') > 0 then raise exception '[VALIDATION] %', v_chk->'problems'->>0; end if;
  v_rec := v_chk->'rec';
  select * into v_cur from public.student_masterlist where student_id = v_rec->>'student_id' for update;
  v_had := found;
  if v_create and v_had then raise exception '[DUPLICATE] Student ID % is already on the masterlist.', v_rec->>'student_id'; end if;
  if not v_create and not v_had then raise exception '[NOT_FOUND] No student with this ID is on the central masterlist.'; end if;
  if v_had and v_base is not null and v_base <> v_cur.version then
    raise exception '[VERSION_CONFLICT] This record was changed somewhere else after you opened it. Your changes were not saved.';
  end if;
  v_owner := public.admin__email_owner(v_rec->>'email', v_rec->>'student_id');
  if v_owner is not null then raise exception '[EMAIL_IN_USE] This Gmail is already on a masterlist for %.', v_owner; end if;
  if v_had then
    v_changes := public.admin__student_changes(v_cur, v_rec);
    if 'gclassEmail' = any (v_changes) and exists (select 1 from public.portal_identities i
         where i.portal = 'student' and i.external_id = v_cur.student_id and i.auth_user_id is not null) then
      v_warnings := array_append(v_warnings, v_cur.student_id || ': this student has already signed in. Their sign-in account keeps its current e-mail until it is changed in Supabase Auth.');
    end if;
  end if;
  if not v_had or cardinality(v_changes) > 0 then v_saved := public.admin__upsert_student(v_rec, v_me); else v_saved := v_cur; end if;
  perform public.admin__log(v_me, case when v_had then 'masterlist.edit' else 'masterlist.add' end,
    v_saved.student_id || case when v_had then ' · ' || coalesce(nullif(array_to_string(v_changes, ', '), ''), 'no changes') else '' end);
  return jsonb_build_object('student', public.admin__student_json(v_saved, true), 'warnings', to_jsonb(v_warnings));
end;
$$;

create or replace function public.admin_import_students(p_rows jsonb, p_apply boolean default false,
                                                        p_file_name text default 'masterlist.csv',
                                                        p_idempotency_key text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_file text := left(coalesce(nullif(btrim(p_file_name), ''), 'masterlist.csv'), 150);
  v_key text;
  v_request jsonb;
  v_request_hash text;
  v_existing_hash text;
  v_existing_response jsonb;
  v_response jsonb;
  v_item record; v_chk jsonb; v_rec jsonb; v_problems jsonb; v_cur public.student_masterlist;
  v_line integer; v_id text; v_em text; v_owner text; v_changes text[]; v_file_ids text[];
  v_seen_id jsonb := '{}'; v_seen_em jsonb := '{}';
  v_added jsonb := '[]'; v_updated jsonb := '[]'; v_errors jsonb := '[]'; v_warnings jsonb := '[]'; v_writes jsonb := '[]';
  v_unchanged integer := 0;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception '[VALIDATION] The file has no student rows.';
  end if;
  if jsonb_array_length(p_rows) > 5000 then raise exception '[VALIDATION] Import at most 5000 students per file.'; end if;
  if coalesce(p_apply, false) then
    v_key := nullif(btrim(coalesce(p_idempotency_key, '')), '');
    if v_key is null or length(v_key) > 100 then raise exception '[VALIDATION] A valid import retry key is required.'; end if;
    v_request := jsonb_build_object('rows', p_rows, 'fileName', v_file);
    v_request_hash := md5(v_request::text);
    perform pg_advisory_xact_lock(hashtext(v_me), hashtext(v_key));
    select request_hash, response into v_existing_hash, v_existing_response
      from public.admin_idempotency
     where actor_email = v_me and operation = 'students.import' and request_key = v_key;
    if found then
      if v_existing_hash is distinct from v_request_hash then raise exception '[IDEMPOTENCY_MISMATCH] This import key was already used for a different file.'; end if;
      return v_existing_response;
    end if;
  end if;
  select array_agg(upper(regexp_replace(coalesce(v->>'studentId', ''), '\s', '', 'g'))) into v_file_ids from jsonb_array_elements(p_rows) v;

  for v_item in select e.value as v, e.ordinality as n from jsonb_array_elements(p_rows) with ordinality e loop
    v_line := case when coalesce(v_item.v->>'line', '') ~ '^[0-9]{1,7}$' then (v_item.v->>'line')::integer else v_item.n::integer + 1 end;
    v_chk := public.admin__check_student(v_item.v);
    v_rec := v_chk->'rec'; v_problems := v_chk->'problems';
    v_id := v_rec->>'student_id'; v_em := v_rec->>'email';
    if v_id <> '' and (v_seen_id ? v_id) then
      v_problems := v_problems || jsonb_build_array('Student ID listed more than once (first on line ' || (v_seen_id->>v_id) || ').');
    end if;
    if v_em <> '' and (v_seen_em ? v_em) and (v_seen_em->v_em->>'id') <> v_id then
      v_problems := v_problems || jsonb_build_array('Gmail listed for another student on line ' || (v_seen_em->v_em->>'line') || '.');
    end if;
    v_owner := case when v_em <> '' then public.admin__email_owner(v_em, v_id) end;
    if v_owner is not null and not (v_owner = any (v_file_ids)) then
      v_problems := v_problems || jsonb_build_array('Gmail is already on a masterlist for ' || v_owner || '.');
    end if;
    if v_id <> '' and not (v_seen_id ? v_id) then v_seen_id := v_seen_id || jsonb_build_object(v_id, v_line); end if;
    if v_em <> '' and not (v_seen_em ? v_em) then v_seen_em := v_seen_em || jsonb_build_object(v_em, jsonb_build_object('id', v_id, 'line', v_line)); end if;

    if jsonb_array_length(v_problems) > 0 then
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('line', v_line, 'studentId', coalesce(nullif(v_id, ''), '—'), 'problems', v_problems));
      continue;
    end if;
    select * into v_cur from public.student_masterlist where student_id = v_id;
    if not found then
      v_added := v_added || jsonb_build_array(jsonb_build_object('line', v_line, 'studentId', v_id, 'fullName', (v_rec->>'last_name') || ', ' || (v_rec->>'first_name')));
      v_writes := v_writes || jsonb_build_array(v_rec);
    else
      v_changes := public.admin__student_changes(v_cur, v_rec);
      if cardinality(v_changes) = 0 then v_unchanged := v_unchanged + 1; continue; end if;
      v_updated := v_updated || jsonb_build_array(jsonb_build_object('line', v_line, 'studentId', v_id,
        'fullName', (v_rec->>'last_name') || ', ' || (v_rec->>'first_name'), 'fields', to_jsonb(v_changes)));
      v_writes := v_writes || jsonb_build_array(v_rec);
      if 'gclassEmail' = any (v_changes) and exists (select 1 from public.portal_identities i
           where i.portal = 'student' and i.external_id = v_id and i.auth_user_id is not null) then
        v_warnings := v_warnings || jsonb_build_array(v_id || ': already signed in; their sign-in account keeps its current e-mail.');
      end if;
    end if;
  end loop;

  if not coalesce(p_apply, false) then
    perform public.admin__log(v_me, 'masterlist.preview', v_file || ' · ' || jsonb_array_length(v_added) || ' new, '
      || jsonb_array_length(v_updated) || ' updated, ' || jsonb_array_length(v_errors) || ' errors');
    return jsonb_build_object('applied', false, 'added', v_added, 'updated', v_updated, 'unchanged', v_unchanged,
      'errors', v_errors, 'warnings', v_warnings);
  end if;
  if jsonb_array_length(v_writes) = 0 then
    raise exception '[NOTHING_TO_IMPORT] %', case when jsonb_array_length(v_errors) > 0
      then 'Every row has a problem, so nothing was imported.' else 'Every row already matches the masterlist. Nothing to import.' end;
  end if;
  for v_item in select e.value as v, 0 as n from jsonb_array_elements(v_writes) e loop
    perform public.admin__upsert_student(v_item.v, v_me || ' (import)');
  end loop;
  perform public.admin__log(v_me, 'masterlist.import', v_file || ' · ' || jsonb_array_length(v_added) || ' added, '
    || jsonb_array_length(v_updated) || ' updated, ' || jsonb_array_length(v_errors) || ' skipped');
  v_response := jsonb_build_object('applied', true, 'added', v_added, 'updated', v_updated, 'unchanged', v_unchanged,
    'errors', v_errors, 'warnings', v_warnings);
  insert into public.admin_idempotency (actor_email, operation, request_key, request_hash, response)
  values (v_me, 'students.import', v_key, v_request_hash, v_response);
  return v_response;
end;
$$;

create or replace function public.admin_export_students()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_rows jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_array(student_id, last_name, first_name, program, year_level, section, status, email)
                            order by student_id), '[]'::jsonb)
    into v_rows from public.student_masterlist;
  perform public.admin__log(v_me, 'masterlist.export', jsonb_array_length(v_rows) || ' students');
  return v_rows;
end;
$$;

-- ---- teachers --------------------------------------------------------

create or replace function public.admin_list_teachers(p_q text default null, p_status text default null, p_department text default null,
                                                     p_page integer default 1, p_page_size integer default 25)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_like text := public.admin__like(p_q);
  v_size integer := least(100, greatest(5, coalesce(p_page_size, 25)));
  v_total integer; v_pages integer; v_page integer; v_items jsonb;
begin
  select count(*) into v_total from public.teacher_masterlist t
   where public.admin__teacher_matches(t, v_like, p_status, p_department);
  v_pages := greatest(1, ceil(v_total::numeric / v_size)::integer);
  v_page := least(v_pages, greatest(1, coalesce(p_page, 1)));
  select coalesce(jsonb_agg(public.admin__teacher_json(x.t, false) order by (x.t).last_name, (x.t).first_name, (x.t).employee_id), '[]'::jsonb)
    into v_items
    from (select t from public.teacher_masterlist t
           where public.admin__teacher_matches(t, v_like, p_status, p_department)
           order by t.last_name, t.first_name, t.employee_id
           limit v_size offset (v_page - 1) * v_size) x;
  return jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pages', v_pages, 'pageSize', v_size,
    'departments', coalesce((select jsonb_agg(distinct department order by department) from public.teacher_masterlist), '[]'::jsonb));
end;
$$;

create or replace function public.admin_get_teacher(p_employee_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_row public.teacher_masterlist;
begin
  select * into v_row from public.teacher_masterlist where employee_id = upper(btrim(coalesce(p_employee_id, '')));
  if not found then raise exception '[NOT_FOUND] No teacher with this Employee ID is on the teacher masterlist.'; end if;
  perform public.admin__log(v_me, 'teacher.view', v_row.employee_id);
  return public.admin__teacher_json(v_row, true);
end;
$$;

create or replace function public.admin_save_teacher(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_chk jsonb; v_rec jsonb; v_cur public.teacher_masterlist; v_had boolean; v_saved public.teacher_masterlist;
  v_create boolean := coalesce((p->>'create')::boolean, false);
  v_base integer := case when coalesce(p->>'baseVersion', '') ~ '^[0-9]+$' then (p->>'baseVersion')::integer end;
  v_owner text; v_changes text[] := '{}'; v_warnings text[] := '{}';
begin
  v_chk := public.admin__check_teacher(p);
  if jsonb_array_length(v_chk->'problems') > 0 then raise exception '[VALIDATION] %', v_chk->'problems'->>0; end if;
  v_rec := v_chk->'rec';
  select * into v_cur from public.teacher_masterlist where employee_id = v_rec->>'employee_id' for update;
  v_had := found;
  if v_create and v_had then raise exception '[DUPLICATE] Employee ID % is already on the teacher masterlist.', v_rec->>'employee_id'; end if;
  if not v_create and not v_had then raise exception '[NOT_FOUND] No teacher with this Employee ID is on the teacher masterlist.'; end if;
  if v_had and v_base is not null and v_base <> v_cur.version then
    raise exception '[VERSION_CONFLICT] This record was changed somewhere else after you opened it. Your changes were not saved.';
  end if;
  v_owner := public.admin__email_owner(v_rec->>'email', v_rec->>'employee_id');
  if v_owner is not null then raise exception '[EMAIL_IN_USE] This Gmail is already on a masterlist for %.', v_owner; end if;
  if v_had then
    v_changes := public.admin__teacher_changes(v_cur, v_rec);
    if v_cur.status = 'active' and v_rec->>'status' <> 'active' then
      v_warnings := array_append(v_warnings, v_cur.employee_id || ' can no longer sign in to the Teacher Portal. Their classes and examinations are kept.');
    end if;
  end if;
  if not v_had or cardinality(v_changes) > 0 then v_saved := public.admin__upsert_teacher(v_rec, v_me); else v_saved := v_cur; end if;
  perform public.admin__log(v_me, case when v_had then 'teachers.edit' else 'teachers.add' end,
    v_saved.employee_id || case when v_had then ' · ' || coalesce(nullif(array_to_string(v_changes, ', '), ''), 'no changes') else '' end);
  return jsonb_build_object('teacher', public.admin__teacher_json(v_saved, true), 'warnings', to_jsonb(v_warnings));
end;
$$;

create or replace function public.admin_import_teachers(p_rows jsonb, p_apply boolean default false,
                                                        p_file_name text default 'teachers.csv',
                                                        p_idempotency_key text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_file text := left(coalesce(nullif(btrim(p_file_name), ''), 'teachers.csv'), 150);
  v_key text;
  v_request jsonb;
  v_request_hash text;
  v_existing_hash text;
  v_existing_response jsonb;
  v_response jsonb;
  v_item record; v_chk jsonb; v_rec jsonb; v_problems jsonb; v_cur public.teacher_masterlist;
  v_line integer; v_id text; v_em text; v_owner text; v_changes text[]; v_file_ids text[];
  v_seen_id jsonb := '{}'; v_seen_em jsonb := '{}';
  v_added jsonb := '[]'; v_updated jsonb := '[]'; v_errors jsonb := '[]'; v_warnings jsonb := '[]'; v_writes jsonb := '[]';
  v_unchanged integer := 0;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception '[VALIDATION] The file has no teacher rows.';
  end if;
  if jsonb_array_length(p_rows) > 2000 then raise exception '[VALIDATION] Import at most 2000 teachers per file.'; end if;
  if coalesce(p_apply, false) then
    v_key := nullif(btrim(coalesce(p_idempotency_key, '')), '');
    if v_key is null or length(v_key) > 100 then raise exception '[VALIDATION] A valid import retry key is required.'; end if;
    v_request := jsonb_build_object('rows', p_rows, 'fileName', v_file);
    v_request_hash := md5(v_request::text);
    perform pg_advisory_xact_lock(hashtext(v_me), hashtext(v_key));
    select request_hash, response into v_existing_hash, v_existing_response
      from public.admin_idempotency
     where actor_email = v_me and operation = 'teachers.import' and request_key = v_key;
    if found then
      if v_existing_hash is distinct from v_request_hash then raise exception '[IDEMPOTENCY_MISMATCH] This import key was already used for a different file.'; end if;
      return v_existing_response;
    end if;
  end if;
  select array_agg(upper(regexp_replace(coalesce(v->>'employeeId', ''), '\s', '', 'g'))) into v_file_ids from jsonb_array_elements(p_rows) v;

  for v_item in select e.value as v, e.ordinality as n from jsonb_array_elements(p_rows) with ordinality e loop
    v_line := case when coalesce(v_item.v->>'line', '') ~ '^[0-9]{1,7}$' then (v_item.v->>'line')::integer else v_item.n::integer + 1 end;
    v_chk := public.admin__check_teacher(v_item.v);
    v_rec := v_chk->'rec'; v_problems := v_chk->'problems';
    v_id := v_rec->>'employee_id'; v_em := v_rec->>'email';
    if v_id <> '' and (v_seen_id ? v_id) then
      v_problems := v_problems || jsonb_build_array('Employee ID listed more than once (first on line ' || (v_seen_id->>v_id) || ').');
    end if;
    if v_em <> '' and (v_seen_em ? v_em) and (v_seen_em->v_em->>'id') <> v_id then
      v_problems := v_problems || jsonb_build_array('Gmail listed for another teacher on line ' || (v_seen_em->v_em->>'line') || '.');
    end if;
    v_owner := case when v_em <> '' then public.admin__email_owner(v_em, v_id) end;
    if v_owner is not null and not (v_owner = any (v_file_ids)) then
      v_problems := v_problems || jsonb_build_array('Gmail is already on a masterlist for ' || v_owner || '.');
    end if;
    if v_id <> '' and not (v_seen_id ? v_id) then v_seen_id := v_seen_id || jsonb_build_object(v_id, v_line); end if;
    if v_em <> '' and not (v_seen_em ? v_em) then v_seen_em := v_seen_em || jsonb_build_object(v_em, jsonb_build_object('id', v_id, 'line', v_line)); end if;

    if jsonb_array_length(v_problems) > 0 then
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('line', v_line, 'studentId', coalesce(nullif(v_id, ''), '—'), 'problems', v_problems));
      continue;
    end if;
    select * into v_cur from public.teacher_masterlist where employee_id = v_id;
    if not found then
      v_added := v_added || jsonb_build_array(jsonb_build_object('line', v_line, 'studentId', v_id,
        'fullName', btrim(concat_ws(' ', nullif(v_rec->>'honorific', ''), v_rec->>'first_name', v_rec->>'last_name'))));
      v_writes := v_writes || jsonb_build_array(v_rec);
    else
      v_changes := public.admin__teacher_changes(v_cur, v_rec);
      if cardinality(v_changes) = 0 then v_unchanged := v_unchanged + 1; continue; end if;
      v_updated := v_updated || jsonb_build_array(jsonb_build_object('line', v_line, 'studentId', v_id,
        'fullName', btrim(concat_ws(' ', nullif(v_rec->>'honorific', ''), v_rec->>'first_name', v_rec->>'last_name')), 'fields', to_jsonb(v_changes)));
      v_writes := v_writes || jsonb_build_array(v_rec);
      if v_cur.status = 'active' and v_rec->>'status' <> 'active' then
        v_warnings := v_warnings || jsonb_build_array(v_id || ' will no longer be able to sign in to the Teacher Portal.');
      end if;
    end if;
  end loop;

  if not coalesce(p_apply, false) then
    perform public.admin__log(v_me, 'teachers.preview', v_file || ' · ' || jsonb_array_length(v_added) || ' new, '
      || jsonb_array_length(v_updated) || ' updated, ' || jsonb_array_length(v_errors) || ' errors');
    return jsonb_build_object('applied', false, 'added', v_added, 'updated', v_updated, 'unchanged', v_unchanged,
      'errors', v_errors, 'warnings', v_warnings);
  end if;
  if jsonb_array_length(v_writes) = 0 then
    raise exception '[NOTHING_TO_IMPORT] %', case when jsonb_array_length(v_errors) > 0
      then 'Every row has a problem, so nothing was imported.' else 'Every row already matches the teacher masterlist. Nothing to import.' end;
  end if;
  for v_item in select e.value as v, 0 as n from jsonb_array_elements(v_writes) e loop
    perform public.admin__upsert_teacher(v_item.v, v_me || ' (import)');
  end loop;
  perform public.admin__log(v_me, 'teachers.import', v_file || ' · ' || jsonb_array_length(v_added) || ' added, '
    || jsonb_array_length(v_updated) || ' updated, ' || jsonb_array_length(v_errors) || ' skipped');
  v_response := jsonb_build_object('applied', true, 'added', v_added, 'updated', v_updated, 'unchanged', v_unchanged,
    'errors', v_errors, 'warnings', v_warnings);
  insert into public.admin_idempotency (actor_email, operation, request_key, request_hash, response)
  values (v_me, 'teachers.import', v_key, v_request_hash, v_response);
  return v_response;
end;
$$;

create or replace function public.admin_export_teachers()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_rows jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_array(employee_id, honorific, last_name, first_name, title, department, status, email)
                            order by employee_id), '[]'::jsonb)
    into v_rows from public.teacher_masterlist;
  perform public.admin__log(v_me, 'teachers.export', jsonb_array_length(v_rows) || ' teachers');
  return v_rows;
end;
$$;

-- ---- class masterlists (read-only for the Super Admin) ---------------

create or replace function public.admin_list_class_masterlists()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'classId', c.class_id, 'classLabel', c.class_label, 'teacherId', c.teacher_id,
      'teacherName', case when t.employee_id is not null then public.admin__teacher_name(t) end,
      'teacherStatus', t.status, 'fileName', c.file_name, 'uploadedAt', c.uploaded_at, 'version', c.version,
      'count', (select count(*) from public.class_masterlist_students cs where cs.class_id = c.class_id),
      'notEnrolledNow', (select count(*) from public.class_masterlist_students cs
                           left join public.student_masterlist s on s.student_id = cs.student_id
                          where cs.class_id = c.class_id and coalesce(s.status, '') <> 'enrolled'))
      order by c.class_label)
    from public.class_masterlists c
    left join public.teacher_masterlist t on t.employee_id = c.teacher_id), '[]'::jsonb);
end;
$$;

create or replace function public.admin_get_class_masterlist(p_class_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_c public.class_masterlists; v_t public.teacher_masterlist;
begin
  select * into v_c from public.class_masterlists where class_id = p_class_id;
  if not found then raise exception '[NOT_FOUND] This class has no uploaded masterlist.'; end if;
  select * into v_t from public.teacher_masterlist where employee_id = v_c.teacher_id;
  perform public.admin__log(v_me, 'class-masterlist.view', v_c.class_label);
  return jsonb_build_object(
    'masterlist', jsonb_build_object('classId', v_c.class_id, 'classLabel', v_c.class_label, 'teacherId', v_c.teacher_id,
      'teacherName', case when v_t.employee_id is not null then public.admin__teacher_name(v_t) end,
      'fileName', v_c.file_name, 'uploadedAt', v_c.uploaded_at,
      'count', (select count(*) from public.class_masterlist_students cs where cs.class_id = v_c.class_id)),
    'students', coalesce((
      select jsonb_agg(jsonb_build_object('studentId', cs.student_id,
               'fullName', coalesce(s.last_name || ', ' || s.first_name, '(no longer on the masterlist)'),
               'section', coalesce(s.section, '—'), 'status', coalesce(s.status, 'missing'))
             order by coalesce(s.last_name, ''), coalesce(s.first_name, ''), cs.student_id)
        from public.class_masterlist_students cs
        left join public.student_masterlist s on s.student_id = cs.student_id
       where cs.class_id = v_c.class_id), '[]'::jsonb));
end;
$$;

-- ---- activity --------------------------------------------------------

create or replace function public.admin_list_activity(p_page integer default 1, p_page_size integer default 25)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_size integer := least(100, greatest(5, coalesce(p_page_size, 25)));
  v_total integer; v_pages integer; v_page integer;
begin
  select count(*) into v_total from public.admin_activity;
  v_pages := greatest(1, ceil(v_total::numeric / v_size)::integer);
  v_page := least(v_pages, greatest(1, coalesce(p_page, 1)));
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'actor', a.actor, 'action', a.action,
                         'target', a.target, 'result', a.result, 'at', a.at) order by a.at desc, a.id desc)
                         from (select * from public.admin_activity order by at desc, id desc
                               limit v_size offset (v_page - 1) * v_size) a), '[]'::jsonb),
    'total', v_total, 'page', v_page, 'pages', v_pages, 'pageSize', v_size);
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Function privileges
--    Supabase grants EXECUTE on new functions to anon/authenticated by
--    default; take that away from everything here, then give
--    authenticated only the admin_* API (each checks admin__me()).
-- ---------------------------------------------------------------------

do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and (p.proname like 'admin\_%' escape '\' or p.proname in ('student_masterlist_sync', 'teacher_masterlist_sync'))
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
    if f.proname like 'admin\_%' escape '\' and f.proname not like 'admin\_\_%' escape '\' then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end;
$$;

grant execute on function public.admin_check_account(text) to anon;
