-- Institutional academic assignments, assignment-derived classes and
-- eligibility-checked student enrollment. Additive only; apply after the
-- identity, Central Management, hardening and masterlist-import migrations.

do $$
begin
  if to_regclass('public.teacher_masterlist') is null
     or to_regclass('public.student_masterlist') is null
     or to_regclass('public.portal_identities') is null
     or to_regclass('public.admin_activity') is null
     or to_regclass('public.admin_idempotency') is null
     or to_regprocedure('public.admin__me()') is null
     or to_regprocedure('public.admin__log(text,text,text,text)') is null
     or to_regprocedure('public.admin__norm_ay(text)') is null
     or to_regprocedure('public.admin__norm_sem(text)') is null then
    raise exception 'Apply the identity, Central Management, hardening and masterlist-import migrations first.';
  end if;
end;
$$;

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.academic_assignments (
  id uuid primary key default gen_random_uuid(),
  teacher_id text not null references public.teacher_masterlist(employee_id) on update cascade on delete restrict,
  subject_code text not null check (subject_code = upper(btrim(subject_code)) and length(subject_code) between 1 and 20),
  subject_name text not null check (btrim(subject_name) <> '' and length(subject_name) <= 120),
  program text not null check (btrim(program) <> '' and length(program) <= 80),
  year_level smallint not null check (year_level between 1 and 6),
  section text not null check (btrim(section) <> '' and length(section) <= 40),
  academic_year text not null check (academic_year ~ '^[0-9]{4}-[0-9]{4}$'
    and split_part(academic_year, '-', 2)::integer = split_part(academic_year, '-', 1)::integer + 1),
  semester text not null check (semester in ('first', 'second', 'summer')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'active', 'revoked')),
  created_at timestamptz not null default now(),
  created_by text not null,
  updated_at timestamptz not null default now(),
  updated_by text not null
);

create or replace function public.academic__section_key(p_section text, p_year_level smallint)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when upper(btrim(coalesce(p_section, ''))) ~ '^[A-Z]$'
      then p_year_level::text || lower(btrim(p_section))
    when upper(btrim(coalesce(p_section, ''))) ~ '^[A-Z]{2,8}\s*-?\s*[0-9][A-Z]$'
      then lower(substring(upper(btrim(p_section)) from '[0-9][A-Z]$'))
    else lower(regexp_replace(btrim(coalesce(p_section, '')), '\s+', ' ', 'g'))
  end;
$$;

create unique index if not exists academic_assignments_identity_uidx
  on public.academic_assignments (
    teacher_id, upper(btrim(subject_code)), lower(btrim(program)), year_level,
    public.academic__section_key(section, year_level), academic_year, semester
  );
create index if not exists academic_assignments_teacher_status_idx
  on public.academic_assignments (teacher_id, status);
create index if not exists academic_assignments_term_idx
  on public.academic_assignments (academic_year, semester, status);

