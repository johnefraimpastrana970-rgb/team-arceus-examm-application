-- Appeal & Resolution Center, Phase 2: the Teacher Portal.
-- Plan: docs/appeals/implementation-plan.md
--
-- * Student appeals: the assigned teacher reads them, answers, asks for
--   information, writes internal assessments, resolves, or escalates to the
--   Super Admin. An escalated appeal can never be resolved by a teacher.
-- * My appeals: a teacher's own appeals to the Super Admin.
-- * Existing teacher appeals (academic_teacher_appeals) are COPIED into the
--   new tables. The old table is not changed and nothing is deleted. The old
--   submit and reply functions now ask the teacher to reload the page.
-- * Redefined: appeal__folder_uploadable (teachers may attach files),
--   academic__portal_note_json (notifications link to the new appeals).
--
-- DO NOT PUSH WITHOUT PHASE 3: the Super Admin page still reads the old table.

do $$
begin
  if to_regclass('public.appeals') is null
     or to_regprocedure('public.appeal__set_status(uuid,text,text,text,text,text)') is null
     or to_regclass('public.academic_teacher_appeals') is null then
    raise exception 'Apply 20261231000000_appeal_center.sql first. Nothing was changed.';
  end if;
end;
$$;

-- The student a teacher's appeal is about, as typed (a missing student may not be on any list).
alter table public.appeals
  add column if not exists about_student_no text check (about_student_no is null or length(about_student_no) <= 20);
alter table public.appeals drop constraint if exists appeals_about_student_teacher_only;
alter table public.appeals add constraint appeals_about_student_teacher_only
  check (about_student_no is null or kind = 'teacher');

insert into public.appeal_categories(key, audience, label, hint, active, sort, route) values
  ('subject-assignment',      'teacher', 'Incorrect teaching assignment',        'A subject is assigned to you by mistake, or one is missing.', true, 10, 'admin'),
  ('class-assignment',        'teacher', 'Subject or class assignment problem',  'Wrong section, program, year level or term.', true, 20, 'admin'),
  ('masterlist',              'teacher', 'Masterlist discrepancy',               'A student is missing from, or wrong in, the masterlist.', true, 30, 'admin'),
  ('teacher-enrollment',      'teacher', 'Student enrollment problem',           'A student should, or should not, be in your class.', true, 40, 'admin'),
  ('exam-configuration',      'teacher', 'Examination configuration problem',    'An examination cannot be set up, published or opened.', true, 50, 'admin'),
  ('exam-irregularity',       'teacher', 'Examination irregularity',             'Something went wrong while an examination was taken.', true, 60, 'admin'),
  ('grade-submission',        'teacher', 'Grade submission problem',             'Grades cannot be saved, finalized or released.', true, 70, 'admin'),
  ('record-correction',       'teacher', 'Academic record correction',           'Change a grade that is already final.', true, 80, 'admin'),
  ('schedule-conflict',       'teacher', 'Schedule conflict',                    '', true, 90, 'admin'),
  ('account-access',          'teacher', 'Account and access problem',           '', true, 100, 'admin'),
  ('permission',              'teacher', 'Request for additional permissions',   '', true, 110, 'admin'),
  ('teacher-technical',       'teacher', 'System technical issue',               'An error, or a page that does not work.', true, 120, 'admin'),
  ('academic-administration', 'teacher', 'Academic administration concern',      '', true, 130, 'admin'),
  ('teacher-other',           'teacher', 'Other administrative concern',         '', true, 140, 'admin'),
  ('exam-approval',           'teacher', 'Examination approval issue',           'No longer used: examinations do not need approval.', false, 150, 'admin')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
-- The submitter and every student who confirmed taking part.
create or replace function public.appeal__notify_students(p_appeal uuid, p_priority text, p_title text, p_body text)
returns void
language sql
security definer
set search_path = ''
as $$
  select public.appeal__notify_student(q.student_id, p_appeal, p_priority, p_title, p_body, false)
    from (select a.student_id from public.appeals a where a.id = p_appeal and a.student_id is not null
          union
          select p.student_id from public.appeal_participants p where p.appeal_id = p_appeal and p.state = 'confirmed') q;
$$;

-- Uploads, while the appeal is open: whoever submitted it, or its assigned teacher.
create or replace function public.appeal__folder_uploadable(p_folder text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.appeals a
     where a.id = public.academic__portal_uuid(p_folder) and not public.appeal__is_closed(a.status)
       and (exists (select 1 from public.portal_identities i
                      join public.student_masterlist s on s.student_id = i.external_id and s.status = 'enrolled'
                     where i.portal = 'student' and i.active and i.auth_user_id = auth.uid() and i.external_id = a.student_id)
         or exists (select 1 from public.portal_identities i
                      join public.teacher_masterlist t on t.employee_id = i.external_id and t.status = 'active'
                     where i.portal = 'teacher' and i.active and i.auth_user_id = auth.uid()
                       and i.external_id in (a.teacher_id, a.assigned_teacher_id))));
$$;

-- Notifications open the new appeals; notes about a copied appeal follow it.
create or replace function public.academic__portal_note_json(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', n.id, 'type', n.type, 'priority', n.priority, 'title', n.title, 'body', n.body,
    'at', n.created_at, 'read', n.read_at is not null, 'examId', n.exam_id, 'classId', n.class_id,
    'appealRef', coalesce(a.reference, n.appeal_ref),
    'appealKind', case when a.kind <> 'teacher' then 'student' when coalesce(a.reference, n.appeal_ref) is not null then 'own' end)
    from public.academic_teacher_notifications n
    left join public.appeals a on a.id = n.appeal_id or (n.appeal_id is null and a.legacy_reference = n.appeal_ref)
   where n.id = p_id;
$$;

