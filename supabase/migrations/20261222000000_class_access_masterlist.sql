-- Student masterlist upload (Teacher Upload Center) -> class access.
--
-- A teacher uploads a student masterlist. Each row is matched to one of the
-- teacher's ACTIVE classes (by Subject Code + Section, or one class chosen
-- for the whole file) and the student is given ACCESS to that class: they
-- may then join it with the class code. Access does not enroll anyone.
--
-- * Students not yet on the student masterlist are added (with the class's
--   program / year / section / term) so they can sign in. Existing
--   masterlist records are never changed by a teacher.
-- * academic__eligible_student now also accepts a student the teacher gave
--   access, besides the official masterlist match (program, year, section,
--   term) that already existed.
-- * A student without access who enters the class code gets
--   [NO_CLASS_ACCESS] "Sorry, you don't have access to this class." with the
--   instructor's name and email so they can appeal.
-- * Additive: a new table and redefined functions; no data is changed.

create table if not exists public.academic_class_access (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.academic_classes(id) on update cascade on delete restrict,
  student_id text not null references public.student_masterlist(student_id) on update cascade on delete restrict,
  status text not null default 'active' check (status in ('active', 'revoked')),
  source text not null default 'teacher-masterlist' check (source in ('teacher-masterlist')),
  granted_by text not null,
  granted_at timestamptz not null default now(),
  revoked_by text,
  revoked_at timestamptz,
  check ((status = 'active' and revoked_at is null) or (status = 'revoked' and revoked_at is not null))
);
create unique index if not exists academic_class_access_one_active_uidx
  on public.academic_class_access(class_id, student_id) where status = 'active';
create index if not exists academic_class_access_student_idx
  on public.academic_class_access(student_id, status);
alter table public.academic_class_access enable row level security;
revoke all on public.academic_class_access from public, anon, authenticated;

create table if not exists public.academic_access_uploads (
  id uuid primary key default gen_random_uuid(),
  teacher_id text not null references public.teacher_masterlist(employee_id) on update cascade on delete restrict,
  file_name text not null default '',
  row_count integer not null,
  students_added integer not null,
  access_given integer not null,
  rejected integer not null,
  uploaded_at timestamptz not null default now()
);
create index if not exists academic_access_uploads_teacher_idx on public.academic_access_uploads(teacher_id, uploaded_at desc);
alter table public.academic_access_uploads enable row level security;
revoke all on public.academic_access_uploads from public, anon, authenticated;

-- Official match OR access given by the class's teacher.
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
       and ((lower(btrim(s.program)) = lower(btrim(a.program))
             and s.year_level = a.year_level
             and public.academic__section_key(s.section, s.year_level) = public.academic__section_key(a.section, a.year_level)
             and s.academic_year = a.academic_year
             and s.semester = a.semester)
            or exists (select 1 from public.academic_class_access x
                        where x.class_id = c.id and x.student_id = s.student_id and x.status = 'active'))
  );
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
  v_me record;
begin
  if v_code !~ '^[A-HJ-NP-Z2-9]{12}$' then raise exception '[INVALID_CLASS_CODE] Enter a valid 12-character class code.'; end if;
  select c.id, a.subject_code, a.subject_name, a.program, a.year_level, a.section,
         a.academic_year, a.semester, a.teacher_id, t.first_name, t.last_name, t.honorific, t.email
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
    select s.student_id, s.last_name, s.first_name into v_me from public.student_masterlist s where s.student_id = v_student;
    raise exception '[NO_CLASS_ACCESS] Sorry, you don''t have access to this class.'
      using detail = jsonb_build_object(
        'subjectCode', v_row.subject_code, 'subjectName', v_row.subject_name, 'section', v_row.section,
        'teacherName', concat_ws(' ', nullif(v_row.honorific, ''), v_row.first_name, v_row.last_name),
        'teacherEmail', v_row.email,
        'studentId', v_me.student_id, 'studentName', concat_ws(' ', v_me.first_name, v_me.last_name))::text;
  end if;
  return jsonb_build_object('classId', v_row.id, 'subjectCode', v_row.subject_code, 'subjectName', v_row.subject_name,
    'program', v_row.program, 'yearLevel', v_row.year_level, 'section', v_row.section,
    'academicYear', v_row.academic_year, 'semester', v_row.semester,
    'teacherName', concat_ws(' ', v_row.first_name, v_row.last_name));
