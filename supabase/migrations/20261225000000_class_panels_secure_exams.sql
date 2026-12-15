-- Class panels + secure examinations.
--
-- 1. Class design: a teacher edits how each of their classes looks
--    (banner colour, banner symbol, short tagline, description). Students of
--    the class see it on their class page and class cards.
-- 2. Class people: an enrolled student sees the instructor and classmates
--    (names only; their own student ID only).
-- 3. Teacher class panel: one call with the class, its design and counts.
-- 4. Secure-mode warnings from the examination page (leaving full screen,
--    switching windows, screenshot keys...). The student's page reports
--    them; the class's teacher reads them per examination.
--
-- Same conventions as the other academic migrations: security definer,
-- search_path '', callers resolved by academic__teacher_id() /
-- academic__student_id(), errors "[CODE] message", tables with RLS on and no
-- direct grants, helpers not callable from the browser. Safe to re-run.

-- ---- tables ------------------------------------------------------------------

create table if not exists public.academic_class_profiles (
  class_id uuid primary key references public.academic_classes(id) on update cascade on delete restrict,
  theme text not null default 'orange'
    check (theme in ('orange', 'gold', 'blue', 'green', 'teal', 'purple', 'red', 'slate')),
  glyph text not null default 'Σ'
    check (glyph in ('Σ', 'π', '∫', 'Δ', 'Ω', 'λ', 'θ', '∞', '√', 'μ', 'φ', '∂', '∇', 'α', 'β')),
  tagline text not null default ''
    check (length(tagline) <= 120 and tagline !~ '[\r\n]'),
  description text not null default ''
    check (length(description) <= 2000),
  version integer not null default 1 check (version > 0),
  updated_at timestamptz not null default now(),
  updated_by text not null default ''
);

create table if not exists public.academic_exam_integrity_events (
  id bigint generated always as identity primary key,
  attempt_id uuid not null references public.academic_exam_attempts(id) on update cascade on delete restrict,
  exam_id uuid not null references public.academic_exams(id) on update cascade on delete restrict,
  student_id text not null references public.student_masterlist(student_id) on update cascade on delete restrict,
  kind text not null check (kind in ('fullscreen-exit', 'tab-hidden', 'window-blur', 'pointer-left', 'split-screen',
                                     'second-display', 'screenshot', 'print', 'page-left')),
  client_count integer not null default 0 check (client_count between 0 and 100000),
  idempotency_key text not null check (length(idempotency_key) between 8 and 100),
  at timestamptz not null default clock_timestamp(),
  unique (attempt_id, idempotency_key)
);
create index if not exists academic_exam_integrity_exam_idx
  on public.academic_exam_integrity_events(exam_id, student_id, at);

alter table public.academic_class_profiles enable row level security;
alter table public.academic_exam_integrity_events enable row level security;
revoke all on table public.academic_class_profiles from public, anon, authenticated;
revoke all on table public.academic_exam_integrity_events from public, anon, authenticated;

-- ---- helpers -----------------------------------------------------------------

create or replace function public.academic__class_profile_json(p_class_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'theme', coalesce(p.theme, 'orange'),
    'glyph', coalesce(p.glyph, 'Σ'),
    'tagline', coalesce(p.tagline, ''),
    'description', coalesce(p.description, ''),
    'version', coalesce(p.version, 0),
    'updatedAt', p.updated_at
  )
  from (select 1) as one
  left join public.academic_class_profiles p on p.class_id = p_class_id;
$$;

-- The calling teacher's own class (active or closed), or nothing.
create or replace function public.academic__teacher_class(p_class_id uuid, p_teacher text)
returns table (class_id uuid, class_status text, assignment_status text, subject_code text, subject_name text,
               program text, year_level smallint, section text, academic_year text, semester text)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.status, a.status, a.subject_code, a.subject_name, a.program, a.year_level, a.section,
         a.academic_year, a.semester
    from public.academic_classes c
    join public.academic_assignments a on a.id = c.assignment_id
   where c.id = p_class_id and a.teacher_id = p_teacher;
$$;

-- ---- teacher: class panel ----------------------------------------------------