-- A student appeal as its assigned teacher may see it; null for anyone else.
-- Never included: what the student wrote to the Super Admin only, the Super
-- Admin's notes, and reasons written by anyone but the teacher.
create or replace function public.appeal__teacher_json(p_appeal uuid, p_teacher text, p_full boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
      'id', a.id, 'reference', a.reference, 'kind', a.kind, 'category', a.category, 'categoryLabel', c.label,
      'classId', a.class_id, 'subjectCode', a.subject_code, 'subjectName', a.subject_name, 'section', a.section,
      'academicYear', a.academic_year, 'semester', a.semester,
      'summary', a.summary, 'excerpt', left(a.description, 160),
      'status', a.status, 'withAdmin', a.needs_admin, 'version', a.version,
      'submittedAt', a.submitted_at, 'updatedAt', a.updated_at, 'resolvedAt', a.resolved_at,
      'dueAt', case when not a.needs_admin and not public.appeal__is_closed(a.status) then a.due_at end,
      'overdue', not a.needs_admin and a.status in ('submitted', 'under-teacher-review') and a.due_at < clock_timestamp(),
      'student', jsonb_build_object('studentNo', s.student_id, 'fullName', s.last_name || ', ' || s.first_name,
          'program', s.program, 'yearLevel', s.year_level, 'section', s.section),
      'confirmedCount', case when a.kind in ('group', 'section') then
          (select count(*) from public.appeal_participants p where p.appeal_id = a.id and p.state = 'confirmed') end)
    || case when not p_full then '{}'::jsonb else jsonb_build_object(
      'description', a.description, 'incidentDate', a.incident_date, 'contactMethod', a.contact_method,
      'contactEmail', case when a.contact_method = 'email' then s.email end,
      'examId', a.exam_id, 'examTitle', (select x.document->>'title' from public.academic_exams x where x.id = a.exam_id),
      'reopenRequestedAt', a.reopen_requested_at,
      'can', jsonb_build_object(
          'start',    not a.needs_admin and a.status = 'submitted',
          'reply',    not public.appeal__is_closed(a.status),
          'ask',      not a.needs_admin and a.status in ('submitted', 'under-teacher-review'),
          'note',     not public.appeal__is_closed(a.status),
          'resolve',  not a.needs_admin and a.status in ('submitted', 'under-teacher-review'),
          'escalate', not a.needs_admin and a.status in ('submitted', 'under-teacher-review', 'awaiting-student'),
          'admin',    a.needs_admin and not public.appeal__is_closed(a.status)),
      'participants', case when a.kind in ('group', 'section') then coalesce((
          select jsonb_agg(jsonb_build_object('studentNo', ps.student_id, 'name', ps.last_name || ', ' || ps.first_name,
                             'state', p.state, 'representative', p.is_representative)
                           order by p.is_representative desc, lower(ps.last_name), lower(ps.first_name))
            from public.appeal_participants p join public.student_masterlist ps on ps.student_id = p.student_id
           where p.appeal_id = a.id), '[]'::jsonb) end,
      'files', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'messageId', f.message_id, 'name', f.file_name, 'type', f.mime_type,
                                  'size', f.size_bytes, 'path', f.object_path) order by f.created_at, f.id)
                           from public.appeal_attachments f
                          where f.appeal_id = a.id and f.channel in ('shared', 'teacher_admin', 'teacher_note')), '[]'::jsonb),
      'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'channel', m.channel, 'role', m.author_role,
                                  'mine', m.author_role = 'teacher' and m.author_id = p_teacher,
                                  'author', case m.author_role when 'teacher' then public.appeal__teacher_name(m.author_id)
                                                               when 'student' then s.first_name || ' ' || s.last_name end,
                                  'type', m.response_type, 'body', m.body, 'at', m.at) order by m.at, m.id)
                              from public.appeal_messages m
                             where m.appeal_id = a.id and m.channel in ('shared', 'teacher_admin', 'teacher_note')), '[]'::jsonb),
      'history', coalesce((select jsonb_agg(jsonb_build_object('status', h.to_status, 'role', h.actor_role, 'note', h.public_note, 'at', h.at) order by h.id)
                             from public.appeal_status_history h where h.appeal_id = a.id), '[]'::jsonb)) end
    from public.appeals a
    join public.appeal_categories c on c.key = a.category
    join public.student_masterlist s on s.student_id = a.student_id
   where a.id = p_appeal and a.kind <> 'teacher' and a.assigned_teacher_id = p_teacher;
$$;

-- A teacher's own appeal; null for anyone else.
create or replace function public.appeal__own_json(p_appeal uuid, p_teacher text, p_full boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
      'id', a.id, 'reference', a.reference, 'legacyReference', a.legacy_reference,
      'category', a.category, 'categoryLabel', c.label,
      'classId', a.class_id, 'subjectCode', a.subject_code, 'subjectName', a.subject_name, 'section', a.section,
      'unverifiedClass', a.unverified_class_text, 'academicYear', a.academic_year, 'semester', a.semester,
      'studentNo', a.about_student_no, 'excerpt', left(a.description, 160),
      'status', a.status, 'submittedAt', a.submitted_at, 'updatedAt', a.updated_at, 'resolvedAt', a.resolved_at,
      'latestResponse', (select jsonb_build_object('at', m.at, 'body', left(m.body, 240)) from public.appeal_messages m
                          where m.appeal_id = a.id and m.channel = 'shared' and m.author_role = 'admin' order by m.at desc limit 1))
    || case when not p_full then '{}'::jsonb else jsonb_build_object(
      'description', a.description, 'incidentDate', a.incident_date, 'requestedAction', a.requested_action,
      'examId', a.exam_id, 'examTitle', (select x.document->>'title' from public.academic_exams x where x.id = a.exam_id),
      'canReply', not public.appeal__is_closed(a.status),
      'canRequestReopen', public.appeal__is_closed(a.status) and a.reopen_requested_at is null,
      'reopenRequestedAt', a.reopen_requested_at,
      'files', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'messageId', f.message_id, 'name', f.file_name, 'type', f.mime_type,
                                  'size', f.size_bytes, 'path', f.object_path) order by f.created_at, f.id)
                           from public.appeal_attachments f where f.appeal_id = a.id and f.channel = 'shared'), '[]'::jsonb),
      'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'channel', m.channel, 'role', m.author_role,
                                  'mine', m.author_role = 'teacher', 'type', m.response_type, 'body', m.body, 'at', m.at) order by m.at, m.id)
                              from public.appeal_messages m where m.appeal_id = a.id and m.channel = 'shared'), '[]'::jsonb),
      'history', coalesce((select jsonb_agg(jsonb_build_object('status', h.to_status, 'role', h.actor_role, 'note', h.public_note, 'at', h.at) order by h.id)
                             from public.appeal_status_history h where h.appeal_id = a.id), '[]'::jsonb)) end
    from public.appeals a
    join public.appeal_categories c on c.key = a.category
   where a.id = p_appeal and a.kind = 'teacher' and a.teacher_id = p_teacher;
