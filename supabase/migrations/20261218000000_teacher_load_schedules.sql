-- Teacher load out (teaching load) upload, class schedules and teacher class editing.
--
--   teacher_import_load(rows, apply, key, file)  Upload Center → "Load out / schedule".
--       Preview first (changes nothing), then apply. Each row is one class
--       (subject, program, year, section, term) and optionally one meeting
--       (days, start, end, room). New classes are created for the signed-in
--       teacher right away (active, with a class code); existing classes get
--       the new meetings. Schedule conflicts (same teacher, or same room) are
--       refused per row.
--   teacher_get_academic_class / teacher_update_academic_class /
--   teacher_remove_academic_class      edit or remove a class the teacher
--       uploaded. Subject code, program, year, section and term can only
--       change while nobody is enrolled and there are no examinations.
--       Classes assigned by the Super Admin keep their details (schedules
--       can still be managed).
--   teacher_list_class_schedules / teacher_save_class_schedule /
--   teacher_cancel_class_schedule      the Schedules page.
--   teacher_list_load_uploads          upload history.
--
-- Additive only: two new tables, one new column with a default, new
-- functions. Nothing is dropped or deleted. Safe to re-run.

do $$
begin
  if to_regclass('public.academic_assignments') is null
     or to_regclass('public.academic_classes') is null
     or to_regclass('public.academic_exams') is null
     or to_regclass('public.academic_enrollments') is null
     or to_regprocedure('public.academic__teacher_id()') is null
     or to_regprocedure('public.academic__issue_class_code(uuid,text)') is null
     or to_regprocedure('public.academic__validate_assignment(jsonb,integer)') is null
     or to_regprocedure('public.academic__section_key(text,smallint)') is null
     or to_regprocedure('public.academic_exam__idempotency_get(text,text,text,text,jsonb)') is null
     or to_regprocedure('public.admin__log(text,text,text,text)') is null then
    raise exception 'Apply the academic provisioning and examination lifecycle migrations first. Nothing was changed.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
alter table public.academic_assignments
  add column if not exists source text not null default 'admin';
do $$
begin
  if not exists (select 1 from pg_constraint
                  where conname = 'academic_assignments_source_check'
                    and conrelid = 'public.academic_assignments'::regclass) then
    alter table public.academic_assignments
      add constraint academic_assignments_source_check check (source in ('admin', 'teacher-load'));
  end if;
end;
$$;

create table if not exists public.academic_class_schedules (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.academic_classes(id) on update cascade on delete restrict,
  days smallint[] not null check (cardinality(days) between 1 and 7 and days <@ array[0, 1, 2, 3, 4, 5, 6]::smallint[]),
  start_time time not null,
  end_time time not null,
  mode text not null default 'room' check (mode in ('room', 'online')),
  location text not null default '' check (length(location) <= 120),
  instructions text not null default '' check (length(instructions) <= 500),
  status text not null default 'active' check (status in ('active', 'cancelled')),
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  created_by text not null,
  updated_at timestamptz not null default now(),
  updated_by text not null,
  check (end_time > start_time)
);
create index if not exists academic_class_schedules_class_idx on public.academic_class_schedules(class_id, status);

create table if not exists public.academic_load_uploads (
  id uuid primary key default gen_random_uuid(),
  teacher_id text not null references public.teacher_masterlist(employee_id) on update cascade on delete restrict,
  file_name text not null default '' check (length(file_name) <= 200),
  row_count integer not null default 0,
  classes_created integer not null default 0,
  classes_restored integer not null default 0,
  schedules_added integer not null default 0,
  rejected integer not null default 0,
  uploaded_at timestamptz not null default now()
);
create index if not exists academic_load_uploads_teacher_idx on public.academic_load_uploads(teacher_id, uploaded_at desc);

alter table public.academic_class_schedules enable row level security;
alter table public.academic_load_uploads enable row level security;
revoke all on public.academic_class_schedules, public.academic_load_uploads from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- Helpers (not callable from the browser)
-- ---------------------------------------------------------------------
create or replace function public.academic__time12(p time)
returns text
language sql
immutable
set search_path = ''
as $$
  select ((extract(hour from p)::integer + 11) % 12 + 1)::text || ':'
      || lpad(extract(minute from p)::integer::text, 2, '0')
      || case when extract(hour from p) < 12 then ' AM' else ' PM' end;
$$;

create or replace function public.academic__time24(p time)
returns text
language sql
immutable
set search_path = ''
as $$
  select lpad(extract(hour from p)::integer::text, 2, '0') || ':' || lpad(extract(minute from p)::integer::text, 2, '0');
$$;

create or replace function public.academic__schedule_text(p_days smallint[], p_start time, p_end time)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce((select string_agg((array['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'])[d + 1], ', '
                                     order by case when d = 0 then 7 else d end)
                     from unnest(p_days) as d), '')
      || ' ' || public.academic__time12(p_start) || '–' || public.academic__time12(p_end);
$$;

