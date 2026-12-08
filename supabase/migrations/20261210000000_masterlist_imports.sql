-- =====================================================================
-- Masterlist imports — batches, row results, column templates, and the
-- new masterlist fields approved on 2026-12-10.
--
-- Apply AFTER 20261209000000_hardening.sql. Safe to re-run.
-- Drops no table, column or row. Existing records keep their values; the
-- new columns start empty ('').
--
--   1. Prerequisite check (stops before changing anything).
--   2. E-mail rule: @gmail.com OR @icct.edu.ph (was @gmail.com only).
--   3. New columns: student middle name, department, academic year,
--      semester; teacher middle name.
--   4. Validation / save / display helpers learn the new fields. A field
--      the caller does not send is KEPT, never blanked — so older pages
--      and CSV files without the new columns behave exactly as before.
--   5. masterlist_import_batches + masterlist_import_rows (history and
--      per-row outcomes; staged values are erased after commit).
--   6. masterlist_column_templates (saved column mappings).
--   7. API: admin_import_preview / _commit / _cancel, admin_list_imports,
--      admin_get_import, column-template functions.
--   8. Cleanup job also expires old previews.
--   9. Privileges (browser can only call the guarded admin_* API).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Prerequisites
-- ---------------------------------------------------------------------
do $$
begin
  if to_regclass('public.student_masterlist') is null or to_regclass('public.teacher_masterlist') is null
     or to_regprocedure('public.admin__me()') is null then
    raise exception 'Apply 20261207120000_central_management.sql first. Nothing was changed.';
  end if;
  if to_regprocedure('public.masterlist_email_guard()') is null then
    raise exception 'Apply 20261209000000_hardening.sql first. Nothing was changed.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 2. E-mail rule: @gmail.com or @icct.edu.ph
-- ---------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in
    select c.conname, c.conrelid::regclass as tbl
      from pg_constraint c
     where c.contype = 'c'
       and c.conrelid in ('public.student_masterlist'::regclass, 'public.teacher_masterlist'::regclass)
       and pg_get_constraintdef(c.oid) like '%gmail%'
       and c.conname not like '%email_domain%'
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
  end loop;
end;
$$;

alter table public.student_masterlist drop constraint if exists student_masterlist_email_domain;
alter table public.student_masterlist add constraint student_masterlist_email_domain
  check (email = lower(btrim(email)) and email ~ '^[a-z0-9]([a-z0-9._+-]*[a-z0-9])?@(gmail\.com|icct\.edu\.ph)$');
alter table public.teacher_masterlist drop constraint if exists teacher_masterlist_email_domain;
alter table public.teacher_masterlist add constraint teacher_masterlist_email_domain
  check (email = lower(btrim(email)) and email ~ '^[a-z0-9]([a-z0-9._+-]*[a-z0-9])?@(gmail\.com|icct\.edu\.ph)$');

-- ---------------------------------------------------------------------
-- 3. New columns (empty for existing rows)
-- ---------------------------------------------------------------------
alter table public.student_masterlist
  add column if not exists middle_name   text not null default '' check (length(middle_name) <= 60),
  add column if not exists department    text not null default '' check (length(department) <= 100),
  add column if not exists academic_year text not null default '' check (
        academic_year = ''
     or (academic_year ~ '^[0-9]{4}-[0-9]{4}$'
         and split_part(academic_year, '-', 2)::integer = split_part(academic_year, '-', 1)::integer + 1)),
  add column if not exists semester      text not null default '' check (semester in ('', 'first', 'second', 'summer'));

alter table public.teacher_masterlist
  add column if not exists middle_name text not null default '' check (length(middle_name) <= 60);

-- ---------------------------------------------------------------------
-- 4. Helpers
-- ---------------------------------------------------------------------

create or replace function public.admin__email_ok(p_email text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_email, '') ~ '^[a-z0-9]([a-z0-9._+-]*[a-z0-9])?@(gmail\.com|icct\.edu\.ph)$';
$$;