create or replace function public.teacher_get_class_panel(p_class_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_class record;
begin
  select * into v_class from public.academic__teacher_class(p_class_id, v_teacher);
  if not found then raise exception '[NOT_FOUND] This class is not assigned to your account.'; end if;
  return jsonb_build_object(
    'classId', v_class.class_id,
    'classStatus', v_class.class_status,
    'assignmentStatus', v_class.assignment_status,
    'subjectCode', v_class.subject_code,
    'subjectName', v_class.subject_name,
    'program', v_class.program,
    'yearLevel', v_class.year_level,
    'section', v_class.section,
    'academicYear', v_class.academic_year,
    'semester', v_class.semester,
    'editable', v_class.class_status = 'active' and v_class.assignment_status = 'active',
    'profile', public.academic__class_profile_json(v_class.class_id),
    'counts', jsonb_build_object(
      'students', (select count(*) from public.academic_enrollments e
                    where e.class_id = v_class.class_id and e.status = 'active'),
      'exams', (select count(*) from public.academic_exams x
                 where x.class_id = v_class.class_id and x.status <> 'archived'),
      'published', (select count(*) from public.academic_exams x
                     where x.class_id = v_class.class_id and x.status = 'published')
    )
  );
end;
$$;

-- p: { theme, glyph, tagline, description, baseVersion }
create or replace function public.teacher_save_class_profile(p_class_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_class record;
  v_row public.academic_class_profiles;
  v_theme text := coalesce(nullif(btrim(p->>'theme'), ''), 'orange');
  v_glyph text := coalesce(nullif(btrim(p->>'glyph'), ''), 'Σ');
  v_tagline text := btrim(coalesce(p->>'tagline', ''));
  v_desc text := btrim(coalesce(p->>'description', ''));
  v_base integer;
begin
  if jsonb_typeof(p) is distinct from 'object' then raise exception '[VALIDATION] Class design data is required.'; end if;
  select * into v_class from public.academic__teacher_class(p_class_id, v_teacher);
  if not found then raise exception '[NOT_FOUND] This class is not assigned to your account.'; end if;
  if v_class.class_status <> 'active' or v_class.assignment_status <> 'active' then
    raise exception '[CLASS_CLOSED] This class is closed, so it cannot be edited.';
  end if;
  if v_theme not in ('orange', 'gold', 'blue', 'green', 'teal', 'purple', 'red', 'slate') then
    raise exception '[VALIDATION] Choose one of the banner colours.';
  end if;
  if v_glyph not in ('Σ', 'π', '∫', 'Δ', 'Ω', 'λ', 'θ', '∞', '√', 'μ', 'φ', '∂', '∇', 'α', 'β') then
    raise exception '[VALIDATION] Choose one of the banner symbols.';
  end if;
  if length(v_tagline) > 120 or v_tagline ~ '[\r\n]' then
    raise exception '[VALIDATION] The tagline is one line of at most 120 characters.';
  end if;
  if length(v_desc) > 2000 then
    raise exception '[VALIDATION] The description can be at most 2,000 characters.';
  end if;
  -- No control characters other than line breaks / tabs in the description.
  if v_desc ~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]' or v_tagline ~ '[\x01-\x1F\x7F]' then
    raise exception '[VALIDATION] Remove the hidden control characters from the text.';
  end if;
  begin v_base := nullif(p->>'baseVersion', '')::integer;
  exception when others then raise exception '[VALIDATION] Invalid version.'; end;

  select * into v_row from public.academic_class_profiles where class_id = v_class.class_id for update;
  if found then
    if v_base is not null and v_base <> v_row.version then
      raise exception '[VERSION_CONFLICT] This class design changed somewhere else. Reload it before saving.';
    end if;
    update public.academic_class_profiles
       set theme = v_theme, glyph = v_glyph, tagline = v_tagline, description = v_desc,
           version = version + 1, updated_at = clock_timestamp(), updated_by = v_teacher
     where class_id = v_class.class_id;
  else
    if v_base is not null and v_base <> 0 then
      raise exception '[VERSION_CONFLICT] This class design changed somewhere else. Reload it before saving.';
    end if;
    insert into public.academic_class_profiles(class_id, theme, glyph, tagline, description, updated_at, updated_by)
    values (v_class.class_id, v_theme, v_glyph, v_tagline, v_desc, clock_timestamp(), v_teacher);
  end if;
  insert into public.academic_audit_events(actor_portal, actor_id, action, class_id, details)
  values ('teacher', v_teacher, 'class.design-updated', v_class.class_id,
          jsonb_build_object('theme', v_theme, 'glyph', v_glyph));
  return public.academic__class_profile_json(v_class.class_id);
end;
$$;

-- ---- student: class list with the design, class people -----------------------

-- Same as 20261213000000 plus the class design.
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
    'joinedAt', e.joined_at,
    'theme', coalesce(pr.theme, 'orange'), 'glyph', coalesce(pr.glyph, 'Σ'),
    'tagline', coalesce(pr.tagline, ''), 'about', coalesce(pr.description, '')
  ) order by a.subject_code, a.section), '[]'::jsonb)
    into v_rows
    from public.academic_enrollments e
    join public.academic_classes c on c.id = e.class_id and c.status = 'active'
    join public.academic_assignments a on a.id = c.assignment_id and a.status = 'active'
    join public.teacher_masterlist t on t.employee_id = a.teacher_id and t.status = 'active'
    left join public.academic_class_profiles pr on pr.class_id = c.id
   where e.student_id = v_student and e.status = 'active'
     and public.academic__eligible_student(c.id, v_student);
  return v_rows;