-- Validate one meeting. -> { issues: [{ field, message }], days, start, end, mode, location, instructions }
create or replace function public.academic__check_schedule(p jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_issues jsonb := '[]'::jsonb;
  v_days smallint[];
  v_bad integer;
  v_start_t text := btrim(coalesce(p->>'start', ''));
  v_end_t text := btrim(coalesce(p->>'end', ''));
  v_start time;
  v_end time;
  v_mode text := lower(coalesce(nullif(btrim(p->>'mode'), ''), 'room'));
  v_loc text := btrim(regexp_replace(coalesce(p->>'location', ''), '\s+', ' ', 'g'));
  v_ins text := btrim(coalesce(p->>'instructions', ''));
begin
  if jsonb_typeof(p->'days') is distinct from 'array' or jsonb_array_length(p->'days') = 0 then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('field', 'days', 'message', 'Choose at least one meeting day.'));
  else
    select count(*) filter (where x !~ '^[0-6]$') into v_bad from jsonb_array_elements_text(p->'days') as x;
    if v_bad > 0 then
      v_issues := v_issues || jsonb_build_array(jsonb_build_object('field', 'days', 'message', 'Meeting days are not valid.'));
    else
      select array_agg(distinct x::smallint order by x::smallint) into v_days from jsonb_array_elements_text(p->'days') as x;
    end if;
  end if;
  if v_start_t !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$' then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('field', 'start', 'message', 'Enter a valid start time.'));
  else
    v_start := v_start_t::time;
  end if;
  if v_end_t !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$' then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('field', 'end', 'message', 'Enter a valid end time.'));
  else
    v_end := v_end_t::time;
  end if;
  if v_start is not null and v_end is not null and v_end <= v_start then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('field', 'end', 'message', 'The end time must be after the start time.'));
  end if;
  if v_mode not in ('room', 'online') then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('field', 'mode', 'message', 'Mode must be classroom or online.'));
  end if;
  if length(v_loc) > 120 or v_loc ~ '^[=+@-]' then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('field', 'location', 'message', 'Room: at most 120 characters, and it cannot start with =, +, - or @.'));
  end if;
  if length(v_ins) > 500 then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('field', 'instructions', 'message', 'Instructions can be at most 500 characters.'));
  end if;
  return jsonb_build_object('issues', v_issues, 'days', coalesce(to_jsonb(v_days), '[]'::jsonb),
    'start', case when v_start is null then null else public.academic__time24(v_start) end,
    'end', case when v_end is null then null else public.academic__time24(v_end) end,
    'mode', v_mode, 'location', v_loc, 'instructions', v_ins);
end;
$$;

-- Active meetings that overlap: anything the same teacher teaches, or the
-- same physical room (rooms like "TBA" are not compared).
create or replace function public.academic__schedule_conflicts(
  p_teacher text, p_class_id uuid, p_days smallint[], p_start time, p_end time,
  p_mode text, p_location text, p_exclude uuid[]
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'reason', case when a.teacher_id = p_teacher
                     then case when s.class_id = p_class_id then 'same class' else 'you teach another class then' end
                     else 'room already in use' end,
      'classLabel', a.subject_code || ' · ' || a.section,
      'text', public.academic__schedule_text(s.days, s.start_time, s.end_time),
      'location', s.location
    ) order by a.subject_code, a.section), '[]'::jsonb)
    from public.academic_class_schedules s
    join public.academic_classes c on c.id = s.class_id and c.status = 'active'
    join public.academic_assignments a on a.id = c.assignment_id and a.status = 'active'
   where s.status = 'active'
     and not (s.id = any(coalesce(p_exclude, '{}'::uuid[])))
     and s.days && p_days
     and s.start_time < p_end and p_start < s.end_time
     and (a.teacher_id = p_teacher
          or (p_mode = 'room' and s.mode = 'room'
              and btrim(coalesce(p_location, '')) <> ''
              and lower(btrim(p_location)) not in ('tba', 'tbd', 'to be announced', 'n/a', 'na', 'none', '-')
              and lower(btrim(s.location)) = lower(btrim(p_location))));
$$;

create or replace function public.academic__schedule_json(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', s.id, 'classId', s.class_id, 'classLabel', a.subject_code || ' · ' || a.section,
    'subjectCode', a.subject_code, 'subjectTitle', a.subject_name, 'section', a.section,
    'days', to_jsonb(s.days), 'start', public.academic__time24(s.start_time), 'end', public.academic__time24(s.end_time),
    'mode', s.mode, 'location', s.location, 'instructions', s.instructions,
    'status', s.status, 'version', s.version,
    'text', public.academic__schedule_text(s.days, s.start_time, s.end_time), 'updatedAt', s.updated_at)
    from public.academic_class_schedules s
    join public.academic_classes c on c.id = s.class_id
    join public.academic_assignments a on a.id = c.assignment_id
   where s.id = p_id;
$$;

-- ---------------------------------------------------------------------
-- Schedules page
-- ---------------------------------------------------------------------
create or replace function public.teacher_list_class_schedules()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
begin
  return coalesce((
    select jsonb_agg(public.academic__schedule_json(s.id) order by a.subject_code, a.section, s.start_time)
      from public.academic_class_schedules s
      join public.academic_classes c on c.id = s.class_id and c.status = 'active'
      join public.academic_assignments a on a.id = c.assignment_id and a.status = 'active'
     where a.teacher_id = v_teacher
  ), '[]'::jsonb);