$$;

-- ---------------------------------------------------------------------
-- A. Student appeals (the assigned teacher only)
-- ---------------------------------------------------------------------
-- p: { view: action|waiting|admin|closed|all, kind?, q?, page?, pageSize? }
create or replace function public.teacher_portal_student_appeals(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_view text := coalesce(nullif(p->>'view', ''), 'action');
  v_kind text := coalesce(p->>'kind', '');
  v_q text := lower(btrim(coalesce(p->>'q', '')));
  v_page integer;
  v_size integer;
  v_total integer;
  v_items jsonb;
begin
  if v_view not in ('action', 'waiting', 'admin', 'closed', 'all') then raise exception '[VALIDATION] Unknown appeal list.'; end if;
  if v_kind not in ('', 'individual', 'group', 'section') then raise exception '[VALIDATION] Unknown kind of appeal.'; end if;
  if length(v_q) > 100 then raise exception '[VALIDATION] The search can be at most 100 characters.'; end if;
  v_page := case when p->>'page' ~ '^[0-9]{1,6}$' then greatest((p->>'page')::integer, 1) else 1 end;
  v_size := case when p->>'pageSize' ~ '^[0-9]{1,3}$' then least(greatest((p->>'pageSize')::integer, 1), 100) else 20 end;

  with f as (
    select a.id, row_number() over (
             order by case when v_view = 'action' then a.due_at end asc nulls last, a.updated_at desc, a.id) as ord
      from public.appeals a
      join public.student_masterlist s on s.student_id = a.student_id
      join public.appeal_categories c on c.key = a.category
     where a.assigned_teacher_id = v_teacher and a.kind <> 'teacher'
       and (v_kind = '' or a.kind = v_kind)
       and case v_view
             when 'action'  then a.status = 'awaiting-teacher' or (not a.needs_admin and a.status in ('submitted', 'under-teacher-review'))
             when 'waiting' then a.status = 'awaiting-student' and not a.needs_admin
             when 'admin'   then a.needs_admin and not public.appeal__is_closed(a.status) and a.status <> 'awaiting-teacher'
             when 'closed'  then public.appeal__is_closed(a.status)
             else true end
       and (v_q = '' or position(v_q in lower(concat_ws(' ', a.reference, s.student_id, s.first_name, s.last_name, s.first_name,
                                                      a.subject_code, a.section, c.label, a.summary))) > 0)
  )
  select (select count(*)::integer from f),
         coalesce((select jsonb_agg(public.appeal__teacher_json(f.id, v_teacher, false) order by f.ord)
                     from f where f.ord > (v_page - 1) * v_size and f.ord <= v_page * v_size), '[]'::jsonb)
    into v_total, v_items;

  return jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size,
    'pages', greatest(ceil(v_total::numeric / v_size)::integer, 1),
    'counts', (select jsonb_build_object(
        'action',  count(*) filter (where a.status = 'awaiting-teacher' or (not a.needs_admin and a.status in ('submitted', 'under-teacher-review'))),
        'waiting', count(*) filter (where a.status = 'awaiting-student' and not a.needs_admin),
        'admin',   count(*) filter (where a.needs_admin and not public.appeal__is_closed(a.status) and a.status <> 'awaiting-teacher'),
        'closed',  count(*) filter (where public.appeal__is_closed(a.status)),
        'all',     count(*))
      from public.appeals a where a.assigned_teacher_id = v_teacher and a.kind <> 'teacher'));
end;
$$;