-- '2026-2027', 'AY 2026–2027', '2026/2027' -> '2026-2027'; '' -> ''; invalid -> null
create or replace function public.admin__norm_ay(p text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  m text[];
begin
  if btrim(coalesce(p, '')) = '' then return ''; end if;
  m := regexp_match(btrim(p), '^(?:a\.?\s*y\.?\s*)?([0-9]{4})\s*[-/–—]\s*([0-9]{4})$', 'i');
  if m is null or m[2]::integer <> m[1]::integer + 1 then return null; end if;
  return m[1] || '-' || m[2];
end;
$$;

-- '1st', 'First Semester', '1' -> 'first'; 'Summer', 'Midyear' -> 'summer'; '' -> ''; invalid -> null
create or replace function public.admin__norm_sem(p text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text := regexp_replace(lower(btrim(coalesce(p, ''))), '\s*(semester|sem|term)\.?$', '');
begin
  if v = '' then return ''; end if;
  if v in ('1', '1st', 'first') then return 'first'; end if;
  if v in ('2', '2nd', 'second') then return 'second'; end if;
  if v in ('summer', 'midyear', 'mid-year', 'mid year') then return 'summer'; end if;
  return null;
end;
$$;

create or replace function public.admin__sem_label(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p when 'first' then '1st semester' when 'second' then '2nd semester' when 'summer' then 'Summer' else '' end;
$$;

-- Validate + normalize one student. -> { rec, problems }
-- rec only contains middle_name / department / academic_year / semester
-- when the input had that key, so absent fields are kept on save.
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
  v_mn   text := public.admin__clean(r->>'middleName', 60);
  v_prog text := public.admin__clean(r->>'program', 80);
  v_dep  text := public.admin__clean(r->>'department', 100);
  v_yl_t text := btrim(coalesce(r->>'yearLevel', ''));
  v_yl   integer;
  v_sec  text := upper(btrim(coalesce(r->>'section', '')));
  v_st   text := lower(coalesce(nullif(btrim(r->>'status'), ''), 'enrolled'));
  v_em   text := lower(btrim(coalesce(nullif(r->>'email', ''), r->>'gclassEmail', '')));
  v_ay   text := public.admin__norm_ay(r->>'academicYear');
  v_sem  text := public.admin__norm_sem(r->>'semester');
  p      text[] := '{}';
  v_rec  jsonb;
begin
  if v_id !~ '^[A-Z0-9][A-Z0-9-]{3,19}$' then p := array_append(p, 'Student ID must be 4–20 letters, digits or hyphens.'); end if;
  if v_ln = '' or v_ln !~ '^[[:alpha:]][[:alpha:] .''-]*$' then p := array_append(p, 'Last name is required (letters, spaces, . '' - only).'); end if;
  if v_fn = '' or v_fn !~ '^[[:alpha:]][[:alpha:] .''-]*$' then p := array_append(p, 'First name is required (letters, spaces, . '' - only).'); end if;
  if v_mn <> '' and v_mn !~ '^[[:alpha:]][[:alpha:] .''-]*$' then p := array_append(p, 'Middle name: letters, spaces, . '' - only.'); end if;
  if v_prog = '' then p := array_append(p, 'Program is required.'); end if;
  -- Spreadsheet formula injection: free-text values may not start like a formula.
  if v_prog ~ '^[=+@-]' then p := array_append(p, 'Program cannot start with =, +, - or @.'); end if;
  if v_dep  ~ '^[=+@-]' then p := array_append(p, 'Department cannot start with =, +, - or @.'); end if;
  -- '3', '3rd year', 'Year 3' -> 3
  if length(v_yl_t) <= 12 and v_yl_t ~ '^[^0-9]*[1-6][^0-9]*$' then v_yl := substring(v_yl_t from '[1-6]')::integer; end if;
  if v_yl is null then p := array_append(p, 'Year level must be 1 to 6.'); end if;
  v_sec := regexp_replace(v_sec, '^([A-Z]{2,8})\s*-?\s*([0-9][A-Z])$', '\1 - \2');
  if v_sec !~ '^[A-Z]{2,8} - [0-9][A-Z]$' then p := array_append(p, 'Section must look like BSCE - 3A.'); end if;
  if v_st not in ('enrolled', 'inactive', 'on-leave', 'graduated') then p := array_append(p, 'Status must be one of: enrolled, inactive, on-leave, graduated.'); end if;
  if not public.admin__email_ok(v_em) then p := array_append(p, 'Email: enter a valid @gmail.com or @icct.edu.ph address.'); end if;
  if r ? 'academicYear' and v_ay is null then p := array_append(p, 'Academic year must look like 2026-2027.'); end if;
  if r ? 'semester' and v_sem is null then p := array_append(p, 'Semester must be 1st, 2nd or Summer.'); end if;

  v_rec := jsonb_build_object('student_id', v_id, 'last_name', v_ln, 'first_name', v_fn, 'program', v_prog,
                              'year_level', v_yl, 'section', v_sec, 'status', v_st, 'email', v_em);
  if r ? 'middleName'   then v_rec := v_rec || jsonb_build_object('middle_name', v_mn); end if;
  if r ? 'department'   then v_rec := v_rec || jsonb_build_object('department', v_dep); end if;
  if r ? 'academicYear' then v_rec := v_rec || jsonb_build_object('academic_year', coalesce(v_ay, '')); end if;
  if r ? 'semester'     then v_rec := v_rec || jsonb_build_object('semester', coalesce(v_sem, '')); end if;
  return jsonb_build_object('rec', v_rec, 'problems', to_jsonb(p));
end;
$$;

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
  v_mn   text := public.admin__clean(r->>'middleName', 60);
  v_ti   text := public.admin__clean(r->>'title', 60);
  v_dep  text := public.admin__clean(r->>'department', 100);
  v_st   text := lower(coalesce(nullif(btrim(r->>'status'), ''), 'active'));
  v_em   text := lower(btrim(coalesce(r->>'email', '')));
  p      text[] := '{}';
  v_rec  jsonb;
begin
  if v_id !~ '^T-[0-9]{4}-[0-9]{4}$' then p := array_append(p, 'Employee ID must look like T-2026-0001.'); end if;
  if not (v_hon = any (array['', 'Engr.', 'Dr.', 'Prof.', 'Mr.', 'Ms.', 'Mrs.', 'Arch.'])) then
    p := array_append(p, 'Honorific must be blank or one of: Engr., Dr., Prof., Mr., Ms., Mrs., Arch.');
  end if;
  if v_ln = '' or v_ln !~ '^[[:alpha:]][[:alpha:] .''-]*$' then p := array_append(p, 'Last name is required (letters, spaces, . '' - only).'); end if;
  if v_fn = '' or v_fn !~ '^[[:alpha:]][[:alpha:] .''-]*$' then p := array_append(p, 'First name is required (letters, spaces, . '' - only).'); end if;
  if v_mn <> '' and v_mn !~ '^[[:alpha:]][[:alpha:] .''-]*$' then p := array_append(p, 'Middle name: letters, spaces, . '' - only.'); end if;
  if v_ti = '' then p := array_append(p, 'Title / position is required.'); end if;
  if v_dep = '' then p := array_append(p, 'Department is required.'); end if;
  if v_ti  ~ '^[=+@-]' then p := array_append(p, 'Title cannot start with =, +, - or @.'); end if;
  if v_dep ~ '^[=+@-]' then p := array_append(p, 'Department cannot start with =, +, - or @.'); end if;
  if v_st not in ('active', 'inactive', 'on-leave', 'separated') then p := array_append(p, 'Status must be one of: active, inactive, on-leave, separated.'); end if;
  if not public.admin__email_ok(v_em) then p := array_append(p, 'Email: enter a valid @gmail.com or @icct.edu.ph address.'); end if;
  v_rec := jsonb_build_object('employee_id', v_id, 'honorific', v_hon, 'last_name', v_ln, 'first_name', v_fn,
                              'title', v_ti, 'department', v_dep, 'status', v_st, 'email', v_em);
  if r ? 'middleName' then v_rec := v_rec || jsonb_build_object('middle_name', v_mn); end if;
  return jsonb_build_object('rec', v_rec, 'problems', to_jsonb(p));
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
    case when rec ? 'middle_name' and cur.middle_name is distinct from rec->>'middle_name' then 'middleName' end,
    case when cur.program    is distinct from rec->>'program'    then 'program' end,
    case when rec ? 'department' and cur.department is distinct from rec->>'department' then 'department' end,
    case when cur.year_level::text is distinct from rec->>'year_level' then 'yearLevel' end,
    case when cur.section    is distinct from rec->>'section'    then 'section' end,
    case when rec ? 'academic_year' and cur.academic_year is distinct from rec->>'academic_year' then 'academicYear' end,
    case when rec ? 'semester' and cur.semester is distinct from rec->>'semester' then 'semester' end,
    case when rec ? 'status' and cur.status is distinct from rec->>'status' then 'status' end,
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
    case when rec ? 'honorific' and cur.honorific is distinct from rec->>'honorific' then 'honorific' end,
    case when cur.last_name  is distinct from rec->>'last_name'  then 'lastName' end,
    case when cur.first_name is distinct from rec->>'first_name' then 'firstName' end,
    case when rec ? 'middle_name' and cur.middle_name is distinct from rec->>'middle_name' then 'middleName' end,
    case when cur.title      is distinct from rec->>'title'      then 'title' end,
    case when cur.department is distinct from rec->>'department' then 'department' end,
    case when rec ? 'status' and cur.status is distinct from rec->>'status' then 'status' end,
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
    (student_id, last_name, first_name, middle_name, program, department, year_level, section,
     academic_year, semester, status, email, version, updated_at, updated_by)
  values (rec->>'student_id', rec->>'last_name', rec->>'first_name', coalesce(rec->>'middle_name', ''),
          rec->>'program', coalesce(rec->>'department', ''), (rec->>'year_level')::smallint, rec->>'section',
          coalesce(rec->>'academic_year', ''), coalesce(rec->>'semester', ''), coalesce(rec->>'status', 'enrolled'), rec->>'email', 1, now(), p_by)
  on conflict (student_id) do update
    set last_name = excluded.last_name, first_name = excluded.first_name,
        middle_name   = case when rec ? 'middle_name'   then excluded.middle_name   else t.middle_name end,
        program = excluded.program,
        department    = case when rec ? 'department'    then excluded.department    else t.department end,
        year_level = excluded.year_level, section = excluded.section,
        academic_year = case when rec ? 'academic_year' then excluded.academic_year else t.academic_year end,
        semester      = case when rec ? 'semester'      then excluded.semester      else t.semester end,
        status        = case when rec ? 'status'        then excluded.status        else t.status end,
        email = excluded.email,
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
    (employee_id, honorific, last_name, first_name, middle_name, title, department, status, email, version, updated_at, updated_by)
  values (rec->>'employee_id', coalesce(rec->>'honorific', ''), rec->>'last_name', rec->>'first_name', coalesce(rec->>'middle_name', ''),
          rec->>'title', rec->>'department', coalesce(rec->>'status', 'active'), rec->>'email', 1, now(), p_by)
  on conflict (employee_id) do update
    set honorific   = case when rec ? 'honorific'   then excluded.honorific   else t.honorific end,
        last_name = excluded.last_name, first_name = excluded.first_name,
        middle_name = case when rec ? 'middle_name' then excluded.middle_name else t.middle_name end,
        title = excluded.title, department = excluded.department,
        status      = case when rec ? 'status'      then excluded.status      else t.status end,
        email = excluded.email,
        version = t.version + 1, updated_at = now(), updated_by = p_by
  returning * into v_row;
  return v_row;
end;
$$;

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
    'studentId', s.student_id, 'lastName', s.last_name, 'firstName', s.first_name, 'middleName', s.middle_name,
    'fullName', s.last_name || ', ' || s.first_name, 'program', s.program, 'department', s.department,
    'yearLevel', s.year_level, 'section', s.section, 'academicYear', s.academic_year,
    'semester', s.semester, 'semesterLabel', public.admin__sem_label(s.semester),
    'status', s.status, 'statusLabel', public.admin__status_label(s.status),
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
    'middleName', t.middle_name,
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

-- Sign-in roster copies (portal_identities) also carry the new fields.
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
          jsonb_build_object('lastName', new.last_name, 'firstName', new.first_name, 'middleName', new.middle_name,
                             'program', new.program, 'department', new.department, 'yearLevel', new.year_level,
                             'section', new.section, 'academicYear', new.academic_year, 'semester', new.semester,
                             'status', new.status),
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
                             'middleName', new.middle_name, 'title', new.title, 'department', new.department,
                             'status', new.status),
          new.status = 'active', now())
  on conflict (portal, external_id) do update
    set email = case when current_identity.auth_user_id is null then excluded.email else current_identity.email end,
        display_name = excluded.display_name, attributes = excluded.attributes,
        active = excluded.active, updated_at = now();
  return new;
end;
$$;

-- Exports: the original 8 columns, then the new ones appended.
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
  select coalesce(jsonb_agg(jsonb_build_array(student_id, last_name, first_name, program, year_level, section, status, email,
                                              middle_name, department, academic_year, semester)
                            order by student_id), '[]'::jsonb)
    into v_rows from public.student_masterlist;
  perform public.admin__log(v_me, 'masterlist.export', jsonb_array_length(v_rows) || ' students');
  return v_rows;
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
  select coalesce(jsonb_agg(jsonb_build_array(employee_id, honorific, last_name, first_name, title, department, status, email, middle_name)
                            order by employee_id), '[]'::jsonb)
    into v_rows from public.teacher_masterlist;
  perform public.admin__log(v_me, 'teachers.export', jsonb_array_length(v_rows) || ' teachers');
  return v_rows;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Import batches and row outcomes
-- ---------------------------------------------------------------------

create table if not exists public.masterlist_import_batches (
  id              uuid primary key default gen_random_uuid(),
  kind            text not null check (kind in ('student', 'teacher', 'class')),
  class_id        text,                                   -- reserved for teacher class imports (later)
  file_name       text not null check (length(file_name) between 1 and 150),
  file_sha256     text not null default '' check (file_sha256 = '' or file_sha256 ~ '^[0-9a-f]{64}$'),
  mapping         jsonb not null default '{}'::jsonb,     -- field -> column header (no personal data)
  status          text not null default 'previewed'
                    check (status in ('previewed', 'completed', 'partially_completed', 'failed', 'expired', 'cancelled')),
  created_by      text not null,
  created_at      timestamptz not null default now(),
  expires_at      timestamptz not null default now() + interval '24 hours',
  committed_by    text,
  committed_at    timestamptz,
  total_rows      integer not null default 0 check (total_rows >= 0),
  new_count       integer not null default 0,
  update_count    integer not null default 0,
  existing_count  integer not null default 0,
  duplicate_count integer not null default 0,
  invalid_count   integer not null default 0,
  inserted_count  integer not null default 0,
  updated_count   integer not null default 0,
  skipped_count   integer not null default 0,
  failed_count    integer not null default 0
);

create table if not exists public.masterlist_import_rows (
  batch_id        uuid not null references public.masterlist_import_batches (id) on delete cascade,
  row_no          integer not null check (row_no > 0),    -- position in the uploaded file's data rows
  line            integer not null check (line > 0),      -- spreadsheet line shown to the admin
  record_id       text not null default '',               -- Student ID / Employee ID as typed (normalized)
  preview_status  text not null check (preview_status in ('new', 'update', 'existing', 'duplicate', 'invalid')),
  result          text check (result in ('imported', 'skipped', 'failed')),
  change_kind     text check (change_kind in ('inserted', 'updated')),
  changed_fields  text[] not null default '{}',
  problems        text[] not null default '{}',           -- safe, human-readable messages only
  payload         jsonb,                                   -- staged values; erased after commit / cancel / expiry
  primary key (batch_id, row_no)
);

create index if not exists masterlist_import_batches_created_idx on public.masterlist_import_batches (created_at desc);
create index if not exists masterlist_import_batches_kind_status_idx on public.masterlist_import_batches (kind, status);
create index if not exists masterlist_import_batches_hash_idx on public.masterlist_import_batches (kind, file_sha256) where file_sha256 <> '';
create index if not exists masterlist_import_rows_status_idx on public.masterlist_import_rows (batch_id, preview_status);
create index if not exists masterlist_import_rows_result_idx on public.masterlist_import_rows (batch_id, result);

-- ---------------------------------------------------------------------
-- 6. Saved column mappings (shared by Super Admins)
-- ---------------------------------------------------------------------

create table if not exists public.masterlist_column_templates (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null check (kind in ('student', 'teacher')),
  name       text not null check (length(btrim(name)) between 1 and 60),
  mapping    jsonb not null check (jsonb_typeof(mapping) = 'object'),
  created_by text not null,
  updated_at timestamptz not null default now()
);
create unique index if not exists masterlist_column_templates_name_idx on public.masterlist_column_templates (kind, lower(name));

alter table public.masterlist_import_batches enable row level security;
alter table public.masterlist_import_rows enable row level security;
alter table public.masterlist_column_templates enable row level security;
revoke all on public.masterlist_import_batches, public.masterlist_import_rows, public.masterlist_column_templates
  from public, anon, authenticated;
grant all on public.masterlist_import_batches, public.masterlist_import_rows, public.masterlist_column_templates
  to service_role;

-- ---------------------------------------------------------------------
-- 7. Import API
-- ---------------------------------------------------------------------

create or replace function public.admin__import_json(b public.masterlist_import_batches)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'batchId', b.id, 'kind', b.kind, 'fileName', b.file_name, 'fileSha256', b.file_sha256, 'mapping', b.mapping,
    'status', b.status, 'createdBy', b.created_by, 'createdAt', b.created_at, 'expiresAt', b.expires_at,
    'committedBy', b.committed_by, 'committedAt', b.committed_at,
    'counts', jsonb_build_object(
      'total', b.total_rows, 'new', b.new_count, 'update', b.update_count, 'existing', b.existing_count,
      'duplicate', b.duplicate_count, 'invalid', b.invalid_count, 'ready', b.new_count + b.update_count,
      'inserted', b.inserted_count, 'updated', b.updated_count, 'skipped', b.skipped_count, 'failed', b.failed_count));