end;
$$;

-- Instructor and classmates of a class the student is actively in.
-- Names only; a student ID is returned for the caller alone.
create or replace function public.student_get_class_people(p_class_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
  v_teacher record;
  v_students jsonb;
  v_total integer;
begin
  if not exists (
    select 1 from public.academic_enrollments e
      join public.academic_classes c on c.id = e.class_id and c.status = 'active'
      join public.academic_assignments a on a.id = c.assignment_id and a.status = 'active'
     where e.class_id = p_class_id and e.student_id = v_student and e.status = 'active'
       and public.academic__eligible_student(c.id, v_student)
  ) then
    raise exception '[NOT_ENROLLED] This class is not on your account. Join it with the class code from your instructor.';
  end if;
  select concat_ws(' ', nullif(t.honorific, ''), t.first_name, t.last_name) as name, t.title, t.department
    into v_teacher
    from public.academic_classes c
    join public.academic_assignments a on a.id = c.assignment_id
    join public.teacher_masterlist t on t.employee_id = a.teacher_id
   where c.id = p_class_id;
  select count(*) into v_total
    from public.academic_enrollments e
   where e.class_id = p_class_id and e.status = 'active';
  select coalesce(jsonb_agg(jsonb_build_object(
           'name', s.last_name || ', ' || s.first_name,
           'isYou', s.student_id = v_student,
           'studentId', case when s.student_id = v_student then s.student_id else null end
         ) order by lower(s.last_name), lower(s.first_name)), '[]'::jsonb)
    into v_students
    from (select sm.student_id, sm.last_name, sm.first_name
            from public.academic_enrollments e
            join public.student_masterlist sm on sm.student_id = e.student_id
           where e.class_id = p_class_id and e.status = 'active'
           order by lower(sm.last_name), lower(sm.first_name)
           limit 500) s;
  return jsonb_build_object(
    'instructors', jsonb_build_array(jsonb_build_object(
      'name', coalesce(v_teacher.name, 'Instructor'), 'role', coalesce(v_teacher.title, 'Instructor'),
      'department', coalesce(v_teacher.department, ''))),
    'students', v_students,
    'total', v_total
  );
end;
$$;

-- ---- secure examination warnings -------------------------------------------------

-- p: { kind, count, idempotencyKey }. Only the attempt's own student, only
-- while the attempt is in progress; at most 300 warnings are kept per attempt.
create or replace function public.student_report_exam_integrity(p_attempt_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
  v_attempt public.academic_exam_attempts;
  v_kind text := coalesce(p->>'kind', '');
  v_key text := coalesce(p->>'idempotencyKey', '');
  v_count integer;
  v_total integer;
begin
  if jsonb_typeof(p) is distinct from 'object' then raise exception '[VALIDATION] Warning data is required.'; end if;
  if v_kind not in ('fullscreen-exit', 'tab-hidden', 'window-blur', 'pointer-left', 'split-screen',
                    'second-display', 'screenshot', 'print', 'page-left') then
    raise exception '[VALIDATION] Unknown warning type.';
  end if;
  if length(v_key) < 8 or length(v_key) > 100 then
    raise exception '[VALIDATION] A valid idempotency key is required.';
  end if;
  v_count := case when coalesce(p->>'count', '') ~ '^[0-9]{1,5}$' then (p->>'count')::integer else 0 end;
  select * into v_attempt from public.academic_exam_attempts a
   where a.id = p_attempt_id and a.student_id = v_student;
  if not found then raise exception '[NOT_FOUND] This examination attempt was not found.'; end if;
  if v_attempt.status <> 'in-progress' then
    return jsonb_build_object('recorded', false, 'reason', 'closed');
  end if;
  perform pg_advisory_xact_lock(hashtext('integrity:' || p_attempt_id::text));
  select count(*) into v_total from public.academic_exam_integrity_events where attempt_id = p_attempt_id;
  if v_total >= 300 then
    return jsonb_build_object('recorded', false, 'reason', 'limit', 'total', v_total);
  end if;
  insert into public.academic_exam_integrity_events(attempt_id, exam_id, student_id, kind, client_count, idempotency_key)
  values (p_attempt_id, v_attempt.exam_id, v_student, v_kind, v_count, v_key)
  on conflict (attempt_id, idempotency_key) do nothing;
  select count(*) into v_total from public.academic_exam_integrity_events where attempt_id = p_attempt_id;
  return jsonb_build_object('recorded', true, 'total', v_total);
end;
$$;

-- Warnings per student for one of the teacher's examinations.
create or replace function public.teacher_list_exam_integrity(p_exam_id uuid)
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
  if not exists (select 1 from public.academic_exams x where x.id = p_exam_id and x.teacher_id = v_teacher) then
    raise exception '[NOT_FOUND] This examination is not assigned to your account.';
  end if;
  select coalesce(jsonb_agg(r order by (r->>'warnings')::integer desc, r->>'name'), '[]'::jsonb)
    into v_rows
    from (
      select jsonb_build_object(
               'studentId', g.student_id,
               'name', sm.last_name || ', ' || sm.first_name,
               'attempts', g.attempts,
               'warnings', g.warnings,
               'kinds', g.kinds,
               'firstAt', g.first_at,
               'lastAt', g.last_at) as r
        from (
          select ev.student_id, count(*)::integer as warnings, count(distinct ev.attempt_id)::integer as attempts,
                 min(ev.at) as first_at, max(ev.at) as last_at,
                 (select jsonb_object_agg(k.kind, k.n) from (
                    select e2.kind, count(*)::integer as n from public.academic_exam_integrity_events e2
                     where e2.exam_id = p_exam_id and e2.student_id = ev.student_id group by e2.kind) k) as kinds
            from public.academic_exam_integrity_events ev
           where ev.exam_id = p_exam_id
           group by ev.student_id
        ) g
        join public.student_masterlist sm on sm.student_id = g.student_id
    ) x;
  return v_rows;
end;
$$;

-- ---- grants --------------------------------------------------------------------

revoke all on function public.academic__class_profile_json(uuid) from public, anon, authenticated;
revoke all on function public.academic__teacher_class(uuid, text) from public, anon, authenticated;
revoke all on function public.teacher_get_class_panel(uuid) from public, anon, authenticated;
revoke all on function public.teacher_save_class_profile(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.student_list_academic_classes() from public, anon, authenticated;
revoke all on function public.student_get_class_people(uuid) from public, anon, authenticated;
revoke all on function public.student_report_exam_integrity(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.teacher_list_exam_integrity(uuid) from public, anon, authenticated;

grant execute on function public.teacher_get_class_panel(uuid) to authenticated, service_role;
grant execute on function public.teacher_save_class_profile(uuid, jsonb) to authenticated, service_role;
grant execute on function public.student_list_academic_classes() to authenticated, service_role;
grant execute on function public.student_get_class_people(uuid) to authenticated, service_role;
grant execute on function public.student_report_exam_integrity(uuid, jsonb) to authenticated, service_role;
grant execute on function public.teacher_list_exam_integrity(uuid) to authenticated, service_role;