end;
$$;

-- Students of a class: official match, enrolled, or given access.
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
    'access', x.id is not null, 'accessGivenAt', x.granted_at,
    'eligible', public.academic__eligible_student(p_class_id, s.student_id)
  ) order by s.last_name, s.first_name, s.student_id), '[]'::jsonb)
    into v_rows
    from public.student_masterlist s
    left join public.academic_enrollments e
      on e.class_id = p_class_id and e.student_id = s.student_id and e.status = 'active'
    left join public.academic_class_access x
      on x.class_id = p_class_id and x.student_id = s.student_id and x.status = 'active'
   where e.id is not null
      or x.id is not null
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
-- Student masterlist upload.
--   p_rows: [{ line?, studentId, lastName?, firstName?, middleName?, email?,
--              subjectCode?, section? }]
--   p_class_id: one class for every row; null = match each row by its
--               subjectCode + section among the teacher's active classes.
--   p_apply = false -> preview only; true needs p_idempotency_key.
-- -> { applied, counts: { total, add, grant, already, rejected, added, granted },
--      rows: [{ line, studentId, fullName, classId, classLabel, action, notes, problems }] }
--   action: add (new on the masterlist + access) | grant | already | rejected
-- ---------------------------------------------------------------------
create or replace function public.teacher_import_class_access(
  p_rows jsonb, p_class_id uuid default null, p_apply boolean default false,
  p_idempotency_key text default null, p_file_name text default ''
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
  v_row jsonb;
  v_line integer;
  v_id text;
  v_email text;
  v_code text;
  v_sec text;
  v_problems text[];
  v_notes text[];
  v_cid uuid;
  v_ccode text;
  v_cprog text;
  v_cyl smallint;
  v_csec text;
  v_cay text;
  v_csem text;
  v_n integer;
  v_cur public.student_masterlist;
  v_exists boolean;
  v_chk jsonb;
  v_rec jsonb;
  v_action text;
  v_pair text;
  v_seen_pairs text[] := array[]::text[];
  v_id_email jsonb := '{}'::jsonb;
  v_new_recs jsonb := '{}'::jsonb;
  v_plan jsonb := '[]'::jsonb;
  v_out jsonb := '[]'::jsonb;
  v_n_add integer := 0;
  v_n_grant integer := 0;
  v_n_already integer := 0;
  v_n_rejected integer := 0;
  v_added integer := 0;
  v_granted integer := 0;
  v_ins integer;
  v_p jsonb;
  v_result jsonb;
begin
  v_actor := 'teacher:' || v_teacher;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception '[VALIDATION] The file has no student rows.';
  end if;
  if jsonb_array_length(p_rows) > 2000 then
    raise exception '[VALIDATION] Upload at most 2,000 students at a time.';
  end if;
  if p_class_id is not null and not exists (
      select 1 from public.academic_classes c join public.academic_assignments a on a.id = c.assignment_id
       where c.id = p_class_id and a.teacher_id = v_teacher and c.status = 'active' and a.status = 'active') then
    raise exception '[CLASS_NOT_FOUND] Choose one of your active classes.';
  end if;
  v_request := jsonb_build_object('rows', p_rows, 'classId', p_class_id, 'fileName', coalesce(p_file_name, ''));
  if p_apply then
    v_replay := public.academic_exam__idempotency_get('teacher', v_teacher, p_idempotency_key, 'importClassAccess', v_request);
    if v_replay is not null then return v_replay; end if;
    perform pg_advisory_xact_lock(hashtext('teacher-class-access'), hashtext(v_teacher));
  end if;

  for v_item in select value, ordinality from jsonb_array_elements(p_rows) with ordinality
  loop
    v_row := case when jsonb_typeof(v_item.value) = 'object' then v_item.value else '{}'::jsonb end;
    v_line := case when coalesce(v_row->>'line', '') ~ '^[0-9]{1,7}$' then (v_row->>'line')::integer
                   else v_item.ordinality::integer + 1 end;
    v_problems := '{}';
    v_notes := '{}';
    v_cid := null; v_ccode := null; v_cprog := null; v_cyl := null; v_csec := null; v_cay := null; v_csem := null;
    v_id := upper(regexp_replace(coalesce(v_row->>'studentId', ''), '\s', '', 'g'));
    v_email := lower(btrim(coalesce(v_row->>'email', '')));

    -- Which class?
    if p_class_id is not null then
      select c.id, a.subject_code, a.program, a.year_level, a.section, a.academic_year, a.semester
        into v_cid, v_ccode, v_cprog, v_cyl, v_csec, v_cay, v_csem
        from public.academic_classes c join public.academic_assignments a on a.id = c.assignment_id
       where c.id = p_class_id;
    else
      v_code := upper(btrim(coalesce(v_row->>'subjectCode', '')));
      v_sec := btrim(coalesce(v_row->>'section', ''));
      if v_code = '' or v_sec = '' then
        v_problems := array_append(v_problems, 'Subject code and section are needed to find the class (or choose one class for the whole file).');
      else
        select count(*) into v_n
          from public.academic_classes c join public.academic_assignments a on a.id = c.assignment_id
         where a.teacher_id = v_teacher and c.status = 'active' and a.status = 'active'
           and upper(btrim(a.subject_code)) = v_code
           and public.academic__section_key(a.section, a.year_level) = public.academic__section_key(v_sec, a.year_level);
        if v_n = 0 then
          v_problems := array_append(v_problems, 'You have no active class ' || left(v_code, 20) || ' · ' || left(v_sec, 40)
            || '. Upload your load out first, or check the subject code and section.');
        elsif v_n > 1 then
          v_problems := array_append(v_problems, left(v_code, 20) || ' · ' || left(v_sec, 40)
            || ' matches more than one of your classes (different terms). Choose the class for this file.');
        else
          select c.id, a.subject_code, a.program, a.year_level, a.section, a.academic_year, a.semester
            into v_cid, v_ccode, v_cprog, v_cyl, v_csec, v_cay, v_csem
            from public.academic_classes c join public.academic_assignments a on a.id = c.assignment_id
           where a.teacher_id = v_teacher and c.status = 'active' and a.status = 'active'
             and upper(btrim(a.subject_code)) = v_code
             and public.academic__section_key(a.section, a.year_level) = public.academic__section_key(v_sec, a.year_level);
        end if;
      end if;
    end if;

    -- Which student?
    select * into v_cur from public.student_masterlist s where s.student_id = v_id;
    v_exists := found;
    v_rec := null;
    if v_exists then
      if v_cur.status <> 'enrolled' then
        v_problems := array_append(v_problems, 'This student is "' || v_cur.status || '" on the masterlist. Only the Super Admin can change that.');
      end if;
      if v_email <> '' and v_email <> v_cur.email then
        v_problems := array_append(v_problems, 'The Gmail in the file differs from the masterlist (Student ID ' || v_id || '). Check the ID; only the Super Admin can change a student''s Gmail.');
      end if;
      if btrim(coalesce(v_row->>'lastName', '')) <> '' and lower(btrim(v_row->>'lastName')) <> lower(v_cur.last_name) then
        v_notes := array_append(v_notes, 'Name in the file differs from the masterlist (' || v_cur.last_name || ', ' || v_cur.first_name || '); the masterlist name is kept.');
      end if;
      v_email := v_cur.email;
    elsif v_id_email ? v_id then
      -- Same new student on an earlier row (another class): reuse that record.
      v_rec := v_new_recs->v_id;
      if v_email <> '' and v_email <> (v_id_email->>v_id) then
        v_problems := array_append(v_problems, 'Student ID ' || v_id || ' has a different Gmail on another row of this file.');
      end if;
      v_email := v_id_email->>v_id;
    elsif v_cid is not null then
      v_chk := public.admin__check_student(jsonb_build_object(
        'studentId', v_id, 'lastName', v_row->>'lastName', 'firstName', v_row->>'firstName',
        'middleName', coalesce(v_row->>'middleName', ''),
        'program', v_cprog, 'yearLevel', v_cyl::text, 'section', v_csec,
        'academicYear', v_cay, 'semester', v_csem,
        'status', 'enrolled', 'email', v_email));
      select v_problems || coalesce(array_agg('Not on the masterlist yet — to add this student: ' || x), '{}') into v_problems
        from jsonb_array_elements_text(v_chk->'problems') as x;
      v_rec := v_chk->'rec';
      v_email := coalesce(v_rec->>'email', v_email);
      if public.admin__email_ok(v_email) and (public.admin__email_owner(v_email, v_id) is not null
           or public.admin__identity_email_owner('student', v_email, v_id) is not null) then
        v_problems := array_append(v_problems, 'This Gmail already belongs to another masterlist record.');
      end if;
      if exists (select 1 from jsonb_each_text(v_id_email) e where e.value = v_email and e.key <> v_id) then
        v_problems := array_append(v_problems, 'This Gmail is used by another Student ID in this file.');
      end if;
    end if;

    if v_cid is not null and v_id <> '' then
      v_pair := v_cid::text || '|' || v_id;
      if v_pair = any(v_seen_pairs) then
        v_problems := array_append(v_problems, 'This student appears more than once for this class in the file.');
      end if;
    end if;

    if cardinality(v_problems) > 0 then
      v_action := 'rejected'; v_n_rejected := v_n_rejected + 1;
    elsif v_exists and exists (select 1 from public.academic_class_access x
                                where x.class_id = v_cid and x.student_id = v_id and x.status = 'active') then
      v_action := 'already'; v_n_already := v_n_already + 1;
    elsif not v_exists and not (v_id_email ? v_id) then
      v_action := 'add'; v_n_add := v_n_add + 1;
    else
      v_action := 'grant'; v_n_grant := v_n_grant + 1;
    end if;

    if v_action <> 'rejected' then
      v_seen_pairs := array_append(v_seen_pairs, v_pair);
      if not v_exists and not (v_id_email ? v_id) then
        v_id_email := v_id_email || jsonb_build_object(v_id, v_email);
        v_new_recs := v_new_recs || jsonb_build_object(v_id, v_rec);
      end if;
      if v_action in ('add', 'grant') then
        v_plan := v_plan || jsonb_build_array(jsonb_build_object('id', v_id, 'classId', v_cid, 'add', v_action = 'add', 'rec', v_rec));
      end if;
    end if;

    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'line', v_line, 'studentId', v_id,
      'fullName', case when v_exists then v_cur.last_name || ', ' || v_cur.first_name
                       else btrim(coalesce(v_row->>'lastName', '')) || ', ' || btrim(coalesce(v_row->>'firstName', '')) end,
      'classId', v_cid,
      'classLabel', case when v_cid is null then null else v_ccode || ' · ' || v_csec end,
      'action', v_action, 'notes', to_jsonb(v_notes), 'problems', to_jsonb(v_problems)));
  end loop;

  if p_apply then
    if jsonb_array_length(v_plan) = 0 and v_n_already = 0 then
      raise exception '[NO_VALID_ROWS] No row in this file can be used, so nothing was changed.';
    end if;
    for v_p in select value from jsonb_array_elements(v_plan)
    loop
      if (v_p->>'add')::boolean then
        perform public.admin__upsert_student(v_p->'rec', v_actor);
        v_added := v_added + 1;
        insert into public.academic_audit_events(actor_portal, actor_id, action, class_id, student_id)
        values ('teacher', v_teacher, 'student.added-to-masterlist', (v_p->>'classId')::uuid, v_p->>'id');
      end if;
      insert into public.academic_class_access(class_id, student_id, granted_by)
      values ((v_p->>'classId')::uuid, v_p->>'id', v_actor)
      on conflict (class_id, student_id) where status = 'active' do nothing;
      get diagnostics v_ins = row_count;
      if v_ins = 1 then
        v_granted := v_granted + 1;
        insert into public.academic_audit_events(actor_portal, actor_id, action, class_id, student_id)
        values ('teacher', v_teacher, 'class.access-given', (v_p->>'classId')::uuid, v_p->>'id');
      end if;
    end loop;
    insert into public.academic_access_uploads(teacher_id, file_name, row_count, students_added, access_given, rejected)
    values (v_teacher, left(coalesce(p_file_name, ''), 200), jsonb_array_length(p_rows), v_added, v_granted, v_n_rejected);
    perform public.admin__log(v_actor, 'student.access.teacher',
      left(coalesce(nullif(p_file_name, ''), 'student masterlist'), 120) || ' · ' || v_added || ' added to masterlist, '
      || v_granted || ' given class access, ' || v_n_rejected || ' rejected');
  end if;

  v_result := jsonb_build_object('applied', p_apply,
    'counts', jsonb_build_object('total', jsonb_array_length(p_rows), 'add', v_n_add, 'grant', v_n_grant,
                                 'already', v_n_already, 'rejected', v_n_rejected,
                                 'added', v_added, 'granted', v_granted),
    'rows', v_out);
  if p_apply then
    perform public.academic_exam__idempotency_save('teacher', v_teacher, p_idempotency_key, 'importClassAccess', v_request, v_result);
  end if;
  return v_result;