$$;

-- Who (other than p_id) still signs in with this e-mail on the given portal.
create or replace function public.admin__identity_email_owner(p_portal text, p_email text, p_id text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select i.external_id from public.portal_identities i
   where i.portal = p_portal and i.email = p_email and i.external_id <> coalesce(p_id, '') and i.auth_user_id is not null
   limit 1;
$$;

-- Step 1: validate every row against the current database and store the
-- result as a batch. Saves NOTHING to the masterlists.
create or replace function public.admin_import_preview(p_kind text, p_rows jsonb, p_file_name text default '',
                                                       p_file_sha256 text default '', p_mapping jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_kind text := lower(btrim(coalesce(p_kind, '')));
  v_idkey text;
  v_max integer;
  v_file text;
  v_hash text := lower(btrim(coalesce(p_file_sha256, '')));
  v_map jsonb := coalesce(p_mapping, '{}'::jsonb);
  v_batch public.masterlist_import_batches;
  v_item record; v_rec jsonb; v_problems jsonb; v_status text;
  v_id text; v_em text; v_line integer; v_owner text; v_changes text[];
  v_file_ids text[];
  v_cs public.student_masterlist; v_ct public.teacher_masterlist; v_found boolean;
  v_prev timestamptz;
  v_deact integer := 0;
  v_warnings text[] := '{}';
begin
  if v_kind not in ('student', 'teacher') then raise exception '[VALIDATION] Choose a student or teacher masterlist.'; end if;
  v_idkey := case v_kind when 'student' then 'studentId' else 'employeeId' end;
  v_max := case v_kind when 'student' then 5000 else 2000 end;
  v_file := left(coalesce(nullif(btrim(p_file_name), ''), v_kind || '-masterlist'), 150);
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception '[VALIDATION] The file has no data rows.';
  end if;
  if jsonb_array_length(p_rows) > v_max then
    raise exception '[VALIDATION] Import at most % % rows per file.', v_max, v_kind;
  end if;
  if v_hash !~ '^[0-9a-f]{64}$' then v_hash := ''; end if;
  if jsonb_typeof(v_map) <> 'object' or length(v_map::text) > 4000 then v_map := '{}'::jsonb; end if;

  select array_agg(upper(regexp_replace(coalesce(v->>v_idkey, ''), '\s', '', 'g'))) into v_file_ids
    from jsonb_array_elements(p_rows) v where jsonb_typeof(v) = 'object';
  v_file_ids := coalesce(v_file_ids, '{}');

  insert into public.masterlist_import_batches (kind, file_name, file_sha256, mapping, created_by, total_rows)
  values (v_kind, v_file, v_hash, v_map, v_me, jsonb_array_length(p_rows))
  returning * into v_batch;

  -- Validate every row once, then find in-file duplicates with window
  -- functions (set-based; no per-row bookkeeping that grows with the file).
  for v_item in
    with src as (
      select e.value as v, e.ordinality::integer as n,
             case when jsonb_typeof(e.value) = 'object' then
               case v_kind when 'student' then public.admin__check_student(e.value) else public.admin__check_teacher(e.value) end
             end as chk
        from jsonb_array_elements(p_rows) with ordinality e
    ), keyed as (
      select n, v, chk,
             case when coalesce(v->>'line', '') ~ '^[0-9]{1,7}$' and (v->>'line')::integer > 0 then (v->>'line')::integer else n + 1 end as line,
             coalesce(chk->'rec'->>(case v_kind when 'student' then 'student_id' else 'employee_id' end), '') as rid,
             coalesce(chk->'rec'->>'email', '') as em
        from src
    )
    select k.*,
           row_number() over (partition by k.rid order by k.n) as id_rank,
           first_value(k.line) over (partition by k.rid order by k.n) as id_first_line,
           first_value(k.rid) over (partition by k.em order by k.n) as em_first_id,
           first_value(k.line) over (partition by k.em order by k.n) as em_first_line
      from keyed k
     order by k.n
  loop
    v_changes := '{}';
    if v_item.chk is null then
      insert into public.masterlist_import_rows (batch_id, row_no, line, preview_status, problems)
      values (v_batch.id, v_item.n, v_item.n + 1, 'invalid', array['This row could not be read.']);
      continue;
    end if;
    v_line := v_item.line;
    v_rec := v_item.chk->'rec'; v_problems := v_item.chk->'problems';
    v_id := v_item.rid; v_em := v_item.em;
    -- Optional value not in the file (column not matched, or the cell is
    -- blank): keep what the masterlist already has; new records get the
    -- default. A value is only cleared by editing the record itself.
    v_rec := v_rec - array(
      select x.d from (values ('status', 'status'), ('middleName', 'middle_name'), ('academicYear', 'academic_year'),
                              ('semester', 'semester'), ('honorific', 'honorific')) x(s, d)
       where nullif(btrim(coalesce(v_item.v->>x.s, '')), '') is null);
    if v_kind = 'student' and nullif(btrim(coalesce(v_item.v->>'department', '')), '') is null then v_rec := v_rec - 'department'; end if;
    v_status := case when jsonb_array_length(v_problems) > 0 then 'invalid' end;

    if v_id <> '' and v_item.id_rank > 1 then
      v_problems := v_problems || jsonb_build_array('ID listed more than once in this file (first on line ' || v_item.id_first_line || ').');
      v_status := 'duplicate';
    end if;
    if v_em <> '' and v_item.em_first_id <> v_id then
      v_problems := v_problems || jsonb_build_array('Email listed for another person on line ' || v_item.em_first_line || '.');
      v_status := 'duplicate';
    end if;
    if v_em <> '' then
      v_owner := public.admin__email_owner(v_em, v_id);
      if v_owner is not null and not (v_owner = any (v_file_ids)) then
        v_problems := v_problems || jsonb_build_array('Email already belongs to ' || v_owner || ' on a masterlist.');
        v_status := 'duplicate';
      end if;
      v_owner := public.admin__identity_email_owner(v_kind, v_em, v_id);
      if v_owner is not null then
        v_problems := v_problems || jsonb_build_array('Email is still the sign-in email of ' || v_owner || '.');
        v_status := 'duplicate';
      end if;
    end if;
    if v_status is null then
      if v_kind = 'student' then
        select * into v_cs from public.student_masterlist where student_id = v_id;
        v_found := found;
        if v_found then v_changes := public.admin__student_changes(v_cs, v_rec); end if;
      else
        select * into v_ct from public.teacher_masterlist where employee_id = v_id;
        v_found := found;
        if v_found then
          v_changes := public.admin__teacher_changes(v_ct, v_rec);
          if v_ct.status = 'active' and coalesce(v_rec->>'status', 'active') <> 'active' then v_deact := v_deact + 1; end if;
        end if;
      end if;
      v_status := case when not v_found then 'new' when cardinality(v_changes) = 0 then 'existing' else 'update' end;
    end if;

    insert into public.masterlist_import_rows (batch_id, row_no, line, record_id, preview_status, changed_fields, problems, payload)
    values (v_batch.id, v_item.n, v_line, left(v_id, 40), v_status, v_changes,
            array(select jsonb_array_elements_text(v_problems)), v_rec);
  end loop;

  update public.masterlist_import_batches b
     set new_count       = x.n_new, update_count = x.n_upd, existing_count = x.n_ex,
         duplicate_count = x.n_dup, invalid_count = x.n_inv
    from (select count(*) filter (where preview_status = 'new') as n_new,
                 count(*) filter (where preview_status = 'update') as n_upd,
                 count(*) filter (where preview_status = 'existing') as n_ex,
                 count(*) filter (where preview_status = 'duplicate') as n_dup,
                 count(*) filter (where preview_status = 'invalid') as n_inv
            from public.masterlist_import_rows where batch_id = v_batch.id) x
   where b.id = v_batch.id
  returning b.* into v_batch;

  if v_deact > 0 then
    v_warnings := array_append(v_warnings, v_deact || ' active teacher(s) would no longer be able to sign in to the Teacher Portal. Their classes and examinations are kept.');
  end if;
  if v_hash <> '' then
    select max(committed_at) into v_prev from public.masterlist_import_batches
     where kind = v_kind and file_sha256 = v_hash and status in ('completed', 'partially_completed');
    if v_prev is not null then
      v_warnings := array_append(v_warnings, 'This exact file was already imported on ' || to_char(v_prev at time zone 'Asia/Manila', 'Mon DD, YYYY HH12:MI AM') || ' (Philippine time).');
    end if;
  end if;

  perform public.admin__log(v_me, case v_kind when 'student' then 'masterlist.preview' else 'teachers.preview' end,
    v_file || ' · ' || v_batch.new_count || ' new, ' || v_batch.update_count || ' to update, '
    || (v_batch.duplicate_count + v_batch.invalid_count) || ' with problems');
  return public.admin__import_json(v_batch) || jsonb_build_object('warnings', to_jsonb(v_warnings));
end;
$$;

-- Step 2: apply a previewed batch. One transaction: per-row outcomes are
-- recorded; a conflict found at the final uniqueness check undoes ALL of it.
-- Committing an already-committed batch returns the stored result.
create or replace function public.admin_import_commit(p_batch_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_b public.masterlist_import_batches;
  v_ready_ids text[];
  v_ins integer := 0; v_upd integer := 0; v_skip integer := 0; v_fail integer := 0;
  v_problem_rows integer; v_status text;
begin
  select * into v_b from public.masterlist_import_batches where id = p_batch_id for update;
  if not found then raise exception '[NOT_FOUND] This import was not found.'; end if;
  if v_b.status in ('completed', 'partially_completed', 'failed') then
    return public.admin__import_json(v_b) || jsonb_build_object('alreadyCommitted', true);
  end if;
  if v_b.status <> 'previewed' then raise exception '[NOT_ALLOWED] This import was % and can no longer be applied.', v_b.status; end if;
  if v_b.expires_at <= now() then raise exception '[IMPORT_EXPIRED] This check is more than 24 hours old. Check the file again.'; end if;
  if v_b.kind not in ('student', 'teacher') then raise exception '[NOT_ALLOWED] This import type is not available yet.'; end if;

  -- One import of each kind at a time.
  perform pg_advisory_xact_lock(hashtext('masterlist-import'), hashtext(v_b.kind));

  select array_agg(record_id) into v_ready_ids from public.masterlist_import_rows
   where batch_id = v_b.id and preview_status in ('new', 'update');
  if v_ready_ids is null then raise exception '[NOTHING_TO_IMPORT] No row in this file is ready to import.'; end if;

  -- Set-based (no per-row savepoints) so large files finish well inside the
  -- API statement timeout. Rows that are not ready are skipped.
  update public.masterlist_import_rows set result = 'skipped'
   where batch_id = v_b.id and preview_status not in ('new', 'update');

  -- 1. Re-check emails against the database as it is NOW: a row whose email
  --    was taken since the check fails; the other rows still import.
  -- (CTEs are MATERIALIZED so each row's checks run exactly once.)
  with o as materialized (
         select r2.row_no, public.admin__email_owner(r2.payload->>'email', r2.record_id) as m,
                public.admin__identity_email_owner(v_b.kind, r2.payload->>'email', r2.record_id) as i
           from public.masterlist_import_rows r2
          where r2.batch_id = v_b.id and r2.result is null),
       x as materialized (
         select o.row_no,
                case when o.m is not null and not (o.m = any (v_ready_ids)) then 'Email now belongs to ' || o.m || ' on a masterlist.'
                     when o.i is not null then 'Email is now the sign-in email of ' || o.i || '.' end as msg
           from o)
  update public.masterlist_import_rows r
     set result = 'failed', problems = array[x.msg]
    from x
   where r.batch_id = v_b.id and r.row_no = x.row_no and x.msg is not null;

  -- 2. Lock the existing records, then decide per row: unchanged -> skipped,
  --    otherwise inserted / updated (changes computed against current values).
  if v_b.kind = 'student' then
    perform 1 from public.student_masterlist s
     where s.student_id in (select record_id from public.masterlist_import_rows where batch_id = v_b.id and result is null)
       for update;
    with x as materialized (
           select r2.row_no, s.student_id is not null as found,
                  case when s.student_id is not null then public.admin__student_changes(s, r2.payload) end as ch
             from public.masterlist_import_rows r2
             left join public.student_masterlist s on s.student_id = r2.record_id
            where r2.batch_id = v_b.id and r2.result is null)
    update public.masterlist_import_rows r
       set result = case when x.found and cardinality(x.ch) = 0 then 'skipped' else 'imported' end,
           problems = case when x.found and cardinality(x.ch) = 0 then array['Already matches the masterlist.'] else r.problems end,
           change_kind = case when not x.found then 'inserted' when cardinality(x.ch) > 0 then 'updated' end,
           changed_fields = coalesce(x.ch, '{}')
      from x
     where r.batch_id = v_b.id and r.row_no = x.row_no;
  else
    perform 1 from public.teacher_masterlist t
     where t.employee_id in (select record_id from public.masterlist_import_rows where batch_id = v_b.id and result is null)
       for update;
    with x as materialized (
           select r2.row_no, t.employee_id is not null as found,
                  case when t.employee_id is not null then public.admin__teacher_changes(t, r2.payload) end as ch
             from public.masterlist_import_rows r2
             left join public.teacher_masterlist t on t.employee_id = r2.record_id
            where r2.batch_id = v_b.id and r2.result is null)
    update public.masterlist_import_rows r
       set result = case when x.found and cardinality(x.ch) = 0 then 'skipped' else 'imported' end,
           problems = case when x.found and cardinality(x.ch) = 0 then array['Already matches the masterlist.'] else r.problems end,
           change_kind = case when not x.found then 'inserted' when cardinality(x.ch) > 0 then 'updated' end,
           changed_fields = coalesce(x.ch, '{}')
      from x
     where r.batch_id = v_b.id and r.row_no = x.row_no;
  end if;

  -- 3. Write. Absent optional keys keep the current value (same rule as
  --    admin__upsert_*). E-mail uniqueness is deferred, so swaps inside one
  --    file work; it is checked at the end so a conflict undoes EVERYTHING.
  begin
    if v_b.kind = 'student' then
      with p as materialized (select record_id, payload as rec from public.masterlist_import_rows
                               where batch_id = v_b.id and result = 'imported' and change_kind = 'updated')
      update public.student_masterlist t
         set last_name = p.rec->>'last_name', first_name = p.rec->>'first_name',
             middle_name   = case when p.rec ? 'middle_name'   then p.rec->>'middle_name'   else t.middle_name end,
             program = p.rec->>'program',
             department    = case when p.rec ? 'department'    then p.rec->>'department'    else t.department end,
             year_level = (p.rec->>'year_level')::smallint, section = p.rec->>'section',
             academic_year = case when p.rec ? 'academic_year' then p.rec->>'academic_year' else t.academic_year end,
             semester      = case when p.rec ? 'semester'      then p.rec->>'semester'      else t.semester end,
             status        = case when p.rec ? 'status'        then p.rec->>'status'        else t.status end,
             email = p.rec->>'email', version = t.version + 1, updated_at = now(), updated_by = v_me || ' (import)'
        from p
       where t.student_id = p.record_id;
      insert into public.student_masterlist
        (student_id, last_name, first_name, middle_name, program, department, year_level, section,
         academic_year, semester, status, email, version, updated_at, updated_by)
      select rec->>'student_id', rec->>'last_name', rec->>'first_name', coalesce(rec->>'middle_name', ''),
             rec->>'program', coalesce(rec->>'department', ''), (rec->>'year_level')::smallint, rec->>'section',
             coalesce(rec->>'academic_year', ''), coalesce(rec->>'semester', ''), coalesce(rec->>'status', 'enrolled'),
             rec->>'email', 1, now(), v_me || ' (import)'
        from (select payload as rec, row_no from public.masterlist_import_rows
               where batch_id = v_b.id and result = 'imported' and change_kind = 'inserted' order by row_no) p;
    else
      with p as materialized (select record_id, payload as rec from public.masterlist_import_rows
                               where batch_id = v_b.id and result = 'imported' and change_kind = 'updated')
      update public.teacher_masterlist t
         set honorific   = case when p.rec ? 'honorific'   then p.rec->>'honorific'   else t.honorific end,
             last_name = p.rec->>'last_name', first_name = p.rec->>'first_name',
             middle_name = case when p.rec ? 'middle_name' then p.rec->>'middle_name' else t.middle_name end,
             title = p.rec->>'title', department = p.rec->>'department',
             status      = case when p.rec ? 'status'      then p.rec->>'status'      else t.status end,
             email = p.rec->>'email', version = t.version + 1, updated_at = now(), updated_by = v_me || ' (import)'
        from p
       where t.employee_id = p.record_id;
      insert into public.teacher_masterlist
        (employee_id, honorific, last_name, first_name, middle_name, title, department, status, email, version, updated_at, updated_by)
      select rec->>'employee_id', coalesce(rec->>'honorific', ''), rec->>'last_name', rec->>'first_name', coalesce(rec->>'middle_name', ''),
             rec->>'title', rec->>'department', coalesce(rec->>'status', 'active'), rec->>'email', 1, now(), v_me || ' (import)'
        from (select payload as rec, row_no from public.masterlist_import_rows
               where batch_id = v_b.id and result = 'imported' and change_kind = 'inserted' order by row_no) p;
    end if;
    set constraints all immediate;
  exception
    when unique_violation then
      raise exception '[IMPORT_CONFLICT] Two people would end up with the same ID or email (the masterlist may have changed during the import). Nothing was imported — check the file again.';
    when others then
      if sqlerrm ~ '^\[[A-Z_]+\] ' then raise; end if;
      raise exception '[IMPORT_FAILED] A row could not be saved by the masterlist rules. Nothing was imported — check the file again.';
  end;

  select count(*) filter (where change_kind = 'inserted' and result = 'imported'),
         count(*) filter (where change_kind = 'updated' and result = 'imported'),
         count(*) filter (where result = 'skipped'),
         count(*) filter (where result = 'failed')
    into v_ins, v_upd, v_skip, v_fail
    from public.masterlist_import_rows where batch_id = v_b.id;

  select count(*) into v_problem_rows from public.masterlist_import_rows
   where batch_id = v_b.id and preview_status in ('invalid', 'duplicate');
  v_status := case
    when v_fail > 0 and v_ins + v_upd = 0 then 'failed'
    when v_fail > 0 or v_problem_rows > 0 then 'partially_completed'
    else 'completed' end;

  update public.masterlist_import_batches
     set status = v_status, committed_by = v_me, committed_at = now(),
         inserted_count = v_ins, updated_count = v_upd, skipped_count = v_skip, failed_count = v_fail
   where id = v_b.id
  returning * into v_b;
  update public.masterlist_import_rows set payload = null where batch_id = v_b.id;

  perform public.admin__log(v_me, case v_b.kind when 'student' then 'masterlist.import' else 'teachers.import' end,
    v_b.file_name || ' · ' || v_ins || ' added, ' || v_upd || ' updated, ' || v_skip || ' skipped, ' || v_fail || ' failed · batch '
    || left(v_b.id::text, 8), case when v_fail > 0 then 'partial' else 'success' end);
  return public.admin__import_json(v_b) || jsonb_build_object('alreadyCommitted', false);
end;
$$;

create or replace function public.admin_import_cancel(p_batch_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_b public.masterlist_import_batches;
begin
  select * into v_b from public.masterlist_import_batches where id = p_batch_id for update;
  if not found then raise exception '[NOT_FOUND] This import was not found.'; end if;
  if v_b.status <> 'previewed' then return public.admin__import_json(v_b); end if;
  update public.masterlist_import_batches set status = 'cancelled' where id = v_b.id returning * into v_b;
  update public.masterlist_import_rows set payload = null where batch_id = v_b.id;
  perform public.admin__log(v_me, 'import.cancel', v_b.file_name || ' · batch ' || left(v_b.id::text, 8));
  return public.admin__import_json(v_b);
end;
$$;

create or replace function public.admin_list_imports(p_kind text default null, p_status text default null,
                                                    p_from date default null, p_to date default null,
                                                    p_page integer default 1, p_page_size integer default 25)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_size integer := least(100, greatest(5, coalesce(p_page_size, 25)));
  v_status text := nullif(btrim(coalesce(p_status, '')), '');
  v_total integer; v_pages integer; v_page integer;
begin
  if v_status = 'pending' then v_status := 'previewed'; end if;
  select count(*) into v_total from public.masterlist_import_batches b
   where (coalesce(p_kind, '') = '' or b.kind = p_kind) and (v_status is null or b.status = v_status)
     and (p_from is null or b.created_at >= p_from::timestamp at time zone 'Asia/Manila')
     and (p_to is null or b.created_at < (p_to + 1)::timestamp at time zone 'Asia/Manila');
  v_pages := greatest(1, ceil(v_total::numeric / v_size)::integer);
  v_page := least(v_pages, greatest(1, coalesce(p_page, 1)));
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(public.admin__import_json(x) order by x.created_at desc)
                         from (select * from public.masterlist_import_batches b
                                where (coalesce(p_kind, '') = '' or b.kind = p_kind) and (v_status is null or b.status = v_status)
                                  and (p_from is null or b.created_at >= p_from::timestamp at time zone 'Asia/Manila')
                                  and (p_to is null or b.created_at < (p_to + 1)::timestamp at time zone 'Asia/Manila')
                                order by b.created_at desc limit v_size offset (v_page - 1) * v_size) x), '[]'::jsonb),
    'total', v_total, 'page', v_page, 'pages', v_pages, 'pageSize', v_size);
end;
$$;

-- One batch with a page of its rows. p_filter: new | update | existing |
-- duplicate | invalid | ready | imported | skipped | failed | problems
create or replace function public.admin_get_import(p_batch_id uuid, p_filter text default null,
                                                  p_page integer default 1, p_page_size integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_b public.masterlist_import_batches;
  v_f text := nullif(btrim(coalesce(p_filter, '')), '');
  v_size integer := least(200, greatest(10, coalesce(p_page_size, 50)));
  v_total integer; v_pages integer; v_page integer;
begin
  select * into v_b from public.masterlist_import_batches where id = p_batch_id;
  if not found then raise exception '[NOT_FOUND] This import was not found.'; end if;
  select count(*) into v_total from public.masterlist_import_rows r
   where r.batch_id = v_b.id and public.admin__import_row_match(r, v_f);
  v_pages := greatest(1, ceil(v_total::numeric / v_size)::integer);
  v_page := least(v_pages, greatest(1, coalesce(p_page, 1)));
  return jsonb_build_object(
    'batch', public.admin__import_json(v_b),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'rowNo', x.row_no, 'line', x.line, 'recordId', x.record_id, 'previewStatus', x.preview_status,
               'result', x.result, 'changeKind', x.change_kind, 'changedFields', to_jsonb(x.changed_fields),
               'problems', to_jsonb(x.problems), 'name', x.name) order by x.row_no)
        from (select r.*, coalesce(
                       case when r.payload is not null and coalesce(r.payload->>'last_name', '') <> ''
                            then (r.payload->>'last_name') || ', ' || coalesce(r.payload->>'first_name', '') end,
                       (select s.last_name || ', ' || s.first_name from public.student_masterlist s
                         where v_b.kind = 'student' and s.student_id = r.record_id),
                       (select t.last_name || ', ' || t.first_name from public.teacher_masterlist t
                         where v_b.kind = 'teacher' and t.employee_id = r.record_id)) as name
                from public.masterlist_import_rows r
               where r.batch_id = v_b.id and public.admin__import_row_match(r, v_f)
               order by r.row_no limit v_size offset (v_page - 1) * v_size) x), '[]'::jsonb),
    'filter', v_f, 'total', v_total, 'page', v_page, 'pages', v_pages, 'pageSize', v_size);