create or replace function public.teacher_portal_student_appeal(p_reference text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_out jsonb;
begin
  select public.appeal__teacher_json(a.id, v_teacher, true) into v_out
    from public.appeals a where a.reference = upper(btrim(coalesce(p_reference, '')));
  if v_out is null then raise exception '[NOT_FOUND] That appeal is not assigned to you.'; end if;
  return v_out;
end;
$$;

-- p: { reference, action, message?, version, idempotencyKey }
--   start     Submitted → Under Teacher Review
--   reply     guidance or clarification (the student reads it)
--   ask       → Awaiting Student Response
--   note      internal assessment (teacher and Super Admin only)
--   resolve   → Resolved; refused once the Super Admin is responsible
--   escalate  → Escalated; the reason is required and goes to the Super Admin
--   admin     message to the Super Admin about an escalated appeal
-- Returns { appeal, messageId }.
create or replace function public.teacher_portal_student_appeal_action(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_ref text := upper(btrim(coalesce(p->>'reference', '')));
  v_action text := coalesce(p->>'action', '');
  v_body text := btrim(coalesce(p->>'message', ''));
  v_request jsonb := p - 'idempotencyKey';
  v_prior jsonb;
  v_a public.appeals;
  v_label text;
  v_msg uuid;
begin
  if v_action not in ('start', 'reply', 'ask', 'note', 'resolve', 'escalate', 'admin') then
    raise exception '[VALIDATION] Choose what to do.';
  end if;
  v_prior := public.academic_exam__idempotency_get('teacher', v_teacher, p->>'idempotencyKey', 'studentAppealAction', v_request);
  if v_prior is not null then
    return v_prior || jsonb_build_object('appeal', public.appeal__teacher_json((v_prior->>'id')::uuid, v_teacher, true));
  end if;

  select * into v_a from public.appeals a
   where a.reference = v_ref and a.assigned_teacher_id = v_teacher and a.kind <> 'teacher' for update;
  if not found then raise exception '[NOT_FOUND] That appeal is not assigned to you.'; end if;
  if public.appeal__is_closed(v_a.status) then raise exception '[CLOSED] This appeal is closed. Only the Super Admin can reopen it.'; end if;
  if v_action <> 'start' and (length(v_body) < 1 or length(v_body) > 4000) then
    raise exception '[VALIDATION] Write a message of at most 4000 characters.';
  end if;
  if v_action = 'escalate' and (length(v_body) < 20 or length(v_body) > 2000) then
    raise exception '[VALIDATION] Explain in 20 to 2000 characters why the Super Admin must handle this.';
  end if;

  if v_a.needs_admin and v_action in ('start', 'ask', 'resolve', 'escalate') then
    raise exception '[ADMIN_REQUIRED] The Super Admin is responsible for this appeal. You can still answer the student or write to the Super Admin.';
  end if;
  if v_action = 'admin' and not v_a.needs_admin then
    raise exception '[VALIDATION] Escalate the appeal first. Your reason is sent to the Super Admin.';
  end if;
  if (v_action = 'start' and v_a.status <> 'submitted')
     or (v_action in ('ask', 'resolve') and v_a.status not in ('submitted', 'under-teacher-review'))
     or (v_action = 'escalate' and v_a.status not in ('submitted', 'under-teacher-review', 'awaiting-student')) then
    raise exception '[VERSION_CONFLICT] This appeal changed since you opened it. Reload and try again.';
  end if;
  -- Deciding needs the latest version: the student may have just replied.
  if v_action in ('ask', 'resolve', 'escalate') and p->>'version' is distinct from v_a.version::text then
    raise exception '[VERSION_CONFLICT] This appeal changed since you opened it. Read the latest messages, then try again.';
  end if;

  select c.label into v_label from public.appeal_categories c where c.key = v_a.category;

  if v_action in ('start', 'reply', 'ask', 'resolve') and v_a.status = 'submitted' then
    perform public.appeal__set_status(v_a.id, 'under-teacher-review', 'teacher', v_teacher, 'Your teacher is reviewing this.', null);
    if v_action = 'start' then
      perform public.appeal__notify_students(v_a.id, 'normal', 'Your teacher is reviewing ' || v_ref, v_label);
    end if;
  end if;

  if v_action <> 'start' then
    insert into public.appeal_messages(appeal_id, channel, author_role, author_id, response_type, body)
    values (v_a.id,
            case v_action when 'note' then 'teacher_note' when 'escalate' then 'teacher_admin' when 'admin' then 'teacher_admin' else 'shared' end,
            'teacher', v_teacher,
            case v_action when 'ask' then 'info-request' when 'resolve' then 'resolved' when 'escalate' then 'escalation' else 'message' end,
            v_body)
    returning id into v_msg;
  end if;

  if v_action = 'reply' then
    if v_a.status <> 'submitted' then
      update public.appeals set updated_at = clock_timestamp(), version = version + 1 where id = v_a.id;
    end if;
    perform public.appeal__notify_students(v_a.id, 'normal', 'Your teacher replied · ' || v_ref, left(v_body, 200));
  elsif v_action = 'ask' then
    perform public.appeal__set_status(v_a.id, 'awaiting-student', 'teacher', v_teacher, 'Your teacher needs more information.', null);
    perform public.appeal__notify_student(v_a.student_id, v_a.id, 'high', 'More information needed · ' || v_ref, left(v_body, 200), false);
  elsif v_action = 'resolve' then
    perform public.appeal__set_status(v_a.id, 'resolved', 'teacher', v_teacher, 'Resolved by your teacher.', null);
    perform public.appeal__notify_students(v_a.id, 'normal', 'Appeal resolved · ' || v_ref, left(v_body, 200));
  elsif v_action = 'escalate' then
    perform public.appeal__set_status(v_a.id, 'escalated', 'teacher', v_teacher, 'Your teacher sent this to the Super Admin.', v_body);
    update public.appeals a set needs_admin = true,
           due_at = clock_timestamp() + make_interval(days => c.admin_days)
      from public.appeal_categories c where a.id = v_a.id and c.key = a.category;
    insert into public.appeal_assignments(appeal_id, role, assignee_id, assigned_by, reason)
    values (v_a.id, 'admin', null, 'teacher:' || v_teacher, left(v_body, 500));
    perform public.appeal__notify_students(v_a.id, 'normal', 'Sent to the Super Admin · ' || v_ref, v_label);
  elsif v_action = 'admin' and v_a.status in ('awaiting-teacher', 'under-investigation') then
    perform public.appeal__set_status(v_a.id, 'awaiting-admin', 'teacher', v_teacher, 'The teacher answered the Super Admin.', null);
  end if;

  perform public.admin__log('teacher:' || v_teacher, 'appeal.student-' || v_action, v_ref || ' · ' || v_label);
  v_prior := jsonb_build_object('id', v_a.id, 'messageId', v_msg);
  perform public.academic_exam__idempotency_save('teacher', v_teacher, p->>'idempotencyKey', 'studentAppealAction', v_request, v_prior);
  return v_prior || jsonb_build_object('appeal', public.appeal__teacher_json(v_a.id, v_teacher, true));
end;
$$;

-- ---------------------------------------------------------------------
-- B. The teacher's own appeals to the Super Admin
-- ---------------------------------------------------------------------
create or replace function public.teacher_portal_my_appeal_options()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
begin
  return jsonb_build_object(
    'teacher', (select jsonb_build_object('employeeId', t.employee_id, 'fullName', public.appeal__teacher_name(t.employee_id),
                    'title', t.title, 'department', t.department) from public.teacher_masterlist t where t.employee_id = v_teacher),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('key', c.key, 'label', c.label, 'hint', c.hint) order by c.sort, c.label)
                              from public.appeal_categories c where c.audience = 'teacher' and c.active), '[]'::jsonb),
    'terms', coalesce((select jsonb_agg(jsonb_build_object('academicYear', q.academic_year, 'semester', q.semester)
                                        order by q.academic_year desc, array_position(array['summer', 'second', 'first'], q.semester))
                         from (select distinct a.academic_year, a.semester from public.academic_assignments a where a.teacher_id = v_teacher) q), '[]'::jsonb),
    'classes', coalesce((select jsonb_agg(jsonb_build_object('classId', c.id, 'subjectCode', a.subject_code, 'subjectName', a.subject_name,
                             'section', a.section, 'academicYear', a.academic_year, 'semester', a.semester,
                             'closed', c.status <> 'active' or a.status <> 'active',
                             'exams', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'title', coalesce(nullif(x.document->>'title', ''), 'Examination')) order by x.updated_at desc)
                                                  from public.academic_exams x where x.class_id = c.id and x.teacher_id = v_teacher), '[]'::jsonb))
                             order by (c.status <> 'active' or a.status <> 'active'), a.academic_year desc, a.subject_code, a.section)
                           from public.academic_assignments a join public.academic_classes c on c.assignment_id = a.id
                          where a.teacher_id = v_teacher), '[]'::jsonb));