end;
$$;

-- Take back the access a teacher gave (students already in the class stay).
create or replace function public.teacher_revoke_class_access(p_class_id uuid, p_student_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_n integer;
begin
  if not exists (select 1 from public.academic_classes c join public.academic_assignments a on a.id = c.assignment_id
                  where c.id = p_class_id and a.teacher_id = v_teacher) then
    raise exception '[CLASS_NOT_FOUND] This class is not assigned to your account.';
  end if;
  update public.academic_class_access
     set status = 'revoked', revoked_at = now(), revoked_by = 'teacher:' || v_teacher
   where class_id = p_class_id and student_id = upper(btrim(coalesce(p_student_id, ''))) and status = 'active';
  get diagnostics v_n = row_count;
  if v_n > 0 then
    insert into public.academic_audit_events(actor_portal, actor_id, action, class_id, student_id)
    values ('teacher', v_teacher, 'class.access-revoked', p_class_id, upper(btrim(p_student_id)));
  end if;
  return jsonb_build_object('revoked', v_n > 0);
end;
$$;

create or replace function public.teacher_list_access_uploads()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
begin
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', u.id, 'fileName', u.file_name, 'rows', u.row_count, 'studentsAdded', u.students_added,
      'accessGiven', u.access_given, 'rejected', u.rejected, 'uploadedAt', u.uploaded_at) order by u.uploaded_at desc)
    from (select * from public.academic_access_uploads where teacher_id = v_teacher order by uploaded_at desc limit 50) u), '[]'::jsonb);
end;
$$;

revoke all on function public.academic__eligible_student(uuid, text) from public, anon, authenticated;
revoke all on function public.student_find_academic_class_by_code(text) from public, anon, authenticated;
revoke all on function public.teacher_list_class_students(uuid) from public, anon, authenticated;
revoke all on function public.teacher_import_class_access(jsonb, uuid, boolean, text, text) from public, anon, authenticated;
revoke all on function public.teacher_revoke_class_access(uuid, text) from public, anon, authenticated;
revoke all on function public.teacher_list_access_uploads() from public, anon, authenticated;
grant execute on function public.student_find_academic_class_by_code(text) to authenticated, service_role;
grant execute on function public.teacher_list_class_students(uuid) to authenticated, service_role;
grant execute on function public.teacher_import_class_access(jsonb, uuid, boolean, text, text) to authenticated, service_role;
grant execute on function public.teacher_revoke_class_access(uuid, text) to authenticated, service_role;
grant execute on function public.teacher_list_access_uploads() to authenticated, service_role;