create table if not exists public.academic_classes (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null unique references public.academic_assignments(id) on update cascade on delete restrict,
  status text not null default 'active' check (status in ('active', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists academic_classes_status_idx on public.academic_classes(status);

create table if not exists public.academic_class_codes (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.academic_classes(id) on update cascade on delete restrict,
  code_hash bytea not null unique,
  code_ciphertext bytea not null,
  active boolean not null default true,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  created_by text not null,
  revoked_at timestamptz,
  revoked_by text,
  check ((active and revoked_at is null and revoked_by is null)
      or (not active and revoked_at is not null and revoked_by is not null))
);
create unique index if not exists academic_class_codes_one_active_uidx
  on public.academic_class_codes(class_id) where active;
create index if not exists academic_class_codes_expiry_idx
  on public.academic_class_codes(expires_at) where active;

create table if not exists public.academic_enrollments (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.academic_classes(id) on update cascade on delete restrict,
  student_id text not null references public.student_masterlist(student_id) on update cascade on delete restrict,
  status text not null default 'active' check (status in ('active', 'withdrawn')),
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  check ((status = 'active' and left_at is null) or (status = 'withdrawn' and left_at is not null))
);
create unique index if not exists academic_enrollments_one_active_uidx
  on public.academic_enrollments(class_id, student_id) where status = 'active';
create index if not exists academic_enrollments_student_idx
  on public.academic_enrollments(student_id, status);

create table if not exists public.class_provisioning_runs (
  id bigint generated always as identity primary key,
  assignment_id uuid not null references public.academic_assignments(id) on update cascade on delete restrict,
  class_id uuid references public.academic_classes(id) on update cascade on delete restrict,
  status text not null check (status in ('completed', 'failed')),
  attempted_at timestamptz not null default now(),
  actor text not null,
  error_code text
);
create index if not exists class_provisioning_runs_assignment_idx
  on public.class_provisioning_runs(assignment_id, attempted_at desc);

create table if not exists public.academic_audit_events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_portal text not null check (actor_portal in ('admin', 'teacher', 'student', 'system')),
  actor_id text not null,
  action text not null,
  assignment_id uuid references public.academic_assignments(id) on update cascade on delete restrict,
  class_id uuid references public.academic_classes(id) on update cascade on delete restrict,
  student_id text references public.student_masterlist(student_id) on update cascade on delete restrict,
  details jsonb not null default '{}'::jsonb
);
create index if not exists academic_audit_events_target_idx
  on public.academic_audit_events(assignment_id, at desc);
create index if not exists academic_audit_events_class_idx
  on public.academic_audit_events(class_id, at desc);

alter table public.academic_assignments enable row level security;
alter table public.academic_classes enable row level security;
alter table public.academic_class_codes enable row level security;
alter table public.academic_enrollments enable row level security;
alter table public.class_provisioning_runs enable row level security;
alter table public.academic_audit_events enable row level security;

revoke all on public.academic_assignments, public.academic_classes, public.academic_class_codes,
  public.academic_enrollments, public.class_provisioning_runs, public.academic_audit_events
  from public, anon, authenticated, service_role;

create or replace function public.academic__code_key()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text;
begin
  begin
    execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
      into v_key using 'academic_class_code_key';
  exception when undefined_table or invalid_schema_name then
    raise exception '[CONFIGURATION] Enable Supabase Vault and add the academic_class_code_key secret before issuing class codes.';
  end;
  if coalesce(length(v_key), 0) < 32 then
    raise exception '[CONFIGURATION] The academic_class_code_key Vault secret is missing or too short.';
  end if;
  return v_key;
end;
$$;

create or replace function public.academic__teacher_id()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id text;
begin
  select i.external_id into v_id
    from public.portal_identities i
    join public.teacher_masterlist t on t.employee_id = i.external_id
   where i.portal = 'teacher' and i.auth_user_id = auth.uid()
     and i.active and t.status = 'active';
  if v_id is null then raise exception '[TEACHER_SESSION_INVALID] Not signed in as an active teacher.'; end if;
  return v_id;
end;
$$;

create or replace function public.academic__student_id()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id text;
begin
  select i.external_id into v_id
    from public.portal_identities i
    join public.student_masterlist s on s.student_id = i.external_id
   where i.portal = 'student' and i.auth_user_id = auth.uid()
     and i.active and s.status = 'enrolled';
  if v_id is null then raise exception '[STUDENT_SESSION_INVALID] Not signed in as an enrolled student.'; end if;
  return v_id;
end;
$$;

create or replace function public.academic__eligible_student(p_class_id uuid, p_student_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.academic_classes c
      join public.academic_assignments a on a.id = c.assignment_id
      join public.teacher_masterlist t on t.employee_id = a.teacher_id
      join public.student_masterlist s on s.student_id = p_student_id
     where c.id = p_class_id and c.status = 'active'
       and a.status = 'active' and t.status = 'active'
       and s.status = 'enrolled'
       and lower(btrim(s.program)) = lower(btrim(a.program))
       and s.year_level = a.year_level
       and public.academic__section_key(s.section, s.year_level) = public.academic__section_key(a.section, a.year_level)
       and s.academic_year = a.academic_year
       and s.semester = a.semester
  );
$$;

create or replace function public.academic__issue_class_code(p_class_id uuid, p_actor text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text := public.academic__code_key();
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea;
  v_code text;
  v_hash bytea;
  v_try integer;
  v_inserted integer;
begin
  update public.academic_class_codes
     set active = false, revoked_at = now(), revoked_by = p_actor
   where class_id = p_class_id and active;

  for v_try in 1..10 loop
    v_bytes := extensions.gen_random_bytes(12);
    v_code := '';
    for i in 0..11 loop
      v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
    end loop;
    v_hash := extensions.digest(convert_to(v_code, 'UTF8'), 'sha256');
    insert into public.academic_class_codes(class_id, code_hash, code_ciphertext, created_by)
    values (p_class_id, v_hash, extensions.pgp_sym_encrypt(v_code, v_key, 'cipher-algo=aes256,compress-algo=0'), p_actor)
    on conflict (code_hash) do nothing;
    get diagnostics v_inserted = row_count;
    if v_inserted = 1 then
      insert into public.academic_audit_events(actor_portal, actor_id, action, class_id)
      values (
        case when p_actor = 'system' then 'system'
             when exists (select 1 from public.teacher_masterlist t where t.employee_id = p_actor) then 'teacher'
             else 'admin' end,
        p_actor, 'class-code.issued', p_class_id
      );
      return v_code;
    end if;
  end loop;
  raise exception '[CODE_GENERATION_FAILED] Could not allocate a unique class code. Retry the operation.';
end;
$$;

create or replace function public.academic__provision_assignment(p_assignment_id uuid, p_actor text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_assignment public.academic_assignments;
  v_teacher_status text;
  v_class_id uuid;
  v_created boolean := false;
begin
  perform pg_advisory_xact_lock(hashtext('academic-assignment'), hashtext(p_assignment_id::text));
  select * into v_assignment
    from public.academic_assignments
   where id = p_assignment_id
   for update;
  if not found then raise exception '[ASSIGNMENT_NOT_FOUND] Assignment does not exist.'; end if;
  select t.status into v_teacher_status
    from public.teacher_masterlist t
   where t.employee_id = v_assignment.teacher_id;
  if v_assignment.status <> 'active' then raise exception '[ASSIGNMENT_NOT_ACTIVE] Only active assignments can provision classes.'; end if;
  if v_teacher_status is distinct from 'active' then raise exception '[TEACHER_INACTIVE] The assigned teacher is not active.'; end if;

  insert into public.academic_classes(assignment_id, status)
  values (v_assignment.id, 'active')
  on conflict (assignment_id) do nothing
  returning id into v_class_id;
  v_created := v_class_id is not null;
  if v_class_id is null then
    select c.id into v_class_id from public.academic_classes c where c.assignment_id = v_assignment.id for update;
    update public.academic_classes set status = 'active', updated_at = now() where id = v_class_id;
  end if;

  if not exists (
    select 1 from public.academic_class_codes
     where class_id = v_class_id and active and (expires_at is null or expires_at > clock_timestamp())
  ) then
    perform public.academic__issue_class_code(v_class_id, p_actor);
  end if;

  insert into public.class_provisioning_runs(assignment_id, class_id, status, actor)
  values (v_assignment.id, v_class_id, 'completed', p_actor);
  insert into public.academic_audit_events(actor_portal, actor_id, action, assignment_id, class_id, details)
  values ('admin', p_actor, 'assignment.provisioned', v_assignment.id, v_class_id,
          jsonb_build_object('classCreated', v_created));
  return jsonb_build_object('ok', true, 'assignmentId', v_assignment.id, 'classId', v_class_id,
                            'classCreated', v_created);
end;
$$;

create or replace function public.academic__validate_assignment(p_row jsonb, p_line integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_teacher text := upper(regexp_replace(coalesce(p_row->>'teacherId', ''), '\s', '', 'g'));
  v_code text := upper(btrim(coalesce(p_row->>'subjectCode', '')));
  v_name text := btrim(coalesce(p_row->>'subjectName', ''));
  v_program text := btrim(coalesce(p_row->>'program', ''));
  v_year_text text := btrim(coalesce(p_row->>'yearLevel', ''));
  v_year integer;
  v_section text := btrim(coalesce(p_row->>'section', ''));
  v_academic_year text := public.admin__norm_ay(p_row->>'academicYear');
  v_semester text := public.admin__norm_sem(p_row->>'semester');
  v_errors jsonb := '[]'::jsonb;
begin
  if v_teacher !~ '^[A-Z0-9][A-Z0-9-]{3,19}$' or not exists (
    select 1 from public.teacher_masterlist t where t.employee_id = v_teacher
  ) then v_errors := v_errors || jsonb_build_array('Teacher ID is missing or not on the teacher masterlist.'); end if;
  if v_code !~ '^[A-Z0-9][A-Z0-9._-]{0,19}$' then v_errors := v_errors || jsonb_build_array('Subject code must start with a letter or number and use only letters, numbers, dot, underscore or hyphen (maximum 20 characters).'); end if;
  if v_name = '' or length(v_name) > 120 or v_name ~ '^[=+@-]' then v_errors := v_errors || jsonb_build_array('Subject name is required, at most 120 characters, and cannot start with a spreadsheet formula character.'); end if;
  if v_program = '' or length(v_program) > 80 or v_program ~ '^[=+@-]' then v_errors := v_errors || jsonb_build_array('Academic program is required, at most 80 characters, and cannot start with a spreadsheet formula character.'); end if;
  if length(v_year_text) > 12 or v_year_text !~ '^[^0-9]*[1-6][^0-9]*$' then
    v_errors := v_errors || jsonb_build_array('Year level must be from 1 to 6.');
  else v_year := substring(v_year_text from '[1-6]')::integer;
  end if;
  if v_section = '' or length(v_section) > 40 or v_section ~ '^[=+@-]' then v_errors := v_errors || jsonb_build_array('Section is required, at most 40 characters, and cannot start with =, +, - or @.'); end if;
  if v_academic_year is null then v_errors := v_errors || jsonb_build_array('Academic year must look like 2026-2027.'); end if;
  if v_semester is null then v_errors := v_errors || jsonb_build_array('Semester must be 1st, 2nd or Summer.'); end if;
  return jsonb_build_object(
    'line', p_line,
    'errors', v_errors,
    'teacherId', v_teacher,
    'subjectCode', v_code,
    'subjectName', v_name,
    'program', v_program,
    'yearLevel', v_year,
    'section', v_section,
    'academicYear', v_academic_year,
    'semester', v_semester
  );
end;
$$;

create or replace function public.admin_list_academic_assignments(
  p_status text default null, p_q text default null, p_page integer default 1, p_page_size integer default 25
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin text := public.admin__me();
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_page_size integer := least(greatest(coalesce(p_page_size, 25), 1), 100);
  v_total integer;
  v_rows jsonb;
begin
  with filtered as (
    select jsonb_build_object(
        'id', a.id, 'teacherId', a.teacher_id,
        'teacherName', concat_ws(' ', nullif(t.honorific, ''), t.first_name, nullif(t.middle_name, ''), t.last_name),
        'teacherStatus', t.status, 'subjectCode', a.subject_code, 'subjectName', a.subject_name,
        'program', a.program, 'yearLevel', a.year_level, 'section', a.section,
        'academicYear', a.academic_year, 'semester', a.semester, 'status', a.status,
        'classId', c.id, 'classStatus', c.status,
        'codeActive', exists(select 1 from public.academic_class_codes cc where cc.class_id = c.id and cc.active and (cc.expires_at is null or cc.expires_at > clock_timestamp())),
        'lastProvisioning', (select jsonb_build_object('status', pr.status, 'attemptedAt', pr.attempted_at, 'errorCode', pr.error_code)
                               from public.class_provisioning_runs pr where pr.assignment_id = a.id order by pr.attempted_at desc limit 1),
        'updatedAt', a.updated_at, 'updatedBy', a.updated_by
      ) as payload, a.updated_at
      from public.academic_assignments a
      join public.teacher_masterlist t on t.employee_id = a.teacher_id
      left join public.academic_classes c on c.assignment_id = a.id
      where (coalesce(p_status, '') = '' or a.status = p_status)
        and (coalesce(p_q, '') = '' or
             concat_ws(' ', a.teacher_id, t.first_name, t.last_name, a.subject_code, a.subject_name,
                       a.program, a.section, a.academic_year, a.semester) ilike '%' || btrim(p_q) || '%')
  ), page_rows as (
    select payload, updated_at from filtered order by updated_at desc
     offset (v_page - 1) * v_page_size limit v_page_size
  )
  select (select count(*) from filtered),
         coalesce((select jsonb_agg(payload order by updated_at desc) from page_rows), '[]'::jsonb)
    into v_total, v_rows;
  return jsonb_build_object(
    'items', v_rows, 'total', v_total, 'page', v_page,
    'pages', greatest(ceil(v_total::numeric / v_page_size)::integer, 1),
    'pageSize', v_page_size
  );
end;
$$;

create or replace function public.admin_save_academic_assignment(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin text := public.admin__me();
  v_row jsonb;
  v_errors jsonb;
  v_id uuid;
begin
  v_row := public.academic__validate_assignment(p, 1);
  v_errors := v_row->'errors';
  if jsonb_array_length(v_errors) > 0 then
    raise exception '[VALIDATION] %', v_errors::text;
  end if;
  insert into public.academic_assignments(
    teacher_id, subject_code, subject_name, program, year_level, section, academic_year, semester, status, created_by, updated_by
  ) values (
    v_row->>'teacherId', v_row->>'subjectCode', v_row->>'subjectName', v_row->>'program',
    (v_row->>'yearLevel')::smallint, v_row->>'section', v_row->>'academicYear', v_row->>'semester', 'pending', v_admin, v_admin
  )
  returning id into v_id;
  perform public.admin__log(v_admin, 'assignment.create', v_id::text);
  insert into public.academic_audit_events(actor_portal, actor_id, action, assignment_id)
  values ('admin', v_admin, 'assignment.created', v_id);
  return jsonb_build_object('id', v_id, 'status', 'pending');
exception when unique_violation then
  raise exception '[DUPLICATE_ASSIGNMENT] This teacher already has the same subject, section and term assignment.';
end;
$$;

create or replace function public.admin_set_academic_assignment_status(p_assignment_id uuid, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin text := public.admin__me();
  v_assignment public.academic_assignments;
  v_class_id uuid;
  v_result jsonb;
  v_state text;
  v_message text;
begin
  if p_status is null or p_status not in ('approved', 'active', 'revoked') then
    raise exception '[VALIDATION] Status must be approved, active or revoked.';
  end if;
  perform pg_advisory_xact_lock(hashtext('academic-assignment'), hashtext(p_assignment_id::text));
  select * into v_assignment from public.academic_assignments where id = p_assignment_id for update;
  if not found then raise exception '[ASSIGNMENT_NOT_FOUND] Assignment does not exist.'; end if;

  if p_status = 'active' then
    if v_assignment.status <> 'approved' then
      raise exception '[INVALID_TRANSITION] Only an approved assignment can be activated. Use retry provisioning for active assignments.';
    end if;
    update public.academic_assignments set status = 'active', updated_at = now(), updated_by = v_admin where id = p_assignment_id;
    begin
      v_result := public.academic__provision_assignment(p_assignment_id, v_admin);
    exception when others then
      get stacked diagnostics v_state = returned_sqlstate, v_message = message_text;
      update public.academic_assignments set status = 'approved', updated_at = now(), updated_by = v_admin where id = p_assignment_id;
      insert into public.class_provisioning_runs(assignment_id, status, actor, error_code)
      values (p_assignment_id, 'failed', v_admin, v_state);
      perform public.admin__log(v_admin, 'assignment.provision', p_assignment_id::text, 'failed');
      insert into public.academic_audit_events(actor_portal, actor_id, action, assignment_id, details)
      values ('admin', v_admin, 'assignment.provision-failed', p_assignment_id, jsonb_build_object('errorCode', v_state));
      return jsonb_build_object('ok', false, 'status', 'approved', 'errorCode', v_state, 'message', v_message);
    end;
    perform public.admin__log(v_admin, 'assignment.activate', p_assignment_id::text);
    return v_result || jsonb_build_object('status', 'active');
  elsif p_status = 'revoked' then
    update public.academic_assignments set status = 'revoked', updated_at = now(), updated_by = v_admin where id = p_assignment_id;
    update public.academic_classes set status = 'closed', updated_at = now()
     where assignment_id = p_assignment_id returning id into v_class_id;
    update public.academic_class_codes set active = false, revoked_at = now(), revoked_by = v_admin
     where class_id = v_class_id and active;
  else
    if v_assignment.status = 'active' then raise exception '[INVALID_TRANSITION] Deactivate or revoke an active assignment before approval.'; end if;
    update public.academic_assignments set status = 'approved', updated_at = now(), updated_by = v_admin where id = p_assignment_id;
  end if;
  perform public.admin__log(v_admin, 'assignment.status', p_assignment_id::text || ' · ' || p_status);
  insert into public.academic_audit_events(actor_portal, actor_id, action, assignment_id, class_id, details)
  values ('admin', v_admin, 'assignment.status-changed', p_assignment_id, v_class_id, jsonb_build_object('status', p_status));
  return jsonb_build_object('ok', true, 'id', p_assignment_id, 'status', p_status);
end;
$$;

create or replace function public.admin_retry_academic_provisioning(p_assignment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin text := public.admin__me();
  v_result jsonb;
  v_state text;
  v_message text;
begin
  if not exists (select 1 from public.academic_assignments where id = p_assignment_id) then
    raise exception '[ASSIGNMENT_NOT_FOUND] Assignment does not exist.';
  end if;
  begin
    v_result := public.academic__provision_assignment(p_assignment_id, v_admin);
    perform public.admin__log(v_admin, 'assignment.provision-retry', p_assignment_id::text);
    return v_result;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_message = message_text;
    insert into public.class_provisioning_runs(assignment_id, status, actor, error_code)
    values (p_assignment_id, 'failed', v_admin, v_state);
    perform public.admin__log(v_admin, 'assignment.provision-retry', p_assignment_id::text, 'failed');
    return jsonb_build_object('ok', false, 'errorCode', v_state, 'message', v_message);
  end;
end;
$$;

create or replace function public.admin_import_academic_assignments(p_rows jsonb, p_apply boolean default false, p_idempotency_key text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin text := public.admin__me();
  v_item record;
  v_row jsonb;
  v_result jsonb;
  v_items jsonb := '[]'::jsonb;
  v_errors jsonb;
  v_seen text[] := array[]::text[];
  v_key text;
  v_request_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  v_request_hash text;
  v_prior_hash text;
  v_prior_response jsonb;
  v_created integer := 0;
  v_duplicate integer := 0;
  v_invalid integer := 0;
  v_id uuid;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception '[VALIDATION] Provide an assignment rows array.';
  end if;
  if jsonb_array_length(p_rows) < 1 or jsonb_array_length(p_rows) > 2000 then
    raise exception '[VALIDATION] Provide 1 to 2,000 assignment rows.';
  end if;
  if p_apply then
    if v_request_key is null or length(v_request_key) > 120 then raise exception '[VALIDATION] A valid import idempotency key is required.'; end if;
    perform pg_advisory_xact_lock(hashtext('academic-assignment-import'), 0);
    v_request_hash := encode(extensions.digest(convert_to(p_rows::text, 'UTF8'), 'sha256'), 'hex');
    select request_hash, response into v_prior_hash, v_prior_response
      from public.admin_idempotency
     where actor_email = v_admin and operation = 'academic-assignment-import' and request_key = v_request_key;
    if v_prior_response is not null then
      if v_prior_hash <> v_request_hash then raise exception '[IDEMPOTENCY_MISMATCH] This import key was already used for different assignment rows.'; end if;
      return v_prior_response || jsonb_build_object('alreadyApplied', true);
    end if;
  end if;

  for v_item in select value, ordinality from jsonb_array_elements(p_rows) with ordinality loop
    v_row := public.academic__validate_assignment(
      v_item.value,
      case when coalesce(v_item.value->>'line', '') ~ '^[0-9]{1,6}$'
           then (v_item.value->>'line')::integer else v_item.ordinality::integer end
    );
    v_errors := v_row->'errors';
    v_key := concat_ws(chr(31), v_row->>'teacherId', v_row->>'subjectCode', lower(v_row->>'program'),
                       v_row->>'yearLevel', public.academic__section_key(v_row->>'section', (v_row->>'yearLevel')::smallint),
                       v_row->>'academicYear', v_row->>'semester');
    if jsonb_array_length(v_errors) > 0 then
      v_invalid := v_invalid + 1;
      v_items := v_items || jsonb_build_array(v_row || jsonb_build_object('status', 'invalid'));
    elsif v_key = any(v_seen) or exists (
      select 1 from public.academic_assignments a
       where a.teacher_id = v_row->>'teacherId'
         and upper(btrim(a.subject_code)) = v_row->>'subjectCode'
         and lower(btrim(a.program)) = lower(v_row->>'program')
         and a.year_level = (v_row->>'yearLevel')::smallint
         and public.academic__section_key(a.section, a.year_level) =
             public.academic__section_key(v_row->>'section', (v_row->>'yearLevel')::smallint)
         and a.academic_year = v_row->>'academicYear'
         and a.semester = v_row->>'semester'
    ) then
      v_seen := array_append(v_seen, v_key);
      v_duplicate := v_duplicate + 1;
      v_items := v_items || jsonb_build_array(v_row || jsonb_build_object('status', 'duplicate'));
    else
      v_seen := array_append(v_seen, v_key);
      if p_apply then
        insert into public.academic_assignments(
          teacher_id, subject_code, subject_name, program, year_level, section, academic_year, semester, status, created_by, updated_by
        ) values (
          v_row->>'teacherId', v_row->>'subjectCode', v_row->>'subjectName', v_row->>'program',
          (v_row->>'yearLevel')::smallint, v_row->>'section', v_row->>'academicYear', v_row->>'semester', 'pending', v_admin, v_admin
        ) on conflict do nothing returning id into v_id;
        if v_id is null then
          v_duplicate := v_duplicate + 1;
          v_items := v_items || jsonb_build_array(v_row || jsonb_build_object('status', 'duplicate'));
        else
          v_created := v_created + 1;
          v_items := v_items || jsonb_build_array(v_row || jsonb_build_object('status', 'imported', 'assignmentId', v_id));
          insert into public.academic_audit_events(actor_portal, actor_id, action, assignment_id)
          values ('admin', v_admin, 'assignment.imported', v_id);
        end if;
      else
        v_items := v_items || jsonb_build_array(v_row || jsonb_build_object('status', 'new'));
      end if;
    end if;
  end loop;

  v_result := jsonb_build_object('applied', p_apply, 'created', v_created, 'duplicates', v_duplicate,
                                 'invalid', v_invalid, 'items', v_items);
  if p_apply then
    insert into public.admin_idempotency(actor_email, operation, request_key, request_hash, response)
    values (v_admin, 'academic-assignment-import', v_request_key, v_request_hash, v_result);
    perform public.admin__log(v_admin, 'assignment.import', v_created || ' created; ' || v_duplicate || ' duplicate; ' || v_invalid || ' invalid');
  end if;
  return v_result;
end;
$$;

create or replace function public.teacher_list_academic_classes()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_rows jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
    'classId', c.id, 'assignmentId', a.id, 'classStatus', c.status, 'assignmentStatus', a.status,
    'subjectCode', a.subject_code, 'subjectName', a.subject_name, 'program', a.program,
    'yearLevel', a.year_level, 'section', a.section, 'academicYear', a.academic_year, 'semester', a.semester,
    'codeActive', cc.id is not null
  ) order by a.academic_year desc, a.semester, a.subject_code, a.section), '[]'::jsonb)
    into v_rows
    from public.academic_assignments a
    left join public.academic_classes c on c.assignment_id = a.id
    left join lateral (
      select x.id from public.academic_class_codes x
       where x.class_id = c.id and x.active and (x.expires_at is null or x.expires_at > clock_timestamp())
       order by x.created_at desc limit 1
    ) cc on true
   where a.teacher_id = v_teacher;
  return v_rows;
end;
$$;

create or replace function public.teacher_reveal_academic_class_code(p_class_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_key text := public.academic__code_key();
  v_code text;
begin
  select extensions.pgp_sym_decrypt(cc.code_ciphertext, v_key) into v_code
    from public.academic_class_codes cc
    join public.academic_classes c on c.id = cc.class_id and c.status = 'active'
    join public.academic_assignments a on a.id = c.assignment_id and a.status = 'active' and a.teacher_id = v_teacher
   where cc.class_id = p_class_id and cc.active and (cc.expires_at is null or cc.expires_at > clock_timestamp())
   order by cc.created_at desc limit 1;
  if v_code is null then raise exception '[CLASS_CODE_UNAVAILABLE] No active class code is available.'; end if;
  insert into public.academic_audit_events(actor_portal, actor_id, action, class_id)
  values ('teacher', v_teacher, 'class-code.revealed', p_class_id);
  return v_code;
end;
$$;

create or replace function public.teacher_rotate_academic_class_code(p_class_id uuid, p_expires_at timestamptz default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_code text;
begin
  perform 1 from public.academic_classes c
    join public.academic_assignments a on a.id = c.assignment_id
   where c.id = p_class_id and c.status = 'active' and a.status = 'active' and a.teacher_id = v_teacher
   for update of c;
  if not found then raise exception '[CLASS_NOT_FOUND] Active assigned class was not found.'; end if;
  if p_expires_at is not null and p_expires_at <= clock_timestamp() then raise exception '[VALIDATION] Expiration must be in the future.'; end if;
  v_code := public.academic__issue_class_code(p_class_id, v_teacher);
  update public.academic_class_codes set expires_at = p_expires_at
   where class_id = p_class_id and active;
  insert into public.academic_audit_events(actor_portal, actor_id, action, class_id)
  values ('teacher', v_teacher, 'class-code.rotated', p_class_id);
  return v_code;
end;
$$;

create or replace function public.teacher_revoke_academic_class_code(p_class_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_count integer;
begin
  perform 1 from public.academic_classes c
    join public.academic_assignments a on a.id = c.assignment_id
   where c.id = p_class_id and a.teacher_id = v_teacher
   for update of c;
  if not found then raise exception '[CLASS_NOT_FOUND] Assigned class was not found.'; end if;
  update public.academic_class_codes set active = false, revoked_at = now(), revoked_by = v_teacher
   where class_id = p_class_id and active;
  get diagnostics v_count = row_count;
  insert into public.academic_audit_events(actor_portal, actor_id, action, class_id, details)
  values ('teacher', v_teacher, 'class-code.revoked', p_class_id, jsonb_build_object('codes', v_count));
  return jsonb_build_object('revoked', v_count > 0);
end;
$$;

create or replace function public.student_find_academic_class_by_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[[:space:]-]', '', 'g'));
  v_row record;
begin
  if v_code !~ '^[A-HJ-NP-Z2-9]{12}$' then raise exception '[INVALID_CLASS_CODE] Enter a valid 12-character class code.'; end if;
  select c.id, a.subject_code, a.subject_name, a.program, a.year_level, a.section,
         a.academic_year, a.semester, a.teacher_id, t.first_name, t.last_name
    into v_row
    from public.academic_class_codes cc
    join public.academic_classes c on c.id = cc.class_id and c.status = 'active'
    join public.academic_assignments a on a.id = c.assignment_id and a.status = 'active'
    join public.teacher_masterlist t on t.employee_id = a.teacher_id and t.status = 'active'
   where cc.code_hash = extensions.digest(convert_to(v_code, 'UTF8'), 'sha256')
     and cc.active and (cc.expires_at is null or cc.expires_at > clock_timestamp())
   limit 1;
  if not found then raise exception '[INVALID_CLASS_CODE] This code is invalid, revoked or expired.'; end if;
  if not public.academic__eligible_student(v_row.id, v_student) then
    raise exception '[NOT_ELIGIBLE] Your official program, year, section or academic term does not match this class.';
  end if;
  return jsonb_build_object('classId', v_row.id, 'subjectCode', v_row.subject_code, 'subjectName', v_row.subject_name,
    'program', v_row.program, 'yearLevel', v_row.year_level, 'section', v_row.section,
    'academicYear', v_row.academic_year, 'semester', v_row.semester,
    'teacherName', concat_ws(' ', v_row.first_name, v_row.last_name));
end;
$$;

create or replace function public.student_join_academic_class(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[[:space:]-]', '', 'g'));
  v_code_hash bytea;
  v_assignment_id uuid;
  v_teacher_id text;
  v_class_id uuid;
  v_result jsonb;
  v_inserted integer;
begin
  if v_code !~ '^[A-HJ-NP-Z2-9]{12}$' then raise exception '[INVALID_CLASS_CODE] Enter a valid 12-character class code.'; end if;
  v_code_hash := extensions.digest(convert_to(v_code, 'UTF8'), 'sha256');

  perform 1 from public.student_masterlist where student_id = v_student and status = 'enrolled' for update;
  if not found then raise exception '[STUDENT_SESSION_INVALID] Student enrollment is not active.'; end if;
  perform 1 from public.portal_identities
   where portal = 'student' and external_id = v_student and auth_user_id = auth.uid() and active
   for update;
  if not found then raise exception '[STUDENT_SESSION_INVALID] Not signed in as an active student.'; end if;

  select a.id, a.teacher_id into v_assignment_id, v_teacher_id
    from public.academic_class_codes cc
    join public.academic_classes c on c.id = cc.class_id
    join public.academic_assignments a on a.id = c.assignment_id
   where cc.code_hash = v_code_hash;
  if not found then raise exception '[INVALID_CLASS_CODE] This code is invalid, revoked or expired.'; end if;
  perform 1 from public.teacher_masterlist where employee_id = v_teacher_id for update;
  perform 1 from public.academic_assignments where id = v_assignment_id for update;
  select c.id into v_class_id from public.academic_classes c
   where c.assignment_id = v_assignment_id for update;
  perform 1 from public.academic_class_codes where code_hash = v_code_hash for update;

  v_result := public.student_find_academic_class_by_code(v_code);
  v_class_id := (v_result->>'classId')::uuid;
  perform pg_advisory_xact_lock(hashtext('academic-enrollment'), hashtext(v_student || ':' || v_class_id::text));
  if exists (select 1 from public.academic_enrollments e where e.class_id = v_class_id and e.student_id = v_student and e.status = 'active') then
    raise exception '[ALREADY_ENROLLED] You are already enrolled in this class.';
  end if;
  if not public.academic__eligible_student(v_class_id, v_student) then
    raise exception '[NOT_ELIGIBLE] Your official academic record no longer matches this class.';
  end if;
  insert into public.academic_enrollments(class_id, student_id)
  values (v_class_id, v_student)
  on conflict (class_id, student_id) where status = 'active' do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted = 0 then raise exception '[ALREADY_ENROLLED] You are already enrolled in this class.'; end if;
  insert into public.academic_audit_events(actor_portal, actor_id, action, class_id, student_id)
  values ('student', v_student, 'student.enrolled', v_class_id, v_student);
  return v_result || jsonb_build_object('joinedAt', now());
end;
$$;

create or replace function public.student_list_academic_classes()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
  v_rows jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
    'classId', c.id, 'subjectCode', a.subject_code, 'subjectName', a.subject_name,
    'program', a.program, 'yearLevel', a.year_level, 'section', a.section,
    'academicYear', a.academic_year, 'semester', a.semester, 'teacherName', concat_ws(' ', t.first_name, t.last_name),
    'joinedAt', e.joined_at
  ) order by a.subject_code, a.section), '[]'::jsonb)
    into v_rows
    from public.academic_enrollments e
    join public.academic_classes c on c.id = e.class_id and c.status = 'active'
    join public.academic_assignments a on a.id = c.assignment_id and a.status = 'active'
    join public.teacher_masterlist t on t.employee_id = a.teacher_id and t.status = 'active'
   where e.student_id = v_student and e.status = 'active'
     and public.academic__eligible_student(c.id, v_student);
  return v_rows;
end;
$$;

create or replace function public.academic__teacher_status_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_class record;
begin
  if new.status is distinct from old.status and new.status <> 'active' then
    for v_class in
      select c.id, c.assignment_id
        from public.academic_classes c
        join public.academic_assignments a on a.id = c.assignment_id
       where a.teacher_id = new.employee_id and c.status = 'active'
       for update of c
    loop
      update public.academic_classes set status = 'closed', updated_at = now() where id = v_class.id;
      update public.academic_class_codes set active = false, revoked_at = now(), revoked_by = coalesce(new.updated_by, 'system')
       where class_id = v_class.id and active;
      insert into public.academic_audit_events(actor_portal, actor_id, action, assignment_id, class_id)
      values ('system', coalesce(new.updated_by, 'system'), 'teacher-inactive.class-closed', v_class.assignment_id, v_class.id);
    end loop;
  end if;
  return new;
end;
$$;

drop trigger if exists academic_teacher_status_changed on public.teacher_masterlist;
create trigger academic_teacher_status_changed
  after update of status on public.teacher_masterlist
  for each row execute function public.academic__teacher_status_changed();

revoke all on function public.academic__code_key() from public, anon, authenticated;
revoke all on function public.academic__section_key(text, smallint) from public, anon, authenticated;
revoke all on function public.academic__teacher_id() from public, anon, authenticated;
revoke all on function public.academic__student_id() from public, anon, authenticated;
revoke all on function public.academic__eligible_student(uuid, text) from public, anon, authenticated;
revoke all on function public.academic__issue_class_code(uuid, text) from public, anon, authenticated;
revoke all on function public.academic__provision_assignment(uuid, text) from public, anon, authenticated;
revoke all on function public.academic__validate_assignment(jsonb, integer) from public, anon, authenticated;
revoke all on function public.academic__teacher_status_changed() from public, anon, authenticated;

revoke all on function public.admin_list_academic_assignments(text, text, integer, integer) from public, anon, authenticated;
revoke all on function public.admin_save_academic_assignment(jsonb) from public, anon, authenticated;
revoke all on function public.admin_set_academic_assignment_status(uuid, text) from public, anon, authenticated;
revoke all on function public.admin_retry_academic_provisioning(uuid) from public, anon, authenticated;
revoke all on function public.admin_import_academic_assignments(jsonb, boolean, text) from public, anon, authenticated;
revoke all on function public.teacher_list_academic_classes() from public, anon, authenticated;
revoke all on function public.teacher_reveal_academic_class_code(uuid) from public, anon, authenticated;
revoke all on function public.teacher_rotate_academic_class_code(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.teacher_revoke_academic_class_code(uuid) from public, anon, authenticated;
revoke all on function public.student_find_academic_class_by_code(text) from public, anon, authenticated;
revoke all on function public.student_join_academic_class(text) from public, anon, authenticated;
revoke all on function public.student_list_academic_classes() from public, anon, authenticated;

grant execute on function public.admin_list_academic_assignments(text, text, integer, integer) to authenticated;
grant execute on function public.admin_save_academic_assignment(jsonb) to authenticated;
grant execute on function public.admin_set_academic_assignment_status(uuid, text) to authenticated;
grant execute on function public.admin_retry_academic_provisioning(uuid) to authenticated;
grant execute on function public.admin_import_academic_assignments(jsonb, boolean, text) to authenticated;
grant execute on function public.teacher_list_academic_classes() to authenticated;
grant execute on function public.teacher_reveal_academic_class_code(uuid) to authenticated;
grant execute on function public.teacher_rotate_academic_class_code(uuid, timestamptz) to authenticated;
grant execute on function public.teacher_revoke_academic_class_code(uuid) to authenticated;
grant execute on function public.student_find_academic_class_by_code(text) to authenticated;
grant execute on function public.student_join_academic_class(text) to authenticated;
grant execute on function public.student_list_academic_classes() to authenticated;

grant execute on function public.admin_list_academic_assignments(text, text, integer, integer) to service_role;
grant execute on function public.admin_save_academic_assignment(jsonb) to service_role;
grant execute on function public.admin_set_academic_assignment_status(uuid, text) to service_role;
grant execute on function public.admin_retry_academic_provisioning(uuid) to service_role;
grant execute on function public.admin_import_academic_assignments(jsonb, boolean, text) to service_role;
grant execute on function public.teacher_list_academic_classes() to service_role;
grant execute on function public.teacher_reveal_academic_class_code(uuid) to service_role;
grant execute on function public.teacher_rotate_academic_class_code(uuid, timestamptz) to service_role;
grant execute on function public.teacher_revoke_academic_class_code(uuid) to service_role;
grant execute on function public.student_find_academic_class_by_code(text) to service_role;
grant execute on function public.student_join_academic_class(text) to service_role;
grant execute on function public.student_list_academic_classes() to service_role;

-- Class-code signing key. Created once, inside the database, as a random
-- 64-character value stored encrypted in Supabase Vault; never leaves the
-- server and is never shown. Skipped if the secret already exists.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'academic_class_code_key') then
    perform vault.create_secret(
      replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
      'academic_class_code_key',
      'Signs and hashes academic class join codes (academic__code_key).'
    );
  end if;
end;
$$;