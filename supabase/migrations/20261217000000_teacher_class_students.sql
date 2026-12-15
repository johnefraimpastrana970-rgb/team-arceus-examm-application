-- Teacher access to the students of their OWN classes.
--
--   teacher_list_class_students(class)   list / export: every masterlist student
--                                        whose program, year, section and term
--                                        match the class, plus anyone enrolled.
--   teacher_import_class_students(...)   CSV import for one active class:
--                                        preview first (changes nothing), then
--                                        apply. New students are added to the
--                                        student masterlist with the class's
--                                        program / year / section / term and
--                                        enrolled in the class; students
--                                        already on the masterlist for this
--                                        class are enrolled. Existing masterlist
--                                        records are never changed by a teacher
--                                        (names, Gmail, status and section stay
--                                        with the Super Admin).
--
-- Additive only: two new functions, no table or column changes. Safe to re-run.

do $$
begin
  if to_regclass('public.academic_enrollments') is null
     or to_regclass('public.academic_exam_idempotency') is null
     or to_regprocedure('public.academic__teacher_id()') is null
     or to_regprocedure('public.academic__eligible_student(uuid,text)') is null
     or to_regprocedure('public.admin__check_student(jsonb)') is null
     or to_regprocedure('public.admin__upsert_student(jsonb,text)') is null
     or to_regprocedure('public.admin__email_owner(text,text)') is null
     or to_regprocedure('public.admin__identity_email_owner(text,text,text)') is null
     or to_regprocedure('public.academic_exam__idempotency_get(text,text,text,text,jsonb)') is null then
    raise exception 'Apply the academic provisioning, masterlist-import and examination lifecycle migrations first. Nothing was changed.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- List (and export) the students of one of the teacher's classes.
-- ---------------------------------------------------------------------
create or replace function public.teacher_list_class_students(p_class_id uuid)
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
  v_rows jsonb;
begin
  select a.* into v_a
    from public.academic_classes c
    join public.academic_assignments a on a.id = c.assignment_id
   where c.id = p_class_id and a.teacher_id = v_teacher;
  if not found then raise exception '[CLASS_NOT_FOUND] This class is not assigned to your account.'; end if;
  select c.status into v_class_status from public.academic_classes c where c.id = p_class_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'studentId', s.student_id, 'lastName', s.last_name, 'firstName', s.first_name, 'middleName', s.middle_name,
    'program', s.program, 'yearLevel', s.year_level, 'section', s.section,
    'academicYear', s.academic_year, 'semester', s.semester, 'status', s.status, 'email', s.email,
    'joined', e.id is not null, 'joinedAt', e.joined_at,
    'eligible', public.academic__eligible_student(p_class_id, s.student_id)
  ) order by s.last_name, s.first_name, s.student_id), '[]'::jsonb)
    into v_rows
    from public.student_masterlist s
    left join public.academic_enrollments e
      on e.class_id = p_class_id and e.student_id = s.student_id and e.status = 'active'
   where e.id is not null
      or (lower(btrim(s.program)) = lower(btrim(v_a.program))
          and s.year_level = v_a.year_level
          and public.academic__section_key(s.section, s.year_level) = public.academic__section_key(v_a.section, v_a.year_level)
          and s.academic_year = v_a.academic_year
          and s.semester = v_a.semester);

  return jsonb_build_object(
    'classId', p_class_id, 'classStatus', v_class_status, 'assignmentStatus', v_a.status,
    'subjectCode', v_a.subject_code, 'subjectName', v_a.subject_name, 'program', v_a.program,
    'yearLevel', v_a.year_level, 'section', v_a.section,
    'academicYear', v_a.academic_year, 'semester', v_a.semester,
    'students', v_rows);
end;
$$;

-- ---------------------------------------------------------------------
-- Import students into one of the teacher's active classes.
--   p_rows: [{ line?, studentId, lastName, firstName, middleName?, email,
--              program?, yearLevel?, section?, academicYear?, semester? }]
--   Program / year / section / term may be left out; when given they must
--   match the class.
--   p_apply = false -> preview only.  p_apply = true needs p_idempotency_key.
-- -> { applied, counts: { total, create, enroll, already, rejected,
--      created, enrolled }, rows: [{ line, studentId, fullName, action,
--      notes, problems }] }
--   action: create | enroll | already | rejected
-- ---------------------------------------------------------------------
create or replace function public.teacher_import_class_students(
  p_class_id uuid, p_rows jsonb, p_apply boolean default false, p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_actor text;
  v_a public.academic_assignments;
  v_class_status text;
  v_request jsonb;
  v_replay jsonb;
  v_item record;
  v_row jsonb;
  v_line integer;
  v_id text;
  v_email text;
  v_chk jsonb;
  v_rec jsonb;
  v_problems text[];
  v_notes text[];
  v_cur public.student_masterlist;
  v_exists boolean;
  v_enrolled boolean;
  v_action text;
  v_seen_ids text[] := array[]::text[];
  v_seen_emails text[] := array[]::text[];
  v_out jsonb := '[]'::jsonb;
  v_plan jsonb := '[]'::jsonb;
  v_n_create integer := 0;
  v_n_enroll integer := 0;
  v_n_already integer := 0;
  v_n_rejected integer := 0;
  v_created integer := 0;
  v_enrolled_count integer := 0;
  v_ins integer;
  v_sec_key text;
  v_yl_t text;
  v_val text;
  v_result jsonb;
begin
  v_actor := 'teacher:' || v_teacher;
  select a.* into v_a
    from public.academic_classes c
    join public.academic_assignments a on a.id = c.assignment_id
   where c.id = p_class_id and a.teacher_id = v_teacher;
  if not found then raise exception '[CLASS_NOT_FOUND] This class is not assigned to your account.'; end if;
  select c.status into v_class_status from public.academic_classes c where c.id = p_class_id;
  if v_class_status <> 'active' or v_a.status <> 'active' then
    raise exception '[CLASS_NOT_ACTIVE] Students can only be imported into an active class.';
  end if;
  if v_a.academic_year !~ '^[0-9]{4}-[0-9]{4}$' or v_a.semester not in ('first', 'second', 'summer') then
    raise exception '[CONFIGURATION] This class has no valid academic term.';
  end if;

  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception '[VALIDATION] The file has no student rows.';
  end if;
  if jsonb_array_length(p_rows) > 1000 then
    raise exception '[VALIDATION] Import at most 1,000 students at a time.';
  end if;

  v_request := jsonb_build_object('classId', p_class_id, 'rows', p_rows);
  if p_apply then
    v_replay := public.academic_exam__idempotency_get('teacher', v_teacher, p_idempotency_key, 'importClassStudents', v_request);
    if v_replay is not null then return v_replay; end if;
    -- One import per class at a time.
    perform pg_advisory_xact_lock(hashtext('teacher-class-import'), hashtext(p_class_id::text));
  end if;

  v_sec_key := public.academic__section_key(v_a.section, v_a.year_level);

  for v_item in select value, ordinality from jsonb_array_elements(p_rows) with ordinality
  loop
    v_row := case when jsonb_typeof(v_item.value) = 'object' then v_item.value else '{}'::jsonb end;
    v_line := case when coalesce(v_row->>'line', '') ~ '^[0-9]{1,7}$' then (v_row->>'line')::integer
                   else v_item.ordinality::integer + 1 end;
    v_problems := '{}';
    v_notes := '{}';
    v_id := upper(regexp_replace(coalesce(v_row->>'studentId', ''), '\s', '', 'g'));
    v_email := lower(btrim(coalesce(v_row->>'email', '')));

    -- Class fields: optional in the file, but must match the class when present.
    v_val := btrim(coalesce(v_row->>'program', ''));
    if v_val <> '' and lower(v_val) <> lower(btrim(v_a.program)) then
      v_problems := array_append(v_problems, 'Program "' || left(v_val, 80) || '" does not match this class (' || v_a.program || ').');
    end if;
    v_yl_t := btrim(coalesce(v_row->>'yearLevel', ''));
    if v_yl_t <> '' and not (length(v_yl_t) <= 12 and v_yl_t ~ '^[^0-9]*[1-6][^0-9]*$'
                            and substring(v_yl_t from '[1-6]')::integer = v_a.year_level) then
      v_problems := array_append(v_problems, 'Year level "' || left(v_yl_t, 12) || '" does not match this class (Year ' || v_a.year_level || ').');
    end if;
    v_val := btrim(coalesce(v_row->>'section', ''));
    if v_val <> '' and public.academic__section_key(v_val, v_a.year_level) <> v_sec_key then
      v_problems := array_append(v_problems, 'Section "' || left(v_val, 40) || '" does not match this class (' || v_a.section || ').');
    end if;
    v_val := btrim(coalesce(v_row->>'academicYear', ''));
    if v_val <> '' and public.admin__norm_ay(v_val) is distinct from v_a.academic_year then
      v_problems := array_append(v_problems, 'Academic year "' || left(v_val, 20) || '" does not match this class (' || v_a.academic_year || ').');
    end if;
    v_val := btrim(coalesce(v_row->>'semester', ''));
    if v_val <> '' and public.admin__norm_sem(v_val) is distinct from v_a.semester then
      v_problems := array_append(v_problems, 'Semester "' || left(v_val, 20) || '" does not match this class.');
    end if;

    if v_id <> '' and v_id = any(v_seen_ids) then
      v_problems := array_append(v_problems, 'Student ID ' || v_id || ' appears more than once in this file.');
    end if;

    select * into v_cur from public.student_masterlist s where s.student_id = v_id;
    v_exists := found;
    v_rec := null;

    if v_exists then
      -- Existing record: never changed here; it must already belong to this class.
      if lower(btrim(v_cur.program)) <> lower(btrim(v_a.program)) or v_cur.year_level <> v_a.year_level
         or public.academic__section_key(v_cur.section, v_cur.year_level) <> v_sec_key
         or v_cur.academic_year <> v_a.academic_year or v_cur.semester <> v_a.semester then
        v_problems := array_append(v_problems, 'Already on the masterlist for ' || v_cur.program || ' Year ' || v_cur.year_level || ' · '
          || v_cur.section || ' · ' || coalesce(nullif(v_cur.academic_year, ''), 'no academic year') || ' '
          || coalesce(nullif(public.admin__sem_label(v_cur.semester), ''), '')
          || '. Only the Super Admin can move this student to another section or term.');
      end if;
      if v_cur.status <> 'enrolled' then
        v_problems := array_append(v_problems, 'This student is "' || v_cur.status || '" on the masterlist. Only the Super Admin can change that.');
      end if;
      if v_email <> '' and v_email <> v_cur.email then
        v_problems := array_append(v_problems, 'The Gmail in the file differs from the masterlist. Only the Super Admin can change a student''s Gmail.');
      end if;
      if btrim(coalesce(v_row->>'lastName', '')) <> '' and lower(btrim(v_row->>'lastName')) <> lower(v_cur.last_name)
         or btrim(coalesce(v_row->>'firstName', '')) <> '' and lower(btrim(v_row->>'firstName')) <> lower(v_cur.first_name) then
        v_notes := array_append(v_notes, 'Name in the file differs from the masterlist (' || v_cur.last_name || ', ' || v_cur.first_name || '); the masterlist name is kept.');
      end if;
      v_email := v_cur.email;
    else
      v_chk := public.admin__check_student(jsonb_build_object(
        'studentId', v_id, 'lastName', v_row->>'lastName', 'firstName', v_row->>'firstName',
        'middleName', coalesce(v_row->>'middleName', ''),
        'program', v_a.program, 'yearLevel', v_a.year_level::text, 'section', v_a.section,
        'academicYear', v_a.academic_year, 'semester', v_a.semester,
        'status', 'enrolled', 'email', v_email));
      select v_problems || coalesce(array_agg(x), '{}') into v_problems
        from jsonb_array_elements_text(v_chk->'problems') as x;
      v_rec := v_chk->'rec';
      v_email := coalesce(v_rec->>'email', v_email);
      if public.admin__email_ok(v_email) then
        if public.admin__email_owner(v_email, v_id) is not null
           or public.admin__identity_email_owner('student', v_email, v_id) is not null then
          v_problems := array_append(v_problems, 'This Gmail already belongs to another masterlist record.');
        end if;
      end if;
    end if;

    if v_email <> '' and v_email = any(v_seen_emails) then
      v_problems := array_append(v_problems, 'This Gmail appears more than once in this file.');
    end if;
    if v_id <> '' then v_seen_ids := array_append(v_seen_ids, v_id); end if;
    if v_email <> '' then v_seen_emails := array_append(v_seen_emails, v_email); end if;

    v_enrolled := v_exists and exists (
      select 1 from public.academic_enrollments e
       where e.class_id = p_class_id and e.student_id = v_id and e.status = 'active');

    if cardinality(v_problems) > 0 then
      v_action := 'rejected'; v_n_rejected := v_n_rejected + 1;
    elsif not v_exists then
      v_action := 'create'; v_n_create := v_n_create + 1;
    elsif v_enrolled then
      v_action := 'already'; v_n_already := v_n_already + 1;
    else
      v_action := 'enroll'; v_n_enroll := v_n_enroll + 1;
    end if;

    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'line', v_line, 'studentId', v_id,
      'fullName', case when v_exists then v_cur.last_name || ', ' || v_cur.first_name
                       else btrim(coalesce(v_row->>'lastName', '')) || ', ' || btrim(coalesce(v_row->>'firstName', '')) end,
      'action', v_action, 'notes', to_jsonb(v_notes), 'problems', to_jsonb(v_problems)));
    if v_action in ('create', 'enroll') then
      v_plan := v_plan || jsonb_build_array(jsonb_build_object('id', v_id, 'action', v_action, 'rec', v_rec));
    end if;
  end loop;

  if p_apply then
    if jsonb_array_length(v_plan) = 0 then
      raise exception '[NO_VALID_ROWS] No row in this file can be imported, so nothing was changed.';
    end if;
    for v_item in select value, ordinality from jsonb_array_elements(v_plan) with ordinality
    loop
      v_id := v_item.value->>'id';
      if v_item.value->>'action' = 'create' then
        perform public.admin__upsert_student(v_item.value->'rec', v_actor);
        v_created := v_created + 1;
        insert into public.academic_audit_events(actor_portal, actor_id, action, class_id, student_id)
        values ('teacher', v_teacher, 'student.added-to-masterlist', p_class_id, v_id);
      end if;
      if not public.academic__eligible_student(p_class_id, v_id) then
        raise exception '[NOT_ELIGIBLE] Student % no longer matches this class. Nothing was changed.', v_id;
      end if;
      insert into public.academic_enrollments(class_id, student_id)
      values (p_class_id, v_id)
      on conflict (class_id, student_id) where status = 'active' do nothing;
      get diagnostics v_ins = row_count;
      if v_ins = 1 then
        v_enrolled_count := v_enrolled_count + 1;
        insert into public.academic_audit_events(actor_portal, actor_id, action, class_id, student_id)
        values ('teacher', v_teacher, 'student.enrolled-by-teacher', p_class_id, v_id);
      end if;
    end loop;
    insert into public.academic_audit_events(actor_portal, actor_id, action, assignment_id, class_id, details)
    values ('teacher', v_teacher, 'class.students.imported', v_a.id, p_class_id,
            jsonb_build_object('created', v_created, 'enrolled', v_enrolled_count, 'rejected', v_n_rejected,
                               'rows', jsonb_array_length(p_rows)));
    perform public.admin__log(v_actor, 'student.import.teacher',
      v_a.subject_code || ' · ' || v_a.section || ' · ' || v_created || ' added to masterlist, '
      || v_enrolled_count || ' enrolled, ' || v_n_rejected || ' rejected');
  end if;

  v_result := jsonb_build_object(
    'applied', p_apply,
    'counts', jsonb_build_object('total', jsonb_array_length(p_rows), 'create', v_n_create, 'enroll', v_n_enroll,
                                 'already', v_n_already, 'rejected', v_n_rejected,
                                 'created', v_created, 'enrolled', v_enrolled_count),
    'rows', v_out);
  if p_apply then
    perform public.academic_exam__idempotency_save('teacher', v_teacher, p_idempotency_key, 'importClassStudents', v_request, v_result);
  end if;
  return v_result;
end;
$$;

revoke all on function public.teacher_list_class_students(uuid) from public, anon, authenticated;
revoke all on function public.teacher_import_class_students(uuid, jsonb, boolean, text) from public, anon, authenticated;
grant execute on function public.teacher_list_class_students(uuid) to authenticated, service_role;
grant execute on function public.teacher_import_class_students(uuid, jsonb, boolean, text) to authenticated, service_role;