end;
$$;

create or replace function public.admin__import_row_match(r public.masterlist_import_rows, p_filter text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when p_filter is null then true
    when p_filter in ('new', 'update', 'existing', 'duplicate', 'invalid') then r.preview_status = p_filter
    when p_filter = 'ready' then r.preview_status in ('new', 'update')
    when p_filter in ('imported', 'skipped', 'failed') then r.result = p_filter
    when p_filter = 'problems' then r.preview_status in ('invalid', 'duplicate') or r.result = 'failed'
    else true end;
$$;

-- ---- column templates -------------------------------------------------

create or replace function public.admin__template_fields(p_kind text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case p_kind
    when 'student' then array['studentId', 'lastName', 'firstName', 'middleName', 'fullName', 'program', 'department',
                              'yearLevel', 'section', 'academicYear', 'semester', 'status', 'email']
    when 'teacher' then array['employeeId', 'honorific', 'lastName', 'firstName', 'middleName', 'fullName', 'title',
                              'department', 'status', 'email']
    else '{}'::text[] end;
$$;

create or replace function public.admin_list_column_templates(p_kind text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'kind', t.kind, 'name', t.name, 'mapping', t.mapping,
                                                       'createdBy', t.created_by, 'updatedAt', t.updated_at) order by lower(t.name))
                     from public.masterlist_column_templates t where t.kind = p_kind), '[]'::jsonb);