end;
$$;

-- p: { id?, classId, days, start, end, mode, location, instructions, baseVersion?, idempotencyKey }
create or replace function public.teacher_save_class_schedule(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_actor text;
  v_replay jsonb;
  v_class_id uuid;
  v_id uuid;
  v_cur public.academic_class_schedules;
  v_chk jsonb;
  v_days smallint[];
  v_start time;
  v_end time;
  v_conf jsonb;
  v_result jsonb;
begin
  v_actor := 'teacher:' || v_teacher;
  if jsonb_typeof(p) is distinct from 'object' then raise exception '[VALIDATION] Schedule data is required.'; end if;
  v_replay := public.academic_exam__idempotency_get('teacher', v_teacher, p->>'idempotencyKey', 'saveSchedule', p);
  if v_replay is not null then return v_replay; end if;
  begin v_class_id := (p->>'classId')::uuid;
  exception when others then raise exception '[VALIDATION] Choose one of your active classes.'; end;
  if v_class_id is null or not exists (
    select 1 from public.academic_classes c join public.academic_assignments a on a.id = c.assignment_id
     where c.id = v_class_id and c.status = 'active' and a.status = 'active' and a.teacher_id = v_teacher
  ) then raise exception '[NOT_FOUND] This active class is not assigned to your account.'; end if;

  v_chk := public.academic__check_schedule(p);
  if jsonb_array_length(v_chk->'issues') > 0 then
    raise exception '[VALIDATION] Check the highlighted fields.' using detail = jsonb_build_object('issues', v_chk->'issues')::text;
  end if;
  v_days := array(select x::smallint from jsonb_array_elements_text(v_chk->'days') as x);
  v_start := (v_chk->>'start')::time;
  v_end := (v_chk->>'end')::time;

  -- One schedule write at a time, so two overlapping saves cannot both pass.
  perform pg_advisory_xact_lock(hashtext('academic-schedules'), 0);

  if nullif(p->>'id', '') is not null then
    begin v_id := (p->>'id')::uuid;
    exception when others then raise exception '[VALIDATION] Invalid schedule ID.'; end;
    select s.* into v_cur
      from public.academic_class_schedules s
      join public.academic_classes c on c.id = s.class_id
      join public.academic_assignments a on a.id = c.assignment_id
     where s.id = v_id and a.teacher_id = v_teacher
     for update of s;
    if not found then raise exception '[NOT_FOUND] This schedule is not assigned to your account.'; end if;
    if v_cur.status <> 'active' then raise exception '[NOT_ALLOWED] A cancelled schedule cannot be edited. Add a new one.'; end if;
    if coalesce(p->>'baseVersion', '') !~ '^[0-9]{1,9}$' or (p->>'baseVersion')::integer <> v_cur.version then
      raise exception '[VERSION_CONFLICT] This schedule changed elsewhere. Reload it before saving.';
    end if;
  end if;

  v_conf := public.academic__schedule_conflicts(v_teacher, v_class_id, v_days, v_start, v_end,
                                                v_chk->>'mode', v_chk->>'location',
                                                case when v_id is null then '{}'::uuid[] else array[v_id] end);
  if jsonb_array_length(v_conf) > 0 then
    raise exception '[SCHEDULE_CONFLICT] This meeting overlaps another one. Nothing was saved.'
      using detail = jsonb_build_object('conflicts', v_conf)::text;
  end if;

  if v_id is null then
    insert into public.academic_class_schedules(class_id, days, start_time, end_time, mode, location, instructions, created_by, updated_by)
    values (v_class_id, v_days, v_start, v_end, v_chk->>'mode', v_chk->>'location', v_chk->>'instructions', v_actor, v_actor)
    returning id into v_id;
  else
    update public.academic_class_schedules
       set class_id = v_class_id, days = v_days, start_time = v_start, end_time = v_end,
           mode = v_chk->>'mode', location = v_chk->>'location', instructions = v_chk->>'instructions',
           version = version + 1, updated_at = now(), updated_by = v_actor
     where id = v_id;
  end if;
  insert into public.academic_audit_events(actor_portal, actor_id, action, class_id, details)
  values ('teacher', v_teacher, case when v_cur.id is null then 'schedule.created' else 'schedule.edited' end, v_class_id,
          jsonb_build_object('scheduleId', v_id));
  v_result := public.academic__schedule_json(v_id);
  perform public.academic_exam__idempotency_save('teacher', v_teacher, p->>'idempotencyKey', 'saveSchedule', p, v_result);
  return v_result;
end;
$$;

create or replace function public.teacher_cancel_class_schedule(p_schedule_id uuid, p_base_version integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_cur public.academic_class_schedules;
begin
  select s.* into v_cur
    from public.academic_class_schedules s
    join public.academic_classes c on c.id = s.class_id
    join public.academic_assignments a on a.id = c.assignment_id
   where s.id = p_schedule_id and a.teacher_id = v_teacher
   for update of s;
  if not found then raise exception '[NOT_FOUND] This schedule is not assigned to your account.'; end if;
  if v_cur.status <> 'active' then raise exception '[NOT_ALLOWED] This schedule is already cancelled.'; end if;
  if p_base_version is distinct from v_cur.version then
    raise exception '[VERSION_CONFLICT] This schedule changed elsewhere. Reload it first.';
  end if;
  update public.academic_class_schedules
     set status = 'cancelled', version = version + 1, updated_at = now(), updated_by = 'teacher:' || v_teacher
   where id = p_schedule_id;
  insert into public.academic_audit_events(actor_portal, actor_id, action, class_id, details)
  values ('teacher', v_teacher, 'schedule.cancelled', v_cur.class_id, jsonb_build_object('scheduleId', p_schedule_id));
  return public.academic__schedule_json(p_schedule_id);
end;
$$;

-- ---------------------------------------------------------------------
-- One class: details, edit, remove
-- ---------------------------------------------------------------------
create or replace function public.teacher_get_academic_class(p_class_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_a public.academic_assignments;
  v_class_status text;
  v_enrolled integer;
  v_exams integer;
  v_open_exams integer;
begin
  select a.* into v_a
    from public.academic_classes c
    join public.academic_assignments a on a.id = c.assignment_id
   where c.id = p_class_id and a.teacher_id = v_teacher;
  if not found then raise exception '[CLASS_NOT_FOUND] This class is not assigned to your account.'; end if;
  select c.status into v_class_status from public.academic_classes c where c.id = p_class_id;
  select count(*) into v_enrolled from public.academic_enrollments e where e.class_id = p_class_id and e.status = 'active';
  select count(*), count(*) filter (where x.status <> 'archived') into v_exams, v_open_exams
    from public.academic_exams x where x.class_id = p_class_id;
  return jsonb_build_object(
    'classId', p_class_id, 'assignmentId', v_a.id, 'classStatus', v_class_status, 'assignmentStatus', v_a.status,
    'source', v_a.source, 'subjectCode', v_a.subject_code, 'subjectName', v_a.subject_name,
    'program', v_a.program, 'yearLevel', v_a.year_level, 'section', v_a.section,
    'academicYear', v_a.academic_year, 'semester', v_a.semester, 'updatedAt', v_a.updated_at,
    'enrolledCount', v_enrolled, 'examCount', v_exams,
    'detailsEditable', v_a.source = 'teacher-load' and v_a.status = 'active' and v_class_status = 'active',
    'identityEditable', v_a.source = 'teacher-load' and v_a.status = 'active' and v_class_status = 'active'
                        and v_enrolled = 0 and v_exams = 0,
    'removable', v_a.source = 'teacher-load' and v_a.status = 'active' and v_enrolled = 0 and v_open_exams = 0,
    'schedules', coalesce((select jsonb_agg(public.academic__schedule_json(s.id) order by s.status, s.start_time)
                             from public.academic_class_schedules s where s.class_id = p_class_id), '[]'::jsonb));
end;
$$;

-- p: { classId, updatedAt, subjectName, subjectCode?, program?, yearLevel?, section?, academicYear?, semester? }
create or replace function public.teacher_update_academic_class(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_actor text;
  v_class_id uuid;
  v_a public.academic_assignments;
  v_class_status text;
  v_row jsonb;
  v_identity_changed boolean;
  v_since timestamptz;
begin
  v_actor := 'teacher:' || v_teacher;
  if jsonb_typeof(p) is distinct from 'object' then raise exception '[VALIDATION] Class details are required.'; end if;
  begin v_class_id := (p->>'classId')::uuid;
  exception when others then raise exception '[VALIDATION] Invalid class.'; end;
  select a.* into v_a
    from public.academic_classes c
    join public.academic_assignments a on a.id = c.assignment_id
   where c.id = v_class_id and a.teacher_id = v_teacher
   for update of a;
  if not found then raise exception '[CLASS_NOT_FOUND] This class is not assigned to your account.'; end if;
  select c.status into v_class_status from public.academic_classes c where c.id = v_class_id;
  if v_a.source <> 'teacher-load' then
    raise exception '[NOT_ALLOWED] This class was assigned by the Super Admin, so its details can only be changed there. You can still manage its schedules.';
  end if;
  if v_a.status <> 'active' or v_class_status <> 'active' then
    raise exception '[CLASS_NOT_ACTIVE] Only an active class can be edited.';
  end if;
  begin v_since := (p->>'updatedAt')::timestamptz;
  exception when others then v_since := null; end;
  if v_since is null or v_since <> v_a.updated_at then
    raise exception '[VERSION_CONFLICT] This class changed elsewhere. Reload it before saving.';
  end if;

  v_row := public.academic__validate_assignment(jsonb_build_object(
    'teacherId', v_teacher,
    'subjectCode', coalesce(p->>'subjectCode', v_a.subject_code),
    'subjectName', coalesce(p->>'subjectName', v_a.subject_name),
    'program', coalesce(p->>'program', v_a.program),
    'yearLevel', coalesce(p->>'yearLevel', v_a.year_level::text),
    'section', coalesce(p->>'section', v_a.section),
    'academicYear', coalesce(p->>'academicYear', v_a.academic_year),
    'semester', coalesce(p->>'semester', v_a.semester)), 1);
  if jsonb_array_length(v_row->'errors') > 0 then
    raise exception '[VALIDATION] %', (select string_agg(x, ' ') from jsonb_array_elements_text(v_row->'errors') as x);
  end if;

  v_identity_changed := v_row->>'subjectCode' <> v_a.subject_code
    or v_row->>'program' <> v_a.program
    or (v_row->>'yearLevel')::smallint <> v_a.year_level
    or v_row->>'section' <> v_a.section
    or v_row->>'academicYear' <> v_a.academic_year
    or v_row->>'semester' <> v_a.semester;
  if v_identity_changed and (
       exists (select 1 from public.academic_enrollments e where e.class_id = v_class_id and e.status = 'active')
    or exists (select 1 from public.academic_exams x where x.class_id = v_class_id)) then
    raise exception '[CLASS_IN_USE] Subject code, program, year, section and term cannot change once students are enrolled or examinations exist. Only the subject name can be changed.';
  end if;

  begin
    update public.academic_assignments
       set subject_code = v_row->>'subjectCode', subject_name = v_row->>'subjectName',
           program = v_row->>'program', year_level = (v_row->>'yearLevel')::smallint,
           section = v_row->>'section', academic_year = v_row->>'academicYear', semester = v_row->>'semester',
           updated_at = clock_timestamp(), updated_by = v_actor
     where id = v_a.id;
  exception when unique_violation then
    raise exception '[DUPLICATE_CLASS] You already have a class with this subject, section and term.';
  end;
  insert into public.academic_audit_events(actor_portal, actor_id, action, assignment_id, class_id, details)
  values ('teacher', v_teacher, 'class.edited-by-teacher', v_a.id, v_class_id,
          jsonb_build_object('identityChanged', v_identity_changed));
  return public.teacher_get_academic_class(v_class_id);
end;
$$;

create or replace function public.teacher_remove_academic_class(p_class_id uuid, p_updated_at timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_actor text;
  v_a public.academic_assignments;
begin
  v_actor := 'teacher:' || v_teacher;
  select a.* into v_a
    from public.academic_classes c
    join public.academic_assignments a on a.id = c.assignment_id
   where c.id = p_class_id and a.teacher_id = v_teacher
   for update of a;
  if not found then raise exception '[CLASS_NOT_FOUND] This class is not assigned to your account.'; end if;
  if v_a.source <> 'teacher-load' then
    raise exception '[NOT_ALLOWED] This class was assigned by the Super Admin. Only the Super Admin can remove it.';
  end if;
  if v_a.status <> 'active' then raise exception '[NOT_ALLOWED] This class is not active.'; end if;
  if p_updated_at is distinct from v_a.updated_at then
    raise exception '[VERSION_CONFLICT] This class changed elsewhere. Reload it first.';
  end if;
  if exists (select 1 from public.academic_enrollments e where e.class_id = p_class_id and e.status = 'active') then
    raise exception '[CLASS_IN_USE] Students are enrolled in this class, so it cannot be removed.';
  end if;
  if exists (select 1 from public.academic_exams x where x.class_id = p_class_id and x.status <> 'archived') then
    raise exception '[CLASS_IN_USE] This class has examinations. Archive them first.';
  end if;
  -- Nothing is deleted: the class is closed and can be restored by uploading it again.
  update public.academic_assignments set status = 'revoked', updated_at = clock_timestamp(), updated_by = v_actor where id = v_a.id;
  update public.academic_classes set status = 'closed', updated_at = now() where id = p_class_id;
  update public.academic_class_codes set active = false, revoked_at = now(), revoked_by = v_teacher
   where class_id = p_class_id and active;
  update public.academic_class_schedules set status = 'cancelled', version = version + 1, updated_at = now(), updated_by = v_actor
   where class_id = p_class_id and status = 'active';
  insert into public.academic_audit_events(actor_portal, actor_id, action, assignment_id, class_id)
  values ('teacher', v_teacher, 'class.removed-by-teacher', v_a.id, p_class_id);
  perform public.admin__log(v_actor, 'teacher.class.remove', v_a.subject_code || ' · ' || v_a.section);
  return jsonb_build_object('removed', true, 'classId', p_class_id);
end;
$$;

-- ---------------------------------------------------------------------
-- Load out upload
--   p_rows: [{ line?, subjectCode, subjectName, program, yearLevel, section,
--              academicYear, semester, days?: [0-6], start?: 'HH:MM',
--              end?: 'HH:MM', mode?: room|online, location? }]
-- -> { applied, counts: { total, classesNew, classesRestored, schedulesNew, rejected },
--      rows: [{ line, subjectCode, subjectName, section, ..., classAction,
--               scheduleAction, scheduleText, status, problems }] }
--   classAction: create | restore | existing | added-earlier
--   scheduleAction: add | same | none
-- ---------------------------------------------------------------------
create or replace function public.teacher_import_load(
  p_rows jsonb, p_apply boolean default false, p_idempotency_key text default null, p_file_name text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_actor text;
  v_request jsonb;
  v_replay jsonb;
  v_item record;
  v_src jsonb;
  v_line integer;
  v_row jsonb;
  v_errs jsonb;
  v_has_sched boolean;
  v_sched jsonb;
  v_days smallint[];
  v_start time;
  v_end time;
  v_yl smallint;
  v_key text;
  v_a public.academic_assignments;
  v_found boolean;
  v_class_id uuid;
  v_class_status text;
  v_class_action text;
  v_sched_action text;
  v_planned jsonb := '[]'::jsonb;
  v_p jsonb;
  v_dup boolean;
  v_file_conf jsonb;
  v_conf jsonb;
  v_created_keys text[] := array[]::text[];
  v_restored_keys text[] := array[]::text[];
  v_new_ids uuid[] := array[]::uuid[];
  v_assignment_id uuid;
  v_sid uuid;
  v_out jsonb := '[]'::jsonb;
  v_n_created integer := 0;
  v_n_restored integer := 0;
  v_n_sched integer := 0;
  v_n_rejected integer := 0;
  v_result jsonb;
begin
  v_actor := 'teacher:' || v_teacher;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception '[VALIDATION] The load out has no rows.';
  end if;
  if jsonb_array_length(p_rows) > 500 then
    raise exception '[VALIDATION] Upload at most 500 rows at a time.';
  end if;
  v_request := jsonb_build_object('rows', p_rows, 'fileName', coalesce(p_file_name, ''));
  if p_apply then
    v_replay := public.academic_exam__idempotency_get('teacher', v_teacher, p_idempotency_key, 'importLoad', v_request);
    if v_replay is not null then return v_replay; end if;
  end if;
  -- Same lock as schedule saves: conflict checks see a stable picture.
  perform pg_advisory_xact_lock(hashtext('academic-schedules'), 0);

  for v_item in select value, ordinality from jsonb_array_elements(p_rows) with ordinality
  loop
    v_src := case when jsonb_typeof(v_item.value) = 'object' then v_item.value else '{}'::jsonb end;
    v_line := case when coalesce(v_src->>'line', '') ~ '^[0-9]{1,7}$' then (v_src->>'line')::integer
                   else v_item.ordinality::integer + 1 end;
    v_row := public.academic__validate_assignment(v_src || jsonb_build_object('teacherId', v_teacher), v_line);
    v_errs := v_row->'errors';
    v_has_sched := (jsonb_typeof(v_src->'days') = 'array' and jsonb_array_length(v_src->'days') > 0)
                   or btrim(coalesce(v_src->>'start', '')) <> '' or btrim(coalesce(v_src->>'end', '')) <> '';
    v_sched := null; v_days := null; v_start := null; v_end := null;
    v_class_id := null; v_class_status := null; v_class_action := null; v_key := null;
    v_sched_action := case when v_has_sched then null else 'none' end;

    if v_has_sched then
      v_sched := public.academic__check_schedule(v_src);
      select v_errs || coalesce(jsonb_agg(i->'message'), '[]'::jsonb) into v_errs
        from jsonb_array_elements(v_sched->'issues') as i;
      if jsonb_array_length(v_sched->'issues') = 0 then
        v_days := array(select x::smallint from jsonb_array_elements_text(v_sched->'days') as x);
        v_start := (v_sched->>'start')::time;
        v_end := (v_sched->>'end')::time;
      end if;
    end if;

    -- The class
    if jsonb_array_length(v_errs) = 0 then
      v_yl := (v_row->>'yearLevel')::smallint;
      v_key := concat_ws(chr(31), v_row->>'subjectCode', lower(v_row->>'program'), v_yl::text,
                         public.academic__section_key(v_row->>'section', v_yl), v_row->>'academicYear', v_row->>'semester');
      select a.* into v_a
        from public.academic_assignments a
       where a.teacher_id = v_teacher
         and upper(btrim(a.subject_code)) = v_row->>'subjectCode'
         and lower(btrim(a.program)) = lower(v_row->>'program')
         and a.year_level = v_yl
         and public.academic__section_key(a.section, a.year_level) = public.academic__section_key(v_row->>'section', v_yl)
         and a.academic_year = v_row->>'academicYear'
         and a.semester = v_row->>'semester';
      v_found := found;
      if v_found then
        select c.id, c.status into v_class_id, v_class_status from public.academic_classes c where c.assignment_id = v_a.id;
        if v_a.status = 'active' and v_class_status = 'active' then
          v_class_action := case when v_key = any(v_created_keys) or v_key = any(v_restored_keys) then 'added-earlier' else 'existing' end;
        elsif v_key = any(v_restored_keys) then
          v_class_action := 'added-earlier';
        elsif v_a.status = 'revoked' and v_a.source = 'teacher-load' and v_a.updated_by = v_actor and v_class_id is not null then
          v_class_action := 'restore';
        elsif v_a.status in ('pending', 'approved') then
          v_errs := v_errs || jsonb_build_array('The Super Admin already assigned you this class; it is waiting for activation.');
        else
          v_errs := v_errs || jsonb_build_array('This class was revoked by the Super Admin. Ask them to restore it.');
        end if;
      elsif v_key = any(v_created_keys) then
        v_class_action := 'added-earlier';
      else
        v_class_action := 'create';
      end if;
    end if;

    -- The meeting
    if v_has_sched and jsonb_array_length(v_errs) = 0 then
      if v_class_id is not null and exists (
        select 1 from public.academic_class_schedules s
         where s.class_id = v_class_id and s.status = 'active' and not (s.id = any(v_new_ids))
           and s.days = v_days and s.start_time = v_start and s.end_time = v_end) then
        v_sched_action := 'same';
      else
        v_dup := false;
        v_file_conf := '[]'::jsonb;
        for v_p in select value from jsonb_array_elements(v_planned)
        loop
          if (v_p->>'start')::time < v_end and v_start < (v_p->>'end')::time
             and array(select x::smallint from jsonb_array_elements_text(v_p->'days') as x) && v_days then
            if v_p->>'key' = v_key and (v_p->>'start')::time = v_start and (v_p->>'end')::time = v_end
               and v_p->'days' = to_jsonb(v_days) then
              v_dup := true;
            else
              v_file_conf := v_file_conf || jsonb_build_array('Overlaps the meeting on line ' || (v_p->>'line') || ' of this file.');
            end if;
          end if;
        end loop;
        if v_dup and jsonb_array_length(v_file_conf) = 0 then
          v_sched_action := 'same';
        else
          v_conf := public.academic__schedule_conflicts(v_teacher, v_class_id, v_days, v_start, v_end,
                                                        v_sched->>'mode', v_sched->>'location', v_new_ids);
          select v_errs || v_file_conf || coalesce(jsonb_agg(to_jsonb(
                   'Conflicts with ' || (c->>'classLabel') || ' · ' || (c->>'text')
                   || case when coalesce(c->>'location', '') <> '' then ' · ' || (c->>'location') else '' end
                   || ' (' || (c->>'reason') || ').')), '[]'::jsonb)
            into v_errs
            from jsonb_array_elements(v_conf) as c;
          if jsonb_array_length(v_errs) = 0 then
            v_sched_action := 'add';
            v_planned := v_planned || jsonb_build_array(jsonb_build_object(
              'line', v_line, 'key', v_key, 'days', to_jsonb(v_days), 'start', v_sched->>'start', 'end', v_sched->>'end'));
          end if;
        end if;
      end if;
    end if;

    if jsonb_array_length(v_errs) > 0 then
      v_n_rejected := v_n_rejected + 1;
    else
      if v_class_action = 'create' then
        v_created_keys := array_append(v_created_keys, v_key);
        v_n_created := v_n_created + 1;
      elsif v_class_action = 'restore' then
        v_restored_keys := array_append(v_restored_keys, v_key);
        v_n_restored := v_n_restored + 1;
      end if;
      if v_sched_action = 'add' then v_n_sched := v_n_sched + 1; end if;

      if p_apply then
        if v_class_action = 'create' then
          insert into public.academic_assignments(
            teacher_id, subject_code, subject_name, program, year_level, section, academic_year, semester,
            status, source, created_by, updated_by
          ) values (
            v_teacher, v_row->>'subjectCode', v_row->>'subjectName', v_row->>'program', v_yl, v_row->>'section',
            v_row->>'academicYear', v_row->>'semester', 'active', 'teacher-load', v_actor, v_actor
          ) returning id into v_assignment_id;
          insert into public.academic_classes(assignment_id, status) values (v_assignment_id, 'active')
          returning id into v_class_id;
          perform public.academic__issue_class_code(v_class_id, v_teacher);
          insert into public.class_provisioning_runs(assignment_id, class_id, status, actor)
          values (v_assignment_id, v_class_id, 'completed', v_actor);
          insert into public.academic_audit_events(actor_portal, actor_id, action, assignment_id, class_id)
          values ('teacher', v_teacher, 'class.created-from-load', v_assignment_id, v_class_id);
        elsif v_class_action = 'restore' then
          update public.academic_assignments set status = 'active', updated_at = clock_timestamp(), updated_by = v_actor where id = v_a.id;
          update public.academic_classes set status = 'active', updated_at = now() where id = v_class_id;
          if not exists (select 1 from public.academic_class_codes cc
                          where cc.class_id = v_class_id and cc.active and (cc.expires_at is null or cc.expires_at > clock_timestamp())) then
            perform public.academic__issue_class_code(v_class_id, v_teacher);
          end if;
          insert into public.academic_audit_events(actor_portal, actor_id, action, assignment_id, class_id)
          values ('teacher', v_teacher, 'class.restored-from-load', v_a.id, v_class_id);
        end if;
        if v_sched_action = 'add' then
          insert into public.academic_class_schedules(class_id, days, start_time, end_time, mode, location, created_by, updated_by)
          values (v_class_id, v_days, v_start, v_end, v_sched->>'mode', v_sched->>'location', v_actor, v_actor)
          returning id into v_sid;
          v_new_ids := array_append(v_new_ids, v_sid);
          insert into public.academic_audit_events(actor_portal, actor_id, action, class_id, details)
          values ('teacher', v_teacher, 'schedule.created-from-load', v_class_id, jsonb_build_object('scheduleId', v_sid));
        end if;
      end if;
    end if;

    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'line', v_line, 'subjectCode', v_row->>'subjectCode', 'subjectName', v_row->>'subjectName',
      'program', v_row->>'program', 'yearLevel', v_row->'yearLevel', 'section', v_row->>'section',
      'academicYear', v_row->>'academicYear', 'semester', v_row->>'semester',
      'classAction', case when jsonb_array_length(v_errs) > 0 then null else v_class_action end,
      'scheduleAction', case when jsonb_array_length(v_errs) > 0 then null else v_sched_action end,
      'scheduleText', case when v_days is null then null
                           else public.academic__schedule_text(v_days, v_start, v_end)
                                || case when coalesce(v_sched->>'location', '') <> '' then ' · ' || (v_sched->>'location') else '' end end,
      'status', case when jsonb_array_length(v_errs) > 0 then 'rejected' else 'ok' end,
      'problems', v_errs));
  end loop;

  if p_apply then
    if v_n_rejected = jsonb_array_length(p_rows) then
      raise exception '[NO_VALID_ROWS] No row in this load out can be used, so nothing was changed.';
    end if;
    insert into public.academic_load_uploads(teacher_id, file_name, row_count, classes_created, classes_restored, schedules_added, rejected)
    values (v_teacher, left(coalesce(p_file_name, ''), 200), jsonb_array_length(p_rows), v_n_created, v_n_restored, v_n_sched, v_n_rejected);
    perform public.admin__log(v_actor, 'teacher.load.upload',
      left(coalesce(nullif(p_file_name, ''), 'load out'), 120) || ' · ' || v_n_created || ' classes created, '
      || v_n_restored || ' restored, ' || v_n_sched || ' meetings, ' || v_n_rejected || ' rejected');
  end if;

  v_result := jsonb_build_object('applied', p_apply,
    'counts', jsonb_build_object('total', jsonb_array_length(p_rows), 'classesNew', v_n_created,
                                 'classesRestored', v_n_restored, 'schedulesNew', v_n_sched, 'rejected', v_n_rejected),
    'rows', v_out);
  if p_apply then
    perform public.academic_exam__idempotency_save('teacher', v_teacher, p_idempotency_key, 'importLoad', v_request, v_result);
  end if;
  return v_result;
end;
$$;

create or replace function public.teacher_list_load_uploads()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', u.id, 'fileName', u.file_name, 'rows', u.row_count, 'classesNew', u.classes_created,
      'classesRestored', u.classes_restored, 'schedulesNew', u.schedules_added, 'rejected', u.rejected,
      'uploadedAt', u.uploaded_at) order by u.uploaded_at desc)
      from (select * from public.academic_load_uploads x where x.teacher_id = v_teacher
             order by x.uploaded_at desc limit 50) u
  ), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------
revoke all on function public.academic__time12(time) from public, anon, authenticated;
revoke all on function public.academic__time24(time) from public, anon, authenticated;
revoke all on function public.academic__schedule_text(smallint[], time, time) from public, anon, authenticated;
revoke all on function public.academic__check_schedule(jsonb) from public, anon, authenticated;
revoke all on function public.academic__schedule_conflicts(text, uuid, smallint[], time, time, text, text, uuid[]) from public, anon, authenticated;
revoke all on function public.academic__schedule_json(uuid) from public, anon, authenticated;

revoke all on function public.teacher_list_class_schedules() from public, anon, authenticated;
revoke all on function public.teacher_save_class_schedule(jsonb) from public, anon, authenticated;
revoke all on function public.teacher_cancel_class_schedule(uuid, integer) from public, anon, authenticated;
revoke all on function public.teacher_get_academic_class(uuid) from public, anon, authenticated;
revoke all on function public.teacher_update_academic_class(jsonb) from public, anon, authenticated;
revoke all on function public.teacher_remove_academic_class(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.teacher_import_load(jsonb, boolean, text, text) from public, anon, authenticated;
revoke all on function public.teacher_list_load_uploads() from public, anon, authenticated;

grant execute on function public.teacher_list_class_schedules() to authenticated, service_role;
grant execute on function public.teacher_save_class_schedule(jsonb) to authenticated, service_role;
grant execute on function public.teacher_cancel_class_schedule(uuid, integer) to authenticated, service_role;
grant execute on function public.teacher_get_academic_class(uuid) to authenticated, service_role;
grant execute on function public.teacher_update_academic_class(jsonb) to authenticated, service_role;
grant execute on function public.teacher_remove_academic_class(uuid, timestamptz) to authenticated, service_role;
grant execute on function public.teacher_import_load(jsonb, boolean, text, text) to authenticated, service_role;
grant execute on function public.teacher_list_load_uploads() to authenticated, service_role;