end;
$$;

-- p: { category, classId?, unverifiedClass?, academicYear?, semester?, examId?, studentNo?, description,
--      incidentDate, requestedAction?, separate?: bool, idempotencyKey }
create or replace function public.teacher_portal_send_my_appeal(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_desc text := btrim(coalesce(p->>'description', ''));
  v_typed text := nullif(btrim(coalesce(p->>'unverifiedClass', '')), '');
  v_student text := nullif(upper(btrim(coalesce(p->>'studentNo', ''))), '');
  v_want text := nullif(btrim(coalesce(p->>'requestedAction', '')), '');
  v_year text := coalesce(p->>'academicYear', '');
  v_sem text := coalesce(p->>'semester', '');
  v_request jsonb := p - 'idempotencyKey';
  v_today date := (clock_timestamp() at time zone 'Asia/Manila')::date;
  v_prior jsonb;
  v_cat public.appeal_categories;
  v_cls public.academic_assignments;
  v_class uuid;
  v_exam uuid;
  v_exam_class uuid;
  v_date date;
  v_same text;
  v_ref text;
  v_id uuid;
begin
  v_prior := public.academic_exam__idempotency_get('teacher', v_teacher, p->>'idempotencyKey', 'sendMyAppeal', v_request);
  if v_prior is not null then return public.appeal__own_json((v_prior->>'id')::uuid, v_teacher, true); end if;

  select * into v_cat from public.appeal_categories c where c.key = p->>'category' and c.audience = 'teacher' and c.active;
  if not found then raise exception '[VALIDATION] Choose a category.'; end if;
  if length(v_desc) < 20 or length(v_desc) > 4000 then raise exception '[VALIDATION] Describe the problem in 20 to 4000 characters.'; end if;
  if v_want is not null and length(v_want) > 1000 then raise exception '[VALIDATION] Keep the requested action under 1000 characters.'; end if;
  if v_student is not null and v_student !~ '^[A-Z0-9][A-Z0-9-]{3,19}$' then raise exception '[VALIDATION] Enter a valid student number.'; end if;
  begin
    v_date := (p->>'incidentDate')::date;
  exception when others then
    v_date := null;
  end;
  if v_date is null or v_date > v_today or v_date < v_today - 366 then
    raise exception '[VALIDATION] Enter the date it happened: within the last year, and not in the future.';
  end if;

  if coalesce(p->>'classId', '') <> '' then
    v_class := public.academic__portal_uuid(p->>'classId');
    if v_class is null then raise exception '[NOT_FOUND] That class is not yours.'; end if;
  end if;
  if coalesce(p->>'examId', '') <> '' then
    v_exam := public.academic__portal_uuid(p->>'examId');
    select x.class_id into v_exam_class from public.academic_exams x where x.id = v_exam and x.teacher_id = v_teacher;
    if not found or (v_class is not null and v_class <> v_exam_class) then
      raise exception '[NOT_FOUND] That examination is not in your class.';
    end if;
    v_class := v_exam_class;
  end if;
  if v_class is not null then
    select a.* into v_cls from public.academic_classes c join public.academic_assignments a on a.id = c.assignment_id
     where c.id = v_class and a.teacher_id = v_teacher;
    if not found then raise exception '[NOT_FOUND] That class is not yours.'; end if;
    v_typed := null;
    v_year := v_cls.academic_year;
    v_sem := v_cls.semester;
  elsif v_typed is not null and length(v_typed) > 160 then
    raise exception '[VALIDATION] Keep the subject and section under 160 characters.';
  elsif (v_year <> '' or v_sem <> '') and not exists (select 1 from public.academic_assignments a
          where a.teacher_id = v_teacher and a.academic_year = v_year and a.semester = v_sem) then
    raise exception '[VALIDATION] Choose one of the terms in the list.';
  end if;
  if v_cat.key = 'record-correction' then
    if v_exam is null or v_student is null then
      raise exception '[VALIDATION] An academic record correction needs the examination and the student number.';
    end if;
    if not exists (select 1 from public.academic_enrollments e where e.class_id = v_class and e.student_id = v_student) then
      raise exception '[NOT_FOUND] That student is not in the class of this examination.';
    end if;
  end if;

  perform pg_advisory_xact_lock(hashtext('appeal:teacher:' || v_teacher || ':' || v_cat.key));
  if coalesce(p->>'separate', '') <> 'true' then
    select a.reference into v_same from public.appeals a
     where a.kind = 'teacher' and a.teacher_id = v_teacher and a.category = v_cat.key and not public.appeal__is_closed(a.status)
       and a.class_id is not distinct from v_class and a.exam_id is not distinct from v_exam
       and a.about_student_no is not distinct from v_student and a.unverified_class_text is not distinct from v_typed
     order by a.submitted_at desc limit 1;
    if v_same is not null then
      raise exception '[SIMILAR_OPEN] You already have an open appeal about this (%).', v_same
        using detail = jsonb_build_object('reference', v_same)::text;
    end if;
  end if;

  v_ref := public.appeal__next_reference('TCH');
  insert into public.appeals(reference, kind, category, teacher_id, class_id, exam_id, program, year_level, section,
      subject_code, subject_name, academic_year, semester, unverified_class_text, about_student_no, description,
      incident_date, requested_action, needs_admin, due_at)
  values (v_ref, 'teacher', v_cat.key, v_teacher, v_class, v_exam, coalesce(v_cls.program, ''), v_cls.year_level, coalesce(v_cls.section, ''),
      coalesce(v_cls.subject_code, ''), coalesce(v_cls.subject_name, ''), v_year, v_sem, v_typed, v_student, v_desc,
      v_date, v_want, true, clock_timestamp() + make_interval(days => v_cat.admin_days))
  returning id into v_id;
  insert into public.appeal_status_history(appeal_id, to_status, actor_role, actor_id, public_note)
  values (v_id, 'submitted', 'teacher', v_teacher, 'Sent to the Super Admin.');
  insert into public.appeal_assignments(appeal_id, role, assigned_by, reason)
  values (v_id, 'admin', 'system', 'Teacher appeals go to the Super Admin.');
  insert into public.academic_teacher_notifications(teacher_id, type, title, body, class_id, appeal_id, read_at)
  values (v_teacher, 'appeal', 'Appeal ' || v_ref || ' submitted', v_cat.label || ' · the Super Admin will review it.', v_class, v_id, clock_timestamp());
  perform public.admin__log('teacher:' || v_teacher, 'appeal.submit', v_ref || ' · ' || v_cat.label);
  perform public.academic_exam__idempotency_save('teacher', v_teacher, p->>'idempotencyKey', 'sendMyAppeal', v_request, jsonb_build_object('id', v_id));
  return public.appeal__own_json(v_id, v_teacher, true);
end;
$$;

create or replace function public.teacher_portal_my_appeals()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
begin
  return coalesce((select jsonb_agg(public.appeal__own_json(q.id, v_teacher, false) order by q.updated_at desc)
                     from (select a.id, a.updated_at from public.appeals a where a.teacher_id = v_teacher
                            order by a.updated_at desc limit 200) q), '[]'::jsonb);
end;
$$;

-- Also answers to the old TAP- code of a copied appeal.
create or replace function public.teacher_portal_my_appeal(p_reference text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_ref text := upper(btrim(coalesce(p_reference, '')));
  v_out jsonb;
begin
  select public.appeal__own_json(a.id, v_teacher, true) into v_out
    from public.appeals a where a.reference = v_ref or a.legacy_reference = v_ref;
  if v_out is null then raise exception '[NOT_FOUND] That appeal is not yours.'; end if;
  return v_out;
end;
$$;

create or replace function public.teacher_portal_reply_my_appeal(p_reference text, p_message text, p_idempotency_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_ref text := upper(btrim(coalesce(p_reference, '')));
  v_body text := btrim(coalesce(p_message, ''));
  v_request jsonb := jsonb_build_object('reference', v_ref, 'message', v_body);
  v_prior jsonb;
  v_a public.appeals;
  v_msg uuid;
begin
  v_prior := public.academic_exam__idempotency_get('teacher', v_teacher, p_idempotency_key, 'replyMyAppeal', v_request);
  if v_prior is not null then return v_prior; end if;
  select * into v_a from public.appeals a where a.reference = v_ref and a.teacher_id = v_teacher for update;
  if not found then raise exception '[NOT_FOUND] That appeal is not yours.'; end if;
  if public.appeal__is_closed(v_a.status) then raise exception '[CLOSED] This appeal is closed. You can ask for it to be reopened.'; end if;
  if length(v_body) < 1 or length(v_body) > 4000 then raise exception '[VALIDATION] Write a message of at most 4000 characters.'; end if;
  insert into public.appeal_messages(appeal_id, channel, author_role, author_id, body)
  values (v_a.id, 'shared', 'teacher', v_teacher, v_body) returning id into v_msg;
  if v_a.status in ('awaiting-teacher', 'under-investigation') then
    perform public.appeal__set_status(v_a.id, 'awaiting-admin', 'teacher', v_teacher, 'The teacher replied.', null);
  else
    update public.appeals set updated_at = clock_timestamp(), version = version + 1 where id = v_a.id;
  end if;
  perform public.admin__log('teacher:' || v_teacher, 'appeal.respond', v_ref);
  v_prior := jsonb_build_object('reference', v_ref, 'messageId', v_msg);
  perform public.academic_exam__idempotency_save('teacher', v_teacher, p_idempotency_key, 'replyMyAppeal', v_request, v_prior);
  return v_prior;
end;
$$;

-- A teacher asks; only the Super Admin reopens.
create or replace function public.teacher_portal_reopen_my_appeal(p_reference text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_ref text := upper(btrim(coalesce(p_reference, '')));
  v_reason text := btrim(coalesce(p_reason, ''));
  v_a public.appeals;
begin
  select * into v_a from public.appeals a where a.reference = v_ref and a.teacher_id = v_teacher for update;
  if not found then raise exception '[NOT_FOUND] That appeal is not yours.'; end if;
  if not public.appeal__is_closed(v_a.status) then raise exception '[VALIDATION] This appeal is still open. Send a reply instead.'; end if;
  if v_a.reopen_requested_at is not null then raise exception '[VALIDATION] You already asked for this appeal to be reopened.'; end if;
  if length(v_reason) < 20 or length(v_reason) > 2000 then raise exception '[VALIDATION] Explain why in 20 to 2000 characters.'; end if;
  insert into public.appeal_messages(appeal_id, channel, author_role, author_id, response_type, body)
  values (v_a.id, 'shared', 'teacher', v_teacher, 'reopen-request', v_reason);
  update public.appeals set reopen_requested_at = clock_timestamp(), updated_at = clock_timestamp(), version = version + 1 where id = v_a.id;
  perform public.admin__log('teacher:' || v_teacher, 'appeal.reopen-request', v_ref);
  return public.appeal__own_json(v_a.id, v_teacher, true);
end;
$$;

-- Registers one uploaded file: with the teacher's own appeal (p_message_id
-- null) or with a message this teacher wrote on an appeal they may act on.
create or replace function public.teacher_portal_appeal_file(p_appeal_id uuid, p_message_id uuid, p_path text, p_name text, p_idempotency_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_request jsonb := jsonb_build_object('appeal', p_appeal_id, 'message', p_message_id, 'path', p_path, 'name', p_name);
  v_prior jsonb;
  v_a public.appeals;
  v_channel text := 'shared';
  v_file jsonb;
  v_id uuid;
begin
  v_prior := public.academic_exam__idempotency_get('teacher', v_teacher, p_idempotency_key, 'registerAppealFile', v_request);
  if v_prior is not null then return v_prior; end if;
  select * into v_a from public.appeals a where a.id = p_appeal_id and v_teacher in (a.teacher_id, a.assigned_teacher_id) for update;
  if not found then raise exception '[NOT_FOUND] That appeal is not yours.'; end if;
  if public.appeal__is_closed(v_a.status) then raise exception '[CLOSED] Files cannot be added to a closed appeal.'; end if;
  if p_message_id is not null then
    select m.channel into v_channel from public.appeal_messages m
     where m.id = p_message_id and m.appeal_id = v_a.id and m.author_role = 'teacher' and m.author_id = v_teacher;
    if not found then raise exception '[NOT_FOUND] That message is not yours.'; end if;
  elsif v_a.teacher_id is distinct from v_teacher then
    raise exception '[VALIDATION] Attach the file to a message.';
  end if;
  if (select count(*) from public.appeal_attachments f where f.appeal_id = v_a.id and f.message_id is not distinct from p_message_id) >= 5 then
    raise exception '[LIMIT] You can attach up to 5 files at a time.';
  end if;
  if (select count(*) from public.appeal_attachments f where f.appeal_id = v_a.id and f.uploaded_role = 'teacher') >= 25 then
    raise exception '[LIMIT] This appeal already has the maximum of 25 files.';
  end if;
  v_file := public.appeal__file_check(v_a.id, p_path, p_name);
  insert into public.appeal_attachments(appeal_id, message_id, channel, object_path, file_name, mime_type, size_bytes, uploaded_role, uploaded_by)
  values (v_a.id, p_message_id, v_channel, p_path, v_file->>'name', v_file->>'type', (v_file->>'size')::bigint, 'teacher', v_teacher)
  returning id into v_id;
  perform public.admin__log('teacher:' || v_teacher, 'appeal.file.upload', v_a.reference || ' · ' || (v_file->>'name'));
  v_prior := v_file || jsonb_build_object('id', v_id, 'path', p_path);
  perform public.academic_exam__idempotency_save('teacher', v_teacher, p_idempotency_key, 'registerAppealFile', v_request, v_prior);
  return v_prior;
end;
$$;

-- ---------------------------------------------------------------------
-- C. Copy the existing teacher appeals. Safe to run again: a copied appeal
--    is recognised by its TAP- code. Copying sends no notification.
-- ---------------------------------------------------------------------
do $$
declare
  x public.academic_teacher_appeals;
  h record;
  v_id uuid;
  v_from text;
  v_to text;
  v_note text;
  v_at timestamptz;
  v_role text;
begin
  for x in select * from public.academic_teacher_appeals t
            where not exists (select 1 from public.appeals a where a.legacy_reference = t.reference)
            order by t.submitted_at, t.reference loop
    insert into public.appeals(reference, legacy_reference, kind, category, teacher_id, class_id, exam_id, program, year_level, section,
        subject_code, subject_name, academic_year, semester, about_student_no, description, incident_date, status, needs_admin,
        due_at, resolved_at, submitted_at, updated_at)
    select public.appeal__next_reference('TCH'), x.reference, 'teacher',
           case x.category when 'enrollment' then 'teacher-enrollment' when 'technical' then 'teacher-technical' else x.category end,
           x.teacher_id, x.class_id, x.exam_id, coalesce(s.program, ''), s.year_level, coalesce(s.section, ''),
           coalesce(x.subject_code, s.subject_code, ''), coalesce(s.subject_name, ''), coalesce(s.academic_year, ''), coalesce(s.semester, ''),
           x.student_no, x.description, (x.submitted_at at time zone 'Asia/Manila')::date,
           case x.status when 'under-review' then 'under-investigation' when 'info-requested' then 'awaiting-teacher' else x.status end,
           true, x.submitted_at + interval '5 days', case when x.status = 'resolved' then x.updated_at end, x.submitted_at, x.updated_at
      from (select 1) one
      left join public.academic_classes c on c.id = x.class_id
      left join public.academic_assignments s on s.id = c.assignment_id
    returning id into v_id;

    v_from := null;
    for h in select e.value, e.ord from jsonb_array_elements(x.history) with ordinality as e(value, ord) order by e.ord loop
      v_to := case h.value->>'status' when 'under-review' then 'under-investigation' when 'info-requested' then 'awaiting-teacher'
                                      else coalesce(h.value->>'status', 'submitted') end;
      v_role := case when h.value->>'by' = 'You' then 'teacher' else 'admin' end;
      v_note := btrim(coalesce(h.value->>'note', ''));
      v_at := coalesce(public.academic__portal_ts(h.value->>'at'), x.submitted_at);
      insert into public.appeal_status_history(appeal_id, from_status, to_status, actor_role, actor_id, public_note, at)
      values (v_id, v_from, v_to, v_role, case v_role when 'teacher' then x.teacher_id else 'administrator' end,
              case when h.ord = 1 then 'Copied from the previous Appeal Center (' || x.reference || ').' else '' end, v_at);
      if h.ord > 1 and v_note <> '' then
        insert into public.appeal_messages(appeal_id, channel, author_role, author_id, response_type, body, at)
        values (v_id, 'shared', v_role, case v_role when 'teacher' then x.teacher_id else 'administrator' end,
                case when v_role = 'teacher' then 'message' when v_to = 'awaiting-teacher' then 'info-request'
                     when v_to in ('under-investigation', 'approved', 'rejected', 'resolved') then v_to else 'message' end,
                left(v_note, 4000), v_at);
      end if;
      v_from := v_to;
    end loop;
    if v_from is null then
      insert into public.appeal_status_history(appeal_id, to_status, actor_role, actor_id, public_note, at)
      select v_id, a.status, 'system', 'system', 'Copied from the previous Appeal Center (' || x.reference || ').', x.updated_at
        from public.appeals a where a.id = v_id;
    end if;
    if x.attachment_name is not null then
      insert into public.appeal_messages(appeal_id, channel, author_role, author_id, body, at)
      values (v_id, 'shared', 'system', 'system',
              'Attachment named in the previous form: ' || x.attachment_name || '. The file itself was never stored; please attach it again if it is needed.', x.submitted_at);
    end if;
    insert into public.appeal_assignments(appeal_id, role, assigned_by, reason)
    values (v_id, 'admin', 'system', 'Copied from the previous Appeal Center.');
  end loop;
end;
$$;

-- A page opened before this update would write to the old table: ask for a reload.
create or replace function public.teacher_portal_submit_appeal(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.academic__teacher_id();
  raise exception '[PAGE_UPDATED] The Appeal Center was updated. Reload this page, then send your appeal again.';
end;
$$;

create or replace function public.teacher_portal_respond_appeal(p_reference text, p_message text, p_attachment_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.academic__teacher_id();
  raise exception '[PAGE_UPDATED] The Appeal Center was updated. Reload this page, then send your reply again.';
end;
$$;

-- ---------------------------------------------------------------------
-- Rate limits (per account; reads are never counted) and grants
-- ---------------------------------------------------------------------
insert into app_private.api_rate_rules(rule, path_like, user_max, anon_max, window_seconds) values
  ('teacher-appeal-submit',  '/rpc/teacher_portal_send_my_appeal', 15, 5, 3600),
  ('teacher-appeal-actions', '/rpc/teacher_portal_%appeal%',      120, 5, 600)
on conflict (rule) do update
  set path_like = excluded.path_like, user_max = excluded.user_max, anon_max = excluded.anon_max, window_seconds = excluded.window_seconds;

revoke all on function public.appeal__notify_students(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.appeal__folder_uploadable(text) from public, anon, authenticated;
revoke all on function public.academic__portal_note_json(uuid) from public, anon, authenticated;
revoke all on function public.appeal__teacher_json(uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.appeal__own_json(uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.teacher_portal_student_appeals(jsonb) from public, anon, authenticated;
revoke all on function public.teacher_portal_student_appeal(text) from public, anon, authenticated;
revoke all on function public.teacher_portal_student_appeal_action(jsonb) from public, anon, authenticated;
revoke all on function public.teacher_portal_my_appeal_options() from public, anon, authenticated;
revoke all on function public.teacher_portal_send_my_appeal(jsonb) from public, anon, authenticated;
revoke all on function public.teacher_portal_my_appeals() from public, anon, authenticated;
revoke all on function public.teacher_portal_my_appeal(text) from public, anon, authenticated;
revoke all on function public.teacher_portal_reply_my_appeal(text, text, text) from public, anon, authenticated;
revoke all on function public.teacher_portal_reopen_my_appeal(text, text) from public, anon, authenticated;
revoke all on function public.teacher_portal_appeal_file(uuid, uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.teacher_portal_submit_appeal(jsonb) from public, anon, authenticated;
revoke all on function public.teacher_portal_respond_appeal(text, text, text) from public, anon, authenticated;

-- Storage RLS runs this one as the signed-in user; it only answers yes or no.
grant execute on function public.appeal__folder_uploadable(text) to authenticated;

grant execute on function public.teacher_portal_student_appeals(jsonb) to authenticated, service_role;
grant execute on function public.teacher_portal_student_appeal(text) to authenticated, service_role;
grant execute on function public.teacher_portal_student_appeal_action(jsonb) to authenticated, service_role;
grant execute on function public.teacher_portal_my_appeal_options() to authenticated, service_role;
grant execute on function public.teacher_portal_send_my_appeal(jsonb) to authenticated, service_role;
grant execute on function public.teacher_portal_my_appeals() to authenticated, service_role;
grant execute on function public.teacher_portal_my_appeal(text) to authenticated, service_role;
grant execute on function public.teacher_portal_reply_my_appeal(text, text, text) to authenticated, service_role;
grant execute on function public.teacher_portal_reopen_my_appeal(text, text) to authenticated, service_role;
grant execute on function public.teacher_portal_appeal_file(uuid, uuid, text, text, text) to authenticated, service_role;
grant execute on function public.teacher_portal_submit_appeal(jsonb) to authenticated, service_role;
grant execute on function public.teacher_portal_respond_appeal(text, text, text) to authenticated, service_role;