end;
$$;

-- mapping: { "<field>": "<column header>" }. Same name = replace.
create or replace function public.admin_save_column_template(p_kind text, p_name text, p_mapping jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_name text := public.admin__clean(p_name, 60);
  v_fields text[] := public.admin__template_fields(p_kind);
  v_clean jsonb := '{}'::jsonb;
  v_kv record;
  v_row public.masterlist_column_templates;
begin
  if cardinality(v_fields) = 0 then raise exception '[VALIDATION] Choose a student or teacher masterlist.'; end if;
  if v_name = '' then raise exception '[VALIDATION] Give the column mapping a name.'; end if;
  if jsonb_typeof(p_mapping) is distinct from 'object' then raise exception '[VALIDATION] The column mapping is empty.'; end if;
  for v_kv in select key, value from jsonb_each(p_mapping) loop
    if v_kv.key = any (v_fields) and jsonb_typeof(v_kv.value) = 'string' and btrim(v_kv.value #>> '{}') <> '' then
      v_clean := v_clean || jsonb_build_object(v_kv.key, left(btrim(v_kv.value #>> '{}'), 80));
    end if;
  end loop;
  if v_clean = '{}'::jsonb then raise exception '[VALIDATION] The column mapping is empty.'; end if;
  insert into public.masterlist_column_templates as t (kind, name, mapping, created_by, updated_at)
  values (p_kind, v_name, v_clean, v_me, now())
  on conflict (kind, lower(name)) do update set mapping = excluded.mapping, created_by = excluded.created_by, updated_at = now()
  returning * into v_row;
  perform public.admin__log(v_me, 'import.template-save', p_kind || ' · ' || v_name);
  return jsonb_build_object('id', v_row.id, 'kind', v_row.kind, 'name', v_row.name, 'mapping', v_row.mapping,
                            'createdBy', v_row.created_by, 'updatedAt', v_row.updated_at);
end;
$$;

create or replace function public.admin_delete_column_template(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_row public.masterlist_column_templates;
begin
  delete from public.masterlist_column_templates where id = p_id returning * into v_row;
  if not found then raise exception '[NOT_FOUND] This column mapping was not found.'; end if;
  perform public.admin__log(v_me, 'import.template-delete', v_row.kind || ' · ' || v_row.name);
  return jsonb_build_object('deleted', true);
end;
$$;

-- ---------------------------------------------------------------------
-- 8. Cleanup: also expire old previews and erase their staged values
-- ---------------------------------------------------------------------
create or replace function public.maintenance_purge_expired()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_idem integer; v_chal integer; v_lim integer; v_exp integer; v_pay integer;
begin
  delete from public.admin_idempotency where created_at < now() - interval '7 days';
  get diagnostics v_idem = row_count;
  delete from public.auth_challenges where expires_at < now() - interval '1 day';
  get diagnostics v_chal = row_count;
  delete from public.auth_start_limits where window_started_at < now() - interval '1 day';
  get diagnostics v_lim = row_count;
  update public.masterlist_import_batches set status = 'expired' where status = 'previewed' and expires_at < now();
  get diagnostics v_exp = row_count;
  update public.masterlist_import_rows r set payload = null
    from public.masterlist_import_batches b
   where b.id = r.batch_id and b.status <> 'previewed' and r.payload is not null;
  get diagnostics v_pay = row_count;
  return jsonb_build_object('admin_idempotency', v_idem, 'auth_challenges', v_chal, 'auth_start_limits', v_lim,
                            'import_previews_expired', v_exp, 'import_rows_erased', v_pay);
end;
$$;

-- ---------------------------------------------------------------------
-- 9. Privileges: same rule as Central Management — the browser
--    (authenticated) may call only the admin_* API; each checks admin__me().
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

-- Sign-in page check (unchanged from Central Management; the loop above revoked it).
grant execute on function public.admin_check_account(text) to anon;
revoke all on function public.maintenance_purge_expired() from public, anon, authenticated;
grant execute on function public.maintenance_purge_expired() to service_role;
