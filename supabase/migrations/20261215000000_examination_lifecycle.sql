-- Secure exam authoring, review, student attempts, grading and result release.
-- Apply after 20261213000000_academic_class_provisioning.sql.

do $$
begin
  if to_regclass('public.academic_classes') is null
     or to_regclass('public.academic_enrollments') is null
     or to_regclass('public.academic_assignments') is null
     or to_regclass('public.academic_audit_events') is null
     or to_regprocedure('public.academic__teacher_id()') is null
     or to_regprocedure('public.academic__student_id()') is null
     or to_regprocedure('public.academic__eligible_student(uuid,text)') is null
     or to_regprocedure('public.admin__me()') is null
     or to_regprocedure('public.admin__log(text,text,text,text)') is null then
    raise exception 'Apply the identity, Central Management, academic provisioning and masterlist migrations first.';
  end if;
end;
$$;

create table if not exists public.academic_exams (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.academic_classes(id) on update cascade on delete restrict,
  teacher_id text not null references public.teacher_masterlist(employee_id) on update cascade on delete restrict,
  status text not null default 'draft' check (status in ('draft', 'pending', 'returned', 'approved', 'published', 'archived')),
  requires_approval boolean not null default false,
  document jsonb not null,
  version integer not null default 1 check (version > 0),
  review_note text,
  submitted_at timestamptz,
  decided_at timestamptz,
  reviewed_by text,
  results_released_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists academic_exams_teacher_idx on public.academic_exams(teacher_id, updated_at desc);
create index if not exists academic_exams_class_status_idx on public.academic_exams(class_id, status);

create table if not exists public.academic_exam_attempts (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.academic_exams(id) on update cascade on delete restrict,
  student_id text not null references public.student_masterlist(student_id) on update cascade on delete restrict,
  attempt_no integer not null check (attempt_no > 0),
  status text not null default 'in-progress' check (status in ('in-progress', 'submitted')),
  reason text check (reason is null or reason in ('manual', 'timeout')),
  started_at timestamptz not null default now(),
  ends_at timestamptz not null,
  submitted_at timestamptz,
  answers jsonb not null default '{}'::jsonb check (jsonb_typeof(answers) = 'object'),
  flags jsonb not null default '{}'::jsonb check (jsonb_typeof(flags) = 'object'),
  versions jsonb not null default '{}'::jsonb check (jsonb_typeof(versions) = 'object'),
  saved_at_by_question jsonb not null default '{}'::jsonb check (jsonb_typeof(saved_at_by_question) = 'object'),
  revision integer not null default 0 check (revision >= 0),
  auto_scores jsonb not null default '{}'::jsonb check (jsonb_typeof(auto_scores) = 'object'),
  manual_scores jsonb not null default '{}'::jsonb check (jsonb_typeof(manual_scores) = 'object'),
  grade_status text not null default 'needs-grading' check (grade_status in ('needs-grading', 'ready', 'draft', 'final')),
  grade_feedback text not null default '',
  grade_version integer not null default 1 check (grade_version > 0),
  grade_history jsonb not null default '[]'::jsonb check (jsonb_typeof(grade_history) = 'array'),
  released_at timestamptz,
  unique (exam_id, student_id, attempt_no),
  check ((status = 'in-progress' and submitted_at is null and reason is null)
      or (status = 'submitted' and submitted_at is not null and reason is not null))
);
create unique index if not exists academic_exam_attempts_one_open_uidx
  on public.academic_exam_attempts(exam_id, student_id) where status = 'in-progress';
create index if not exists academic_exam_attempts_student_idx
  on public.academic_exam_attempts(student_id, exam_id, attempt_no desc);
create index if not exists academic_exam_attempts_exam_idx
  on public.academic_exam_attempts(exam_id, status);

create table if not exists public.academic_exam_idempotency (
  portal text not null check (portal in ('student', 'teacher')),
  actor_id text not null,
  idempotency_key text not null check (length(idempotency_key) between 8 and 100),
  operation text not null,
  request_hash text not null,
  response jsonb not null,
  created_at timestamptz not null default now(),
  primary key (portal, actor_id, idempotency_key)
);

alter table public.academic_exams enable row level security;
alter table public.academic_exam_attempts enable row level security;
alter table public.academic_exam_idempotency enable row level security;
revoke all on public.academic_exams, public.academic_exam_attempts, public.academic_exam_idempotency
  from public, anon, authenticated, service_role;

create or replace function public.academic_exam__questions(p_document jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_agg(q.question || jsonb_build_object('sectionTitle', coalesce(s.section->>'title', ''))
                            order by s.section_index, q.question_index), '[]'::jsonb)
    from jsonb_array_elements(case when jsonb_typeof(p_document->'sections') = 'array'
                                  then p_document->'sections' else '[]'::jsonb end)
         with ordinality as s(section, section_index)
    cross join lateral jsonb_array_elements(case when jsonb_typeof(s.section->'questions') = 'array'
                                                  then s.section->'questions' else '[]'::jsonb end)
         with ordinality as q(question, question_index)
   where jsonb_typeof(q.question) = 'object'
    ;
$$;

create or replace function public.academic_exam__student_questions(p_document jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_result jsonb := '[]'::jsonb;
  v_question jsonb;
  v_safe jsonb;
  v_type text;
  v_prompt jsonb;
  v_option jsonb;
  v_options jsonb;
begin
  for v_question in
    select value from jsonb_array_elements(public.academic_exam__questions(p_document))
  loop
    v_type := case when v_question->>'type' = 'math' then 'equation' else v_question->>'type' end;
    v_prompt := jsonb_build_array(jsonb_build_object('t', 'text', 'v', coalesce(v_question->>'prompt', '')));
    v_safe := jsonb_build_object(
      'id', v_question->'id',
      'type', v_type,
      'points', v_question->'points',
      'prompt', v_prompt
    );
    if jsonb_typeof(v_question->'options') = 'array' then
      v_options := '[]'::jsonb;
      for v_option in select value from jsonb_array_elements(v_question->'options')
      loop
        if jsonb_typeof(v_option) = 'object' then
          v_options := v_options || jsonb_build_array(jsonb_build_object(
            'id', v_option->'id',
            'label', v_option->'label'
          ));
        end if;
      end loop;
      v_safe := v_safe || jsonb_build_object('options', v_options);
    end if;
    if v_question->>'type' = 'enumeration' then
      v_safe := v_safe || jsonb_build_object('count', coalesce(v_question#>'{answer,count}', '1'::jsonb));
    end if;
    if v_question->>'type' = 'math' then
      v_safe := v_safe || jsonb_build_object('answerUnit', coalesce(v_question#>>'{answer,unit}', ''));
    end if;
    v_result := v_result || jsonb_build_array(v_safe);
  end loop;
  return v_result;
end;
$$;

create or replace function public.academic_exam__teacher_view(p_exam_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_exam record;
  v_questions jsonb;
begin
  select e.*, a.subject_code, a.subject_name, a.section, a.program, a.year_level,
         a.academic_year, a.semester
    into v_exam
    from public.academic_exams e
    join public.academic_classes c on c.id = e.class_id
    join public.academic_assignments a on a.id = c.assignment_id
   where e.id = p_exam_id and e.teacher_id = public.academic__teacher_id();
  if not found then raise exception '[NOT_FOUND] This examination is not assigned to your account.'; end if;
  select public.academic_exam__questions(v_exam.document) into v_questions;
  return v_exam.document || jsonb_build_object(
    'id', v_exam.id, 'classId', v_exam.class_id, 'status', v_exam.status,
    'requiresApproval', v_exam.requires_approval, 'reviewNote', v_exam.review_note,
    'submittedAt', v_exam.submitted_at, 'decidedAt', v_exam.decided_at,
    'updatedAt', v_exam.updated_at, 'version', v_exam.version,
    'resultsReleased', v_exam.results_released_at is not null,
    'questionCount', jsonb_array_length(v_questions),
    'totalPoints', coalesce((select sum(case when coalesce(item.value->>'points', '') ~ '^[0-9]{1,4}([.][0-9]{1,2})?$'
                                             then (item.value->>'points')::numeric else 0 end)
                               from jsonb_array_elements(v_questions) as item(value)), 0),
    'subjectCode', v_exam.subject_code, 'subjectTitle', v_exam.subject_name,
    'section', v_exam.section, 'program', v_exam.program, 'yearLevel', v_exam.year_level,
    'academicYear', v_exam.academic_year, 'semester', v_exam.semester,
    'kind', case when v_exam.document->>'type' in ('Quiz', 'Practice Test') then 'quiz' else 'formal' end,
    'practice', v_exam.document->>'type' = 'Practice Test',
    'codeCount', 0, 'uploadCount', 0,
    'submissionCount', (select count(*) from public.academic_exam_attempts x where x.exam_id = v_exam.id and x.status = 'submitted'),
    'classArchived', (select c.status = 'closed' from public.academic_classes c where c.id = v_exam.class_id)
  );
end;
$$;

create or replace function public.academic_exam__teacher_summary(p_exam_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_exam record;
  v_questions jsonb;
begin
  select e.*, a.subject_code, a.subject_name, a.section, a.program, a.year_level,
         a.academic_year, a.semester
    into v_exam
    from public.academic_exams e
    join public.academic_classes c on c.id = e.class_id
    join public.academic_assignments a on a.id = c.assignment_id
   where e.id = p_exam_id and e.teacher_id = public.academic__teacher_id();
  if not found then raise exception '[NOT_FOUND] This examination is not assigned to your account.'; end if;
  select public.academic_exam__questions(v_exam.document) into v_questions;
  return jsonb_build_object(
    'id', v_exam.id, 'classId', v_exam.class_id,
    'title', v_exam.document->'title', 'type', v_exam.document->'type',
    'examType', v_exam.document->'examType', 'status', v_exam.status,
    'requiresApproval', v_exam.requires_approval, 'reviewNote', v_exam.review_note,
    'section', v_exam.section, 'subjectCode', v_exam.subject_code,
    'subjectTitle', v_exam.subject_name, 'subjectId', v_exam.subject_code,
    'availableAt', v_exam.document->'availableAt', 'deadline', v_exam.document->'deadline',
    'durationMinutes', v_exam.document->'durationMinutes',
    'attemptsAllowed', v_exam.document->'attemptsAllowed',
    'questionCount', jsonb_array_length(v_questions),
    'totalPoints', coalesce((select sum(case when coalesce(item.value->>'points', '') ~ '^[0-9]{1,4}([.][0-9]{1,2})?$'
                                             then (item.value->>'points')::numeric else 0 end)
                               from jsonb_array_elements(v_questions) as item(value)), 0),
    'submittedAt', v_exam.submitted_at, 'decidedAt', v_exam.decided_at,
    'updatedAt', v_exam.updated_at, 'version', v_exam.version,
    'resultsReleased', v_exam.results_released_at is not null,
    'demoShared', false, 'classArchived', (select c.status = 'closed' from public.academic_classes c where c.id = v_exam.class_id),
    'kind', case when v_exam.document->>'type' in ('Quiz', 'Practice Test') then 'quiz' else 'formal' end,
    'practice', v_exam.document->>'type' = 'Practice Test',
    'codeRequired', coalesce((v_exam.document->>'codeRequired')::boolean, false),
    'submissionCount', (select count(*) from public.academic_exam_attempts x where x.exam_id = v_exam.id and x.status = 'submitted')
  );
end;
$$;

create or replace function public.academic_exam__student_view(p_exam_id uuid, p_student_id text, p_details boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_exam record;
  v_active public.academic_exam_attempts;
  v_last public.academic_exam_attempts;
  v_used integer;
  v_now timestamptz := clock_timestamp();
  v_open boolean;
  v_status text;
  v_block jsonb;
  v_result jsonb;
  v_output jsonb;
  v_questions jsonb;
begin
  select e.*, a.subject_code, a.subject_name, a.section, a.program, a.year_level,
         a.academic_year, a.semester,
         concat_ws(' ', t.honorific, t.first_name, t.last_name) as teacher_name,
         c.status as class_status, a.status as assignment_status
    into v_exam
    from public.academic_exams e
    join public.academic_classes c on c.id = e.class_id
    join public.academic_assignments a on a.id = c.assignment_id
    join public.teacher_masterlist t on t.employee_id = a.teacher_id
   where e.id = p_exam_id and e.status = 'published'
     and c.status = 'active' and a.status = 'active' and t.status = 'active'
     and exists (select 1 from public.academic_enrollments en
                  where en.class_id = e.class_id and en.student_id = p_student_id and en.status = 'active')
     and public.academic__eligible_student(e.class_id, p_student_id);
  if not found then raise exception '[NOT_FOUND] This published examination is not available to your account.'; end if;

  select count(*) into v_used from public.academic_exam_attempts x
   where x.exam_id = p_exam_id and x.student_id = p_student_id and x.status = 'submitted';
  select * into v_active from public.academic_exam_attempts x
   where x.exam_id = p_exam_id and x.student_id = p_student_id and x.status = 'in-progress'
   order by x.attempt_no desc limit 1;
  select * into v_last from public.academic_exam_attempts x
   where x.exam_id = p_exam_id and x.student_id = p_student_id and x.status = 'submitted'
   order by x.attempt_no desc limit 1;

  v_open := coalesce((v_exam.document->>'availableAt')::timestamptz <= v_now, false)
    and coalesce((v_exam.document->>'deadline')::timestamptz > v_now, false);
  if v_active.id is not null then
    v_status := 'in-progress';
  elsif v_last.released_at is not null then
    v_status := 'released';
  elsif not v_open and coalesce((v_exam.document->>'availableAt')::timestamptz, v_now + interval '1 second') > v_now then
    v_status := 'upcoming';
  elsif v_open and v_used < coalesce((v_exam.document->>'attemptsAllowed')::integer, 1) then
    v_status := 'available';
  elsif v_used > 0 then
    v_status := 'submitted';
  else
    v_status := 'expired';
  end if;

  if v_active.id is not null then
    v_block := null;
  elsif not v_open and coalesce((v_exam.document->>'availableAt')::timestamptz, v_now) > v_now then
    v_block := jsonb_build_object('code', 'NOT_OPEN', 'message', 'This examination is not open yet.');
  elsif not v_open then
    v_block := jsonb_build_object('code', 'CLOSED', 'message', 'The deadline for this examination has passed.');
  elsif v_used >= coalesce((v_exam.document->>'attemptsAllowed')::integer, 1) then
    v_block := jsonb_build_object('code', 'NO_ATTEMPTS_LEFT', 'message', 'You have used all allowed attempts.');
  end if;

  v_result := case when v_last.released_at is not null then jsonb_build_object(
    'score', (select coalesce(sum(coalesce((v_last.manual_scores->>(q.value->>'id'))::numeric,
                                              (v_last.auto_scores->>(q.value->>'id'))::numeric, 0)), 0)
                from jsonb_array_elements(public.academic_exam__questions(v_exam.document)) as q(value)),
    'total', (select coalesce(sum((q.value->>'points')::numeric), 0)
                from jsonb_array_elements(public.academic_exam__questions(v_exam.document)) as q(value)),
    'releasedAt', v_last.released_at
  ) else null end;

  select public.academic_exam__student_questions(v_exam.document) into v_questions;
  v_output := jsonb_build_object(
    'id', v_exam.id, 'classId', v_exam.class_id, 'title', v_exam.document->'title',
    'type', v_exam.document->'type', 'subject', v_exam.subject_name,
    'subjectCode', v_exam.subject_code, 'section', v_exam.section,
    'instructor', nullif(v_exam.teacher_name, ''), 'availableAt', v_exam.document->'availableAt',
    'deadline', v_exam.document->'deadline', 'durationMinutes', v_exam.document->'durationMinutes',
    'questionCount', jsonb_array_length(v_questions),
    'totalPoints', (select coalesce(sum((q.value->>'points')::numeric), 0) from jsonb_array_elements(v_questions) as q(value)),
    'attemptsAllowed', v_exam.document->'attemptsAllowed', 'attemptsUsed', v_used,
    'status', v_status, 'hasSubmission', v_used > 0,
    'activeAttempt', case when v_active.id is null then null else jsonb_build_object('id', v_active.id,
      'startedAt', v_active.started_at, 'endsAt', v_active.ends_at) end,
    'lastSubmittedAt', v_last.submitted_at, 'lastSubmitReason', v_last.reason,
    'verificationRequired', false,
    'tools', coalesce(v_exam.document#>'{settings,tools}', '[]'::jsonb),
    'result', v_result, 'canStart', v_block is null,
    'startBlock', v_block, 'archivedClass', false, 'demo', false
  );
  if p_details then
    v_output := v_output || jsonb_build_object(
      'instructions', to_jsonb(coalesce(v_exam.document->>'instructions', '')),
      'coverage', coalesce(v_exam.document#>'{info,topics}', '[]'::jsonb),
      'questionTypes', (select coalesce(jsonb_agg(distinct q.value->'type'), '[]'::jsonb)
                          from jsonb_array_elements(v_questions) as q(value))
    );
  end if;
  return v_output;
end;
$$;

create or replace function public.academic_exam__attempt_view(p_attempt_id uuid, p_student_id text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_attempt public.academic_exam_attempts;
  v_exam public.academic_exams;
  v_class record;
begin
  select * into v_attempt from public.academic_exam_attempts a
   where a.id = p_attempt_id and a.student_id = p_student_id;
  if not found then raise exception '[NOT_FOUND] This examination attempt was not found.'; end if;
  select * into v_exam from public.academic_exams e where e.id = v_attempt.exam_id;
  select a.subject_code, a.subject_name, a.section, concat_ws(' ', t.honorific, t.first_name, t.last_name) as teacher_name
    into v_class
    from public.academic_classes c
    join public.academic_assignments a on a.id = c.assignment_id
    join public.teacher_masterlist t on t.employee_id = a.teacher_id
   where c.id = v_exam.class_id;
  return jsonb_build_object(
    'id', v_attempt.id, 'examId', v_exam.id, 'classId', v_exam.class_id,
    'title', v_exam.document->'title', 'type', v_exam.document->'type',
    'subject', v_class.subject_name, 'subjectCode', v_class.subject_code,
    'instructor', nullif(v_class.teacher_name, ''),
    'status', v_attempt.status, 'startedAt', v_attempt.started_at, 'endsAt', v_attempt.ends_at,
    'serverNow', clock_timestamp(), 'submittedAt', v_attempt.submitted_at,
    'reason', v_attempt.reason, 'durationMinutes', v_exam.document->'durationMinutes',
    'totalPoints', (select coalesce(sum((q.value->>'points')::numeric), 0)
                      from jsonb_array_elements(public.academic_exam__questions(v_exam.document)) as q(value)),
    'tools', coalesce(v_exam.document#>'{settings,tools}', '[]'::jsonb),
    'formulas', '[]'::jsonb,
    'questions', public.academic_exam__student_questions(v_exam.document),
    'answers', v_attempt.answers, 'flags', v_attempt.flags, 'versions', v_attempt.versions,
    'revision', v_attempt.revision,
    'savedAt', (select max(value::timestamptz) from jsonb_each_text(v_attempt.saved_at_by_question)),
    'demo', false
  );
end;
$$;

create or replace function public.academic_exam__idempotency_get(
  p_portal text, p_actor text, p_key text, p_operation text, p_request jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.academic_exam_idempotency;
  v_hash text := md5(coalesce(p_request, '{}'::jsonb)::text);
begin
  if length(coalesce(p_key, '')) < 8 or length(p_key) > 100 then
    raise exception '[VALIDATION] A valid idempotency key is required.';
  end if;
  perform pg_advisory_xact_lock(hashtext(p_portal || ':' || p_actor || ':' || p_key));
  delete from public.academic_exam_idempotency where created_at < clock_timestamp() - interval '24 hours';
  select * into v_row from public.academic_exam_idempotency
   where portal = p_portal and actor_id = p_actor and idempotency_key = p_key;
  if not found then return null; end if;
  if v_row.operation <> p_operation or v_row.request_hash <> v_hash then
    raise exception '[IDEMPOTENCY_MISMATCH] This request key was already used for a different operation.';
  end if;
  return v_row.response;
end;
$$;

create or replace function public.academic_exam__idempotency_save(
  p_portal text, p_actor text, p_key text, p_operation text, p_request jsonb, p_response jsonb
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.academic_exam_idempotency(portal, actor_id, idempotency_key, operation, request_hash, response)
  values (p_portal, p_actor, p_key, p_operation, md5(coalesce(p_request, '{}'::jsonb)::text), p_response)
  on conflict (portal, actor_id, idempotency_key) do nothing;
$$;

create or replace function public.academic_exam__validate_document(p_document jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_issues jsonb := '[]'::jsonb;
  v_section jsonb;
  v_question jsonb;
  v_type text;
  v_count integer := 0;
  v_duration integer;
  v_attempts integer;
  v_question_id text;
  v_question_ids text[] := array[]::text[];
  v_options jsonb;
  v_answer_items jsonb;
  v_answer_group jsonb;
  v_answer_count integer;
  v_tools jsonb;
  v_tool jsonb;
  v_title text := btrim(coalesce(p_document->>'title', ''));
  v_open timestamptz;
  v_close timestamptz;
begin
  if jsonb_typeof(p_document) is distinct from 'object' then
    return jsonb_build_array(jsonb_build_object('path', 'exam', 'message', 'The examination data is invalid.'));
  end if;
  if length(v_title) < 3 or length(v_title) > 160 then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'title', 'message', 'Enter a title between 3 and 160 characters.'));
  end if;
  if coalesce(p_document->>'type', '') not in ('Quiz', 'Practice Test', 'Prelim Examination', 'Midterm Examination', 'Final Examination', 'Special Examination') then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'type', 'message', 'Choose a valid examination type.'));
  end if;
  if coalesce(p_document->>'examType', '') not in ('mixed', 'mcq', 'tf', 'identification', 'enumeration', 'essay', 'math') then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'examType', 'message', 'Choose a valid examination format.'));
  end if;
  if jsonb_typeof(p_document->'codeRequired') is distinct from 'boolean' then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'codeRequired', 'message', 'Examination-code setting must be true or false.'));
  end if;
  v_tools := p_document#>'{settings,tools}';
  if jsonb_typeof(p_document->'settings') is distinct from 'object'
     or jsonb_typeof(v_tools) is distinct from 'array' then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'settings', 'message', 'Examination settings and allowed tools must be valid.'));
  else
    for v_tool in select value from jsonb_array_elements(v_tools)
    loop
      if jsonb_typeof(v_tool) is distinct from 'string'
         or v_tool #>> '{}' not in ('calculator', 'formulas') then
        v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'settings.tools', 'message', 'Only supported examination tools can be enabled.'));
        exit;
      end if;
    end loop;
  end if;
  v_duration := case when coalesce(p_document->>'durationMinutes', '') ~ '^[0-9]{1,3}$'
                     then (p_document->>'durationMinutes')::integer else null end;
  if v_duration is null or v_duration not between 5 and 300 then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'durationMinutes', 'message', 'Duration must be between 5 and 300 minutes.'));
  end if;
  v_attempts := case when coalesce(p_document->>'attemptsAllowed', '') ~ '^[0-9]{1,3}$'
                     then (p_document->>'attemptsAllowed')::integer else null end;
  if v_attempts is null or v_attempts not between 1 and 5 then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'attemptsAllowed', 'message', 'Attempts must be between 1 and 5.'));
  end if;
  begin
    v_open := nullif(p_document->>'availableAt', '')::timestamptz;
    v_close := nullif(p_document->>'deadline', '')::timestamptz;
  exception when invalid_datetime_format or datetime_field_overflow then
    v_open := null;
    v_close := null;
  end;
  if v_open is null or v_close is null then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'availableAt', 'message', 'Set valid opening and closing times.'));
  elsif v_close <= v_open then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'deadline', 'message', 'The closing time must be after the opening time.'));
  elsif v_duration is null or v_close - v_open < make_interval(mins => v_duration) then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'deadline', 'message', 'The availability window is shorter than the duration.'));
  end if;
  if jsonb_typeof(p_document->'sections') is distinct from 'array' then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'sections', 'message', 'An examination may contain up to 20 sections.'));
  elsif jsonb_array_length(p_document->'sections') > 20 then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'sections', 'message', 'An examination may contain up to 20 sections.'));
  else
    for v_section in select value from jsonb_array_elements(p_document->'sections')
    loop
      if jsonb_typeof(v_section->'questions') is distinct from 'array' then
        v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'questions', 'message', 'Each section must contain a question list.'));
        continue;
      end if;
      for v_question in select value from jsonb_array_elements(v_section->'questions')
      loop
        v_count := v_count + 1;
        v_type := v_question->>'type';
        if v_count > 200 then
          v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'questions', 'message', 'An examination may contain up to 200 questions.'));
          exit;
        end if;
        v_question_id := v_question->>'id';
        if coalesce(v_question->>'id', '') !~ '^[A-Za-z0-9_-]{1,40}$'
           or jsonb_typeof(v_question->'prompt') is distinct from 'string'
           or length(v_question->>'prompt') > 4000
           or length(btrim(coalesce(v_question->>'prompt', ''))) = 0
           or (case when coalesce(v_question->>'points', '') ~ '^[0-9]{1,4}([.][0-9]{1,2})?$'
                    then (v_question->>'points')::numeric <= 0 or (v_question->>'points')::numeric > 1000
                    else true end)
           or coalesce(v_type, '') not in ('mcq', 'tf', 'identification', 'enumeration', 'essay', 'math') then
          v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'questions', 'message', 'Every question needs a valid type, prompt, identifier and positive point value.'));
        elsif array_position(v_question_ids, v_question_id) is not null then
          v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'q:' || v_question_id, 'message', 'Question identifiers must be unique.'));
        else
          v_question_ids := array_append(v_question_ids, v_question_id);
          if v_type = 'mcq' then
            v_options := v_question->'options';
            if jsonb_typeof(v_options) is distinct from 'array' then
              v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'q:' || v_question_id, 'message', 'Multiple-choice questions need at least two choices and one valid answer key.'));
            elsif jsonb_array_length(v_options) < 2 or jsonb_array_length(v_options) > 8
               or jsonb_typeof(v_question->'answer') is distinct from 'string'
               or exists (select 1 from jsonb_array_elements(v_options) o
                           where jsonb_typeof(o) is distinct from 'object'
                              or jsonb_typeof(o->'id') is distinct from 'string'
                              or jsonb_typeof(o->'label') is distinct from 'string'
                              or coalesce(o->>'id', '') !~ '^[A-Za-z0-9_-]{1,40}$'
                              or length(btrim(coalesce(o->>'label', ''))) = 0
                              or length(o->>'label') > 500)
               or exists (select 1 from jsonb_array_elements(v_options) o
                           group by o->>'id' having count(*) > 1)
               or not exists (select 1 from jsonb_array_elements(v_options) o
                               where jsonb_typeof(o) = 'object'
                                 and jsonb_typeof(o->'id') = 'string'
                                 and o->>'id' = v_question->>'answer') then
              v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'q:' || v_question_id, 'message', 'Multiple-choice questions need at least two choices and one valid answer key.'));
            end if;
          elsif v_type = 'tf' and jsonb_typeof(v_question->'answer') is distinct from 'boolean' then
            v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'q:' || v_question_id, 'message', 'True/false questions need an answer key.'));
          elsif v_type = 'identification' then
            v_answer_items := v_question->'answer';
            if jsonb_typeof(v_answer_items) is distinct from 'array' then
              v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'q:' || v_question_id, 'message', 'Identification questions need at least one accepted answer.'));
            elsif jsonb_array_length(v_answer_items) = 0 or jsonb_array_length(v_answer_items) > 10
               or exists (select 1 from jsonb_array_elements(v_answer_items) a
                           where jsonb_typeof(a) is distinct from 'string'
                              or length(btrim(a #>> '{}')) = 0 or length(a #>> '{}') > 200) then
              v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'q:' || v_question_id, 'message', 'Identification questions need at least one accepted answer.'));
            end if;
          elsif v_type = 'enumeration' then
            v_answer_items := v_question#>'{answer,items}';
            v_answer_count := case when coalesce(v_question#>>'{answer,count}', '') ~ '^[0-9]{1,2}$'
                                   then (v_question#>>'{answer,count}')::integer else null end;
            if jsonb_typeof(v_question->'answer') is distinct from 'object'
               or v_answer_count is null or v_answer_count not between 1 and 20
               or jsonb_typeof(v_answer_items) is distinct from 'array' then
              v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'q:' || v_question_id, 'message', 'Enumeration questions need enough accepted answer groups.'));
            elsif jsonb_array_length(v_answer_items) < v_answer_count or jsonb_array_length(v_answer_items) > 30 then
              v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'q:' || v_question_id, 'message', 'Enumeration questions need enough accepted answer groups.'));
            else
              for v_answer_group in select value from jsonb_array_elements(v_answer_items)
              loop
                if jsonb_typeof(v_answer_group) is distinct from 'array' then
                  v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'q:' || v_question_id, 'message', 'Enumeration answer groups must be lists of text.'));
                  exit;
                elsif jsonb_array_length(v_answer_group) = 0 or jsonb_array_length(v_answer_group) > 6 then
                  v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'q:' || v_question_id, 'message', 'Enumeration questions need non-empty accepted answer groups.'));
                  exit;
                elsif exists (select 1 from jsonb_array_elements(v_answer_group) a
                               where jsonb_typeof(a) is distinct from 'string'
                                  or length(btrim(a #>> '{}')) = 0 or length(a #>> '{}') > 200) then
                  v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'q:' || v_question_id, 'message', 'Enumeration answer groups can only contain non-empty text.'));
                  exit;
                end if;
              end loop;
            end if;
          end if;
        end if;
      end loop;
      if jsonb_array_length(coalesce(v_section->'questions', '[]'::jsonb)) = 0 then
        v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'section', 'message', 'Every section needs at least one question.'));
      end if;
    end loop;
    if v_count = 0 then
      v_issues := v_issues || jsonb_build_array(jsonb_build_object('path', 'questions', 'message', 'Add at least one question.'));
    end if;
  end if;
  return v_issues;
end;
$$;

create or replace function public.teacher_list_exams(p_status text default null)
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
    select jsonb_agg(public.academic_exam__teacher_summary(e.id) order by e.updated_at desc)
      from public.academic_exams e
     where e.teacher_id = v_teacher and (p_status is null or e.status = p_status)
  ), '[]'::jsonb);
end;
$$;

create or replace function public.teacher_get_exam(p_exam_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select public.academic_exam__teacher_view(p_exam_id);
$$;

create or replace function public.teacher_save_exam(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_exam public.academic_exams;
  v_class_id uuid;
  v_id uuid;
  v_document jsonb;
  v_issues jsonb;
  v_result jsonb;
  v_request jsonb := coalesce(p, '{}'::jsonb);
  v_replay jsonb;
  v_requires boolean;
begin
  v_replay := public.academic_exam__idempotency_get('teacher', v_teacher, p->>'idempotencyKey', 'saveExam', v_request);
  if v_replay is not null then return v_replay; end if;
  if jsonb_typeof(p) <> 'object' then raise exception '[VALIDATION] Examination data is required.'; end if;
  begin v_class_id := (p->>'classId')::uuid;
  exception when others then raise exception '[VALIDATION] Choose one of your active classes.'; end;
  if not exists (
    select 1 from public.academic_classes c join public.academic_assignments a on a.id = c.assignment_id
     where c.id = v_class_id and c.status = 'active' and a.status = 'active' and a.teacher_id = v_teacher
  ) then raise exception '[NOT_FOUND] This active class is not assigned to your account.'; end if;
  if p ? 'codeRequired' and jsonb_typeof(p->'codeRequired') is distinct from 'boolean' then
    raise exception '[VALIDATION] Examination-code setting must be true or false.';
  end if;
  v_requires := coalesce(p->>'type' in ('Prelim Examination', 'Midterm Examination', 'Final Examination', 'Special Examination'), false);
  v_document := jsonb_build_object(
    'title', left(coalesce(p->>'title', ''), 160),
    'type', p->'type',
    'examType', coalesce(p->'examType', '"mixed"'::jsonb),
    'instructions', left(coalesce(p->>'instructions', ''), 4000),
    'availableAt', coalesce(p->'availableAt', '""'::jsonb),
    'deadline', coalesce(p->'deadline', '""'::jsonb),
    'durationMinutes', p->'durationMinutes',
    'attemptsAllowed', p->'attemptsAllowed',
    'settings', coalesce(p->'settings', '{}'::jsonb),
    'sections', coalesce(p->'sections', '[]'::jsonb),
    'info', coalesce(p->'info', '{}'::jsonb),
    'math', coalesce(p->'math', '{}'::jsonb),
    'codeRequired', coalesce(p->'codeRequired', 'false'::jsonb)
  );
  if pg_column_size(v_document) > 4000000 then raise exception '[VALIDATION] The examination is too large to save.'; end if;
  if p ? 'id' and nullif(p->>'id', '') is not null then
    begin v_id := (p->>'id')::uuid;
    exception when others then raise exception '[VALIDATION] Invalid examination ID.'; end;
    select * into v_exam from public.academic_exams e
     where e.id = v_id and e.teacher_id = v_teacher for update;
    if not found then raise exception '[NOT_FOUND] This examination is not assigned to your account.'; end if;
    if v_exam.status not in ('draft', 'returned') then raise exception '[EXAM_LOCKED] This examination cannot be edited in its current state.'; end if;
    if coalesce((p->>'baseVersion')::integer, -1) <> v_exam.version then
      raise exception '[VERSION_CONFLICT] This examination changed elsewhere. Reload it before saving.';
    end if;
    update public.academic_exams set class_id = v_class_id, document = v_document,
      requires_approval = v_requires, status = 'draft', review_note = null,
      version = version + 1, updated_at = clock_timestamp()
     where id = v_exam.id;
  else
    insert into public.academic_exams(class_id, teacher_id, document, requires_approval)
    values (v_class_id, v_teacher, v_document, v_requires) returning id into v_id;
  end if;
  v_issues := public.academic_exam__validate_document(v_document);
  v_result := jsonb_build_object('exam', public.academic_exam__teacher_view(v_id), 'issues', v_issues);
  perform public.academic_exam__idempotency_save('teacher', v_teacher, p->>'idempotencyKey', 'saveExam', v_request, v_result);
  insert into public.academic_audit_events(actor_portal, actor_id, action, class_id, details)
    values ('teacher', v_teacher, case when p ? 'id' then 'exam.edited' else 'exam.created' end, v_class_id,
      jsonb_build_object('examId', v_id, 'title', v_document->>'title'));
  return v_result;
end;
$$;

create or replace function public.teacher_duplicate_exam(p_exam_id uuid, p_idempotency_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_source public.academic_exams;
  v_id uuid;
  v_doc jsonb;
  v_request jsonb := jsonb_build_object('examId', p_exam_id);
  v_replay jsonb;
begin
  v_replay := public.academic_exam__idempotency_get('teacher', v_teacher, p_idempotency_key, 'duplicateExam', v_request);
  if v_replay is not null then return v_replay; end if;
  select * into v_source from public.academic_exams e where e.id = p_exam_id and e.teacher_id = v_teacher;
  if not found then raise exception '[NOT_FOUND] This examination is not assigned to your account.'; end if;
  if not exists (select 1 from public.academic_classes c join public.academic_assignments a on a.id = c.assignment_id
    where c.id = v_source.class_id and c.status = 'active' and a.status = 'active' and a.teacher_id = v_teacher) then
    raise exception '[NOT_ALLOWED] You need an active class to duplicate this examination.';
  end if;
  v_doc := jsonb_set(v_source.document, '{title}', to_jsonb(left(coalesce(v_source.document->>'title', 'Examination') || ' (copy)', 160)));
  insert into public.academic_exams(class_id, teacher_id, document, requires_approval)
    values (v_source.class_id, v_teacher, v_doc, v_source.requires_approval) returning id into v_id;
  v_replay := public.academic_exam__teacher_view(v_id);
  perform public.academic_exam__idempotency_save('teacher', v_teacher, p_idempotency_key, 'duplicateExam', v_request, v_replay);
  return v_replay;
end;
$$;

create or replace function public.teacher_submit_exam(p_exam_id uuid, p_base_version integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_exam public.academic_exams;
  v_issues jsonb;
begin
  select * into v_exam from public.academic_exams e
   where e.id = p_exam_id and e.teacher_id = v_teacher for update;
  if not found then raise exception '[NOT_FOUND] This examination is not assigned to your account.'; end if;
  if v_exam.status not in ('draft', 'returned') then raise exception '[NOT_ALLOWED] Only drafts and returned examinations can be submitted.'; end if;
  if v_exam.version <> p_base_version then raise exception '[VERSION_CONFLICT] This examination changed elsewhere. Reload it before submitting.'; end if;
  if (v_exam.document->>'availableAt')::timestamptz <= clock_timestamp() then
    raise exception '[INVALID_EXAM] The opening time must be in the future.';
  end if;
  v_issues := public.academic_exam__validate_document(v_exam.document);
  if jsonb_array_length(v_issues) > 0 then raise exception '[INVALID_EXAM] Fix the reported issues before submitting.' using detail = v_issues::text; end if;
  update public.academic_exams set status = case when requires_approval then 'pending' else 'approved' end,
    submitted_at = clock_timestamp(), decided_at = case when requires_approval then null else clock_timestamp() end,
    review_note = null, version = version + 1, updated_at = clock_timestamp()
   where id = p_exam_id;
  insert into public.academic_audit_events(actor_portal, actor_id, action, class_id, details)
    values ('teacher', v_teacher, 'exam.submitted', v_exam.class_id, jsonb_build_object('examId', p_exam_id));
  return public.academic_exam__teacher_view(p_exam_id);
end;
$$;

create or replace function public.teacher_publish_exam(p_exam_id uuid, p_base_version integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_exam public.academic_exams;
begin
  select * into v_exam from public.academic_exams e
   where e.id = p_exam_id and e.teacher_id = v_teacher for update;
  if not found then raise exception '[NOT_FOUND] This examination is not assigned to your account.'; end if;
  if v_exam.version <> p_base_version then raise exception '[VERSION_CONFLICT] This examination changed elsewhere. Reload it before publishing.'; end if;
  if v_exam.status <> 'approved' then raise exception '[APPROVAL_REQUIRED] This examination must be approved before publishing.'; end if;
  if coalesce((v_exam.document->>'codeRequired')::boolean, false) then
    raise exception '[FEATURE_UNAVAILABLE] Live examination-code validation is not part of this migration yet. Disable the code requirement before publishing.';
  end if;
  if (v_exam.document->>'deadline')::timestamptz <= clock_timestamp() then
    raise exception '[VALIDATION] The closing time has passed. Edit a copy with new dates.';
  end if;
  update public.academic_exams set status = 'published', version = version + 1, updated_at = clock_timestamp()
   where id = p_exam_id;
  insert into public.academic_audit_events(actor_portal, actor_id, action, class_id, details)
    values ('teacher', v_teacher, 'exam.published', v_exam.class_id, jsonb_build_object('examId', p_exam_id));
  return public.academic_exam__teacher_view(p_exam_id);
end;
$$;

create or replace function public.teacher_archive_exam(p_exam_id uuid, p_base_version integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_exam public.academic_exams;
begin
  select * into v_exam from public.academic_exams e
   where e.id = p_exam_id and e.teacher_id = v_teacher for update;
  if not found then raise exception '[NOT_FOUND] This examination is not assigned to your account.'; end if;
  if v_exam.version <> p_base_version then raise exception '[VERSION_CONFLICT] This examination changed elsewhere. Reload it before archiving.'; end if;
  if v_exam.status = 'pending' then raise exception '[NOT_ALLOWED] This examination is waiting for review.'; end if;
  if v_exam.status = 'published'
     and (v_exam.document->>'availableAt')::timestamptz <= clock_timestamp()
     and (v_exam.document->>'deadline')::timestamptz > clock_timestamp() then
    raise exception '[EXAM_OPEN] This examination is open to students right now.';
  end if;
  update public.academic_exams set status = 'archived', version = version + 1, updated_at = clock_timestamp()
   where id = p_exam_id;
  insert into public.academic_audit_events(actor_portal, actor_id, action, class_id, details)
    values ('teacher', v_teacher, 'exam.archived', v_exam.class_id, jsonb_build_object('examId', p_exam_id));
  return public.academic_exam__teacher_view(p_exam_id);
end;
$$;

create or replace function public.academic_exam__teacher_view_admin(p_exam_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_exam record;
  v_questions jsonb;
begin
  select e.*, a.subject_code, a.subject_name, a.section, a.program, a.year_level,
         a.academic_year, a.semester, a.teacher_id,
         concat_ws(' ', t.honorific, t.first_name, t.last_name) as teacher_name
    into v_exam
    from public.academic_exams e
    join public.academic_classes c on c.id = e.class_id
    join public.academic_assignments a on a.id = c.assignment_id
    join public.teacher_masterlist t on t.employee_id = a.teacher_id
   where e.id = p_exam_id;
  if not found then raise exception '[NOT_FOUND] This examination was not found.'; end if;
  select public.academic_exam__questions(v_exam.document) into v_questions;
  return v_exam.document || jsonb_build_object(
    'id', v_exam.id, 'classId', v_exam.class_id, 'status', v_exam.status,
    'requiresApproval', v_exam.requires_approval, 'reviewNote', v_exam.review_note,
    'submittedAt', v_exam.submitted_at, 'decidedAt', v_exam.decided_at,
    'updatedAt', v_exam.updated_at, 'version', v_exam.version,
    'teacherId', v_exam.teacher_id, 'teacherName', nullif(v_exam.teacher_name, ''),
    'subjectCode', v_exam.subject_code, 'subjectTitle', v_exam.subject_name,
    'section', v_exam.section, 'program', v_exam.program, 'yearLevel', v_exam.year_level,
    'academicYear', v_exam.academic_year, 'semester', v_exam.semester,
    'questionCount', jsonb_array_length(v_questions),
    'totalPoints', coalesce((select sum((item.value->>'points')::numeric) from jsonb_array_elements(v_questions) as item(value)), 0)
  );
end;
$$;

create or replace function public.admin_list_exam_reviews()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.admin__me();
  return coalesce((
    select jsonb_agg(public.academic_exam__teacher_view_admin(e.id) order by e.submitted_at)
      from public.academic_exams e where e.status = 'pending' and e.requires_approval
  ), '[]'::jsonb);
end;
$$;

create or replace function public.admin_decide_exam(p_exam_id uuid, p_decision text, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin text := public.admin__me();
  v_exam public.academic_exams;
  v_note text := left(btrim(coalesce(p_note, '')), 1000);
begin
  if coalesce(p_decision, '') not in ('approve', 'return') then raise exception '[VALIDATION] Choose approve or return.'; end if;
  if p_decision = 'return' and length(v_note) < 5 then
    raise exception '[VALIDATION] Explain why the examination is being returned (at least 5 characters).';
  end if;
  select * into v_exam from public.academic_exams e
   where e.id = p_exam_id and e.requires_approval for update;
  if not found then raise exception '[NOT_FOUND] This examination is no longer waiting for review.'; end if;
  if v_exam.status <> 'pending' then
    if v_exam.reviewed_by = v_admin
       and v_exam.status = (case when p_decision = 'approve' then 'approved' else 'returned' end)
       and v_exam.review_note is not distinct from (case when p_decision = 'return' then v_note else null end) then
      return public.academic_exam__teacher_view_admin(p_exam_id);
    end if;
    raise exception '[NOT_FOUND] This examination is no longer waiting for review.';
  end if;
  update public.academic_exams set
    status = case when p_decision = 'approve' then 'approved' else 'returned' end,
    review_note = case when p_decision = 'return' then v_note else null end,
    decided_at = clock_timestamp(), reviewed_by = v_admin,
    version = version + 1, updated_at = clock_timestamp()
   where id = p_exam_id;
  perform public.admin__log(v_admin, 'exam.review', v_exam.document->>'title' || ' · ' || p_decision);
  insert into public.academic_audit_events(actor_portal, actor_id, action, class_id, details)
    values ('admin', v_admin, 'exam.reviewed', v_exam.class_id,
      jsonb_build_object('examId', p_exam_id, 'decision', p_decision));
  return public.academic_exam__teacher_view_admin(p_exam_id);
end;
$$;

create or replace function public.academic_exam__auto_scores(p_document jsonb, p_answers jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_result jsonb := '{}'::jsonb;
  v_question jsonb;
  v_answer jsonb;
  v_key jsonb;
  v_id text;
  v_score numeric;
  v_hits integer;
  v_used integer[];
  v_group jsonb;
  v_group_index integer;
  v_variant jsonb;
begin
  for v_question in select value from jsonb_array_elements(public.academic_exam__questions(p_document))
  loop
    v_id := v_question->>'id';
    v_answer := p_answers->v_id;
    v_key := v_question->'answer';
    v_score := null;
    if v_question->>'type' = 'mcq' or v_question->>'type' = 'tf' then
      v_score := case when v_answer = v_key then (v_question->>'points')::numeric else 0 end;
    elsif v_question->>'type' = 'identification' then
      v_score := case when exists (
        select 1 from jsonb_array_elements(coalesce(v_key, '[]'::jsonb)) accepted(value)
         where lower(btrim(accepted.value #>> '{}')) = lower(btrim(coalesce(v_answer #>> '{}', '')))
      ) then (v_question->>'points')::numeric else 0 end;
    elsif v_question->>'type' = 'enumeration' and jsonb_typeof(v_answer) = 'array' then
      v_hits := 0;
      v_used := array[]::integer[];
      for v_variant in select value from jsonb_array_elements(v_answer)
      loop
        for v_group, v_group_index in
          select groups.value, groups.ordinality::integer
            from jsonb_array_elements(coalesce(v_key->'items', '[]'::jsonb))
                 with ordinality as groups(value, ordinality)
        loop
          if array_position(v_used, v_group_index) is null and exists (
            select 1 from jsonb_array_elements_text(v_group) accepted(value)
             where lower(btrim(accepted.value)) = lower(btrim(v_variant #>> '{}'))
          ) then
            v_used := array_append(v_used, v_group_index);
            v_hits := v_hits + 1;
            exit;
          end if;
        end loop;
      end loop;
      v_score := round((v_question->>'points')::numeric * least(v_hits, coalesce((v_key->>'count')::integer, 1)) /
        greatest(1, coalesce((v_key->>'count')::integer, 1)), 1);
    end if;
    if v_score is not null then v_result := v_result || jsonb_build_object(v_id, v_score); end if;
  end loop;
  return v_result;
end;
$$;

create or replace function public.academic_exam__valid_answer(p_question jsonb, p_value jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_type text := p_question->>'type';
  v_text text := p_value #>> '{}';
begin
  if p_value is null or p_value = 'null'::jsonb or p_value = '""'::jsonb then return true; end if;
  if v_type = 'mcq' then
    return jsonb_typeof(p_value) = 'string' and exists (
      select 1 from jsonb_array_elements(coalesce(p_question->'options', '[]'::jsonb)) o where o->>'id' = v_text);
  elsif v_type = 'tf' then
    return jsonb_typeof(p_value) = 'boolean';
  elsif v_type in ('identification', 'math') then
    return jsonb_typeof(p_value) = 'string' and length(v_text) <= 500;
  elsif v_type = 'essay' then
    return jsonb_typeof(p_value) = 'string' and length(v_text) <= 10000;
  elsif v_type = 'enumeration' then
    return jsonb_typeof(p_value) = 'array'
      and jsonb_array_length(p_value) <= greatest(1, coalesce((p_question#>>'{answer,count}')::integer, 1))
      and not exists (select 1 from jsonb_array_elements(p_value) x where jsonb_typeof(x) <> 'string' or length(x #>> '{}') > 200);
  elsif v_type = 'problem' then
    return jsonb_typeof(p_value) = 'object'
      and jsonb_typeof(p_value->'final') in ('string', 'null')
      and jsonb_typeof(p_value->'work') in ('string', 'null')
      and length(coalesce(p_value->>'work', '')) <= 10000;
  end if;
  return false;
end;
$$;

create or replace function public.student_list_exams(p_scope text default 'all')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
  v_scope text := coalesce(p_scope, 'all');
  v_result jsonb := '[]'::jsonb;
  v_exam record;
  v_view jsonb;
  v_status text;
begin
  if v_scope not in ('all', 'upcoming', 'history') then
    raise exception '[VALIDATION] Choose all, upcoming or history examinations.';
  end if;
  for v_exam in
    select e.id from public.academic_exams e
    join public.academic_classes c on c.id = e.class_id
    join public.academic_assignments a on a.id = c.assignment_id
    join public.academic_enrollments en on en.class_id = e.class_id and en.student_id = v_student and en.status = 'active'
    where e.status = 'published' and c.status = 'active' and a.status = 'active'
      and public.academic__eligible_student(e.class_id, v_student)
    order by e.document->>'deadline'
  loop
    v_view := public.academic_exam__student_view(v_exam.id, v_student, false);
    v_status := v_view->>'status';
    if v_scope = 'all'
       or (v_scope = 'upcoming' and v_status in ('upcoming', 'available', 'in-progress'))
       or (v_scope = 'history' and v_status in ('submitted', 'released', 'expired')) then
      v_result := v_result || jsonb_build_array(v_view);
    end if;
  end loop;
  return v_result;
end;
$$;

create or replace function public.student_get_exam(p_exam_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
  v_view jsonb;
  v_exam public.academic_exams;
begin
  v_view := public.academic_exam__student_view(p_exam_id, v_student, true);
  select * into v_exam from public.academic_exams e where e.id = p_exam_id;
  v_view := v_view || jsonb_build_object('id', v_exam.id, 'questions', public.academic_exam__student_questions(v_exam.document));
  return v_view;
end;
$$;

create or replace function public.student_start_exam_attempt(p_exam_id uuid, p_idempotency_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
  v_exam public.academic_exams;
  v_attempt public.academic_exam_attempts;
  v_count integer;
  v_now timestamptz := clock_timestamp();
  v_end timestamptz;
  v_request jsonb := jsonb_build_object('examId', p_exam_id);
  v_replay jsonb;
  v_result jsonb;
begin
  v_replay := public.academic_exam__idempotency_get('student', v_student, p_idempotency_key, 'startAttempt', v_request);
  if v_replay is not null then
    return public.academic_exam__attempt_view((v_replay->>'attemptId')::uuid, v_student);
  end if;
  select e.* into v_exam from public.academic_exams e
   join public.academic_classes c on c.id = e.class_id
   join public.academic_assignments a on a.id = c.assignment_id
   where e.id = p_exam_id and e.status = 'published' and c.status = 'active'
     and a.status = 'active' and public.academic__eligible_student(e.class_id, v_student)
     and exists (select 1 from public.academic_enrollments en
       where en.class_id = e.class_id and en.student_id = v_student and en.status = 'active')
   for update of e;
  if not found then raise exception '[NOT_FOUND] This examination is not available to your account.'; end if;
  select * into v_attempt from public.academic_exam_attempts x
   where x.exam_id = p_exam_id and x.student_id = v_student and x.status = 'in-progress'
   order by x.attempt_no desc limit 1 for update;
  if v_attempt.id is not null then
    v_result := jsonb_build_object('attemptId', v_attempt.id);
    perform public.academic_exam__idempotency_save('student', v_student, p_idempotency_key, 'startAttempt', v_request, v_result);
    return public.academic_exam__attempt_view(v_attempt.id, v_student);
  end if;
  if (v_exam.document->>'availableAt')::timestamptz > v_now then raise exception '[NOT_OPEN] This examination is not open yet.'; end if;
  if (v_exam.document->>'deadline')::timestamptz <= v_now then raise exception '[CLOSED] The deadline for this examination has passed.'; end if;
  select count(*) into v_count from public.academic_exam_attempts x
   where x.exam_id = p_exam_id and x.student_id = v_student and x.status = 'submitted';
  if v_count >= (v_exam.document->>'attemptsAllowed')::integer then raise exception '[NO_ATTEMPTS_LEFT] You have used all allowed attempts.'; end if;
  v_end := least(v_now + make_interval(mins => (v_exam.document->>'durationMinutes')::integer),
                 (v_exam.document->>'deadline')::timestamptz);
  insert into public.academic_exam_attempts(exam_id, student_id, attempt_no, ends_at)
  values (p_exam_id, v_student, v_count + 1, v_end) returning * into v_attempt;
  insert into public.academic_audit_events(actor_portal, actor_id, action, class_id, student_id, details)
    values ('student', v_student, 'exam.started', v_exam.class_id, v_student, jsonb_build_object('examId', p_exam_id));
  v_result := jsonb_build_object('attemptId', v_attempt.id);
  perform public.academic_exam__idempotency_save('student', v_student, p_idempotency_key, 'startAttempt', v_request, v_result);
  return public.academic_exam__attempt_view(v_attempt.id, v_student);
end;
$$;

create or replace function public.student_get_exam_attempt(p_attempt_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return public.academic_exam__attempt_view(p_attempt_id, public.academic__student_id());
end;
$$;

create or replace function public.student_get_exam_attempt_status(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
  v_attempt public.academic_exam_attempts;
  v_exam public.academic_exams;
begin
  select * into v_attempt from public.academic_exam_attempts a
   where a.id = p_attempt_id and a.student_id = v_student for update;
  if not found then raise exception '[NOT_FOUND] This examination attempt was not found.'; end if;
  select * into v_exam from public.academic_exams e where e.id = v_attempt.exam_id;
  if v_attempt.status = 'in-progress' and clock_timestamp() >= v_attempt.ends_at then
    update public.academic_exam_attempts set status = 'submitted', reason = 'timeout',
      submitted_at = ends_at, auto_scores = public.academic_exam__auto_scores(v_exam.document, answers),
      grade_status = public.academic_exam__grading_status(
        v_exam.document,
        public.academic_exam__auto_scores(v_exam.document, answers),
        manual_scores
      )
     where id = p_attempt_id returning * into v_attempt;
  end if;
  return jsonb_build_object('attemptId', v_attempt.id, 'status', v_attempt.status,
    'submittedAt', v_attempt.submitted_at, 'reason', v_attempt.reason,
    'endsAt', v_attempt.ends_at, 'serverNow', clock_timestamp(), 'revision', v_attempt.revision);
end;
$$;

create or replace function public.academic_exam__grading_status(p_document jsonb, p_auto jsonb, p_manual jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when exists (
      select 1 from jsonb_array_elements(public.academic_exam__questions(p_document)) q(value)
       where coalesce((p_manual->>(q.value->>'id'))::numeric, (p_auto->>(q.value->>'id'))::numeric) is null
    ) then 'needs-grading'
    when p_manual <> '{}'::jsonb then 'draft'
    else 'ready'
  end;
$$;

create or replace function public.student_save_exam_answers(p_attempt_id uuid, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
  v_attempt public.academic_exam_attempts;
  v_exam public.academic_exams;
  v_pair record;
  v_question jsonb;
  v_qid text;
  v_value jsonb;
  v_current integer;
  v_base integer;
  v_answers jsonb;
  v_flags jsonb;
  v_versions jsonb;
  v_saved jsonb;
  v_conflicts jsonb := '[]'::jsonb;
  v_applied jsonb := '[]'::jsonb;
  v_result jsonb;
  v_replay jsonb;
  v_now timestamptz := clock_timestamp();
  v_request jsonb := jsonb_build_object('attemptId', p_attempt_id, 'payload', p_payload);
begin
  v_replay := public.academic_exam__idempotency_get('student', v_student, p_payload->>'idempotencyKey', 'saveAnswers', v_request);
  if v_replay is not null then return v_replay; end if;
  if jsonb_typeof(p_payload->'answers') not in ('object', 'null') or
     jsonb_typeof(p_payload->'flags') not in ('object', 'null') then
    raise exception '[VALIDATION] Answers and review flags must be objects.';
  end if;
  select * into v_attempt from public.academic_exam_attempts a
   where a.id = p_attempt_id and a.student_id = v_student for update;
  if not found then raise exception '[NOT_FOUND] This examination attempt was not found.'; end if;
  select * into v_exam from public.academic_exams e where e.id = v_attempt.exam_id;
  if v_attempt.status <> 'in-progress' or v_now >= v_attempt.ends_at then
    raise exception '[ATTEMPT_CLOSED] This attempt is closed. Your saved answers were submitted.';
  end if;
  v_answers := v_attempt.answers;
  v_flags := v_attempt.flags;
  v_versions := v_attempt.versions;
  v_saved := v_attempt.saved_at_by_question;
  for v_pair in select key, value from jsonb_each(coalesce(p_payload->'answers', '{}'::jsonb))
  loop
    v_qid := v_pair.key;
    if not (v_pair.value ? 'value') then raise exception '[VALIDATION] An answer value is missing.'; end if;
    select value into v_question
      from jsonb_array_elements(public.academic_exam__questions(v_exam.document))
     where value->>'id' = v_qid;
    if v_question is null then raise exception '[VALIDATION] An answer references an unknown question.'; end if;
    v_value := v_pair.value->'value';
    if not public.academic_exam__valid_answer(v_question, v_value) then
      raise exception '[VALIDATION] The answer for question % has an invalid shape.', v_qid;
    end if;
    v_current := coalesce((v_attempt.versions->>v_qid)::integer, 0);
    v_base := case when coalesce(v_pair.value->>'baseVersion', '') ~ '^[0-9]+$'
                   then (v_pair.value->>'baseVersion')::integer else -1 end;
    if v_base <> v_current then
      v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object(
        'questionId', v_qid, 'serverValue', v_attempt.answers->v_qid,
        'serverVersion', v_current, 'serverSavedAt', v_attempt.saved_at_by_question->v_qid
      ));
    else
      v_answers := jsonb_set(v_answers, array[v_qid], v_value, true);
      v_versions := jsonb_set(v_versions, array[v_qid], to_jsonb(v_current + 1), true);
      v_saved := jsonb_set(v_saved, array[v_qid], to_jsonb(v_now), true);
      v_applied := v_applied || jsonb_build_array(v_qid);
    end if;
  end loop;
  for v_pair in select key, value from jsonb_each(coalesce(p_payload->'flags', '{}'::jsonb))
  loop
    if jsonb_typeof(v_pair.value) <> 'boolean' then raise exception '[VALIDATION] Review flags must be true or false.'; end if;
    if exists (select 1 from jsonb_array_elements(public.academic_exam__questions(v_exam.document)) q(value)
                where q.value->>'id' = v_pair.key) then
      if (v_pair.value #>> '{}')::boolean then
        v_flags := jsonb_set(v_flags, array[v_pair.key], 'true'::jsonb, true);
      else
        v_flags := v_flags - v_pair.key;
      end if;
    end if;
  end loop;
  update public.academic_exam_attempts set answers = v_answers, flags = v_flags,
    versions = v_versions, saved_at_by_question = v_saved,
    revision = revision + case when jsonb_array_length(v_applied) > 0 or p_payload ? 'flags' then 1 else 0 end
   where id = p_attempt_id returning * into v_attempt;
  v_result := jsonb_build_object(
    'savedAt', v_now, 'endsAt', v_attempt.ends_at, 'serverNow', clock_timestamp(),
    'revision', v_attempt.revision, 'versions', v_attempt.versions,
    'conflicts', v_conflicts, 'applied', v_applied
  );
  perform public.academic_exam__idempotency_save('student', v_student, p_payload->>'idempotencyKey', 'saveAnswers', v_request, v_result);
  return v_result;
end;
$$;

create or replace function public.student_submit_exam_attempt(p_attempt_id uuid, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
  v_attempt public.academic_exam_attempts;
  v_exam public.academic_exams;
  v_pair record;
  v_question jsonb;
  v_qid text;
  v_value jsonb;
  v_current integer;
  v_base integer;
  v_answers jsonb;
  v_flags jsonb;
  v_versions jsonb;
  v_saved jsonb;
  v_conflicts jsonb := '[]'::jsonb;
  v_not_received jsonb := '[]'::jsonb;
  v_reason text;
  v_auto jsonb;
  v_result jsonb;
  v_replay jsonb;
  v_now timestamptz := clock_timestamp();
  v_request jsonb := jsonb_build_object('attemptId', p_attempt_id, 'payload', p_payload);
begin
  v_replay := public.academic_exam__idempotency_get('student', v_student, p_payload->>'idempotencyKey', 'submitAttempt', v_request);
  if v_replay is not null then return v_replay; end if;
  select * into v_attempt from public.academic_exam_attempts a
   where a.id = p_attempt_id and a.student_id = v_student for update;
  if not found then raise exception '[NOT_FOUND] This examination attempt was not found.'; end if;
  select * into v_exam from public.academic_exams e where e.id = v_attempt.exam_id;
  if v_attempt.status = 'submitted' then
    v_result := jsonb_build_object('submittedAt', v_attempt.submitted_at, 'reason', v_attempt.reason,
      'examId', v_exam.id, 'classId', v_exam.class_id, 'notReceived', '[]'::jsonb);
    perform public.academic_exam__idempotency_save('student', v_student, p_payload->>'idempotencyKey', 'submitAttempt', v_request, v_result);
    return v_result;
  end if;
  if jsonb_typeof(p_payload->'answers') not in ('object', 'null') or
     jsonb_typeof(p_payload->'flags') not in ('object', 'null') then
    raise exception '[VALIDATION] Answers and review flags must be objects.';
  end if;
  v_reason := case when p_payload->>'reason' = 'timeout' or v_now >= v_attempt.ends_at then 'timeout' else 'manual' end;
  v_answers := v_attempt.answers;
  v_flags := v_attempt.flags;
  v_versions := v_attempt.versions;
  v_saved := v_attempt.saved_at_by_question;
  for v_pair in select key, value from jsonb_each(coalesce(p_payload->'answers', '{}'::jsonb))
  loop
    v_qid := v_pair.key;
    if not (v_pair.value ? 'value') then raise exception '[VALIDATION] An answer value is missing.'; end if;
    select value into v_question from jsonb_array_elements(public.academic_exam__questions(v_exam.document))
     where value->>'id' = v_qid;
    if v_question is null then raise exception '[VALIDATION] An answer references an unknown question.'; end if;
    v_value := v_pair.value->'value';
    if not public.academic_exam__valid_answer(v_question, v_value) then
      raise exception '[VALIDATION] The answer for question % has an invalid shape.', v_qid;
    end if;
    v_current := coalesce((v_attempt.versions->>v_qid)::integer, 0);
    v_base := case when coalesce(v_pair.value->>'baseVersion', '') ~ '^[0-9]+$'
                   then (v_pair.value->>'baseVersion')::integer else -1 end;
    if v_base <> v_current then
      v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object(
        'questionId', v_qid, 'serverValue', v_attempt.answers->v_qid,
        'serverVersion', v_current, 'serverSavedAt', v_attempt.saved_at_by_question->v_qid
      ));
      v_not_received := v_not_received || jsonb_build_array(v_qid);
    else
      v_answers := jsonb_set(v_answers, array[v_qid], v_value, true);
      v_versions := jsonb_set(v_versions, array[v_qid], to_jsonb(v_current + 1), true);
      v_saved := jsonb_set(v_saved, array[v_qid], to_jsonb(v_now), true);
    end if;
  end loop;
  if v_reason = 'manual' and jsonb_array_length(v_conflicts) > 0 then
    raise exception '[ANSWER_CONFLICT] Some answers changed in another tab or device. Resolve them before submitting.'
      using detail = jsonb_build_object('conflicts', v_conflicts)::text;
  end if;
  for v_pair in select key, value from jsonb_each(coalesce(p_payload->'flags', '{}'::jsonb))
  loop
    if jsonb_typeof(v_pair.value) <> 'boolean' then raise exception '[VALIDATION] Review flags must be true or false.'; end if;
    if (v_pair.value #>> '{}')::boolean then v_flags := jsonb_set(v_flags, array[v_pair.key], 'true'::jsonb, true);
    else v_flags := v_flags - v_pair.key; end if;
  end loop;
  v_auto := public.academic_exam__auto_scores(v_exam.document, v_answers);
  update public.academic_exam_attempts set status = 'submitted', reason = v_reason,
    submitted_at = case when v_reason = 'timeout' then ends_at else v_now end,
    answers = v_answers, flags = v_flags, versions = v_versions, saved_at_by_question = v_saved,
    auto_scores = v_auto, grade_status = public.academic_exam__grading_status(v_exam.document, v_auto, manual_scores)
   where id = p_attempt_id returning * into v_attempt;
  insert into public.academic_audit_events(actor_portal, actor_id, action, class_id, student_id, details)
    values ('student', v_student, 'exam.submitted', v_exam.class_id, v_student,
      jsonb_build_object('examId', v_exam.id, 'attemptId', v_attempt.id, 'reason', v_reason));
  v_result := jsonb_build_object('submittedAt', v_attempt.submitted_at, 'reason', v_attempt.reason,
    'examId', v_exam.id, 'classId', v_exam.class_id, 'notReceived', v_not_received);
  perform public.academic_exam__idempotency_save('student', v_student, p_payload->>'idempotencyKey', 'submitAttempt', v_request, v_result);
  return v_result;
end;
$$;

create or replace function public.academic_exam__score(p_document jsonb, p_auto jsonb, p_manual jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'score', coalesce(sum(coalesce((p_manual->>(q.value->>'id'))::numeric,
                                    (p_auto->>(q.value->>'id'))::numeric, 0)), 0),
    'pending', count(*) filter (
      where coalesce((p_manual->>(q.value->>'id'))::numeric, (p_auto->>(q.value->>'id'))::numeric) is null
    )
  )
    from jsonb_array_elements(public.academic_exam__questions(p_document)) as q(value);
$$;

create or replace function public.academic_exam__submission_view(p_submission_id uuid, p_teacher_id text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_attempt public.academic_exam_attempts;
  v_exam public.academic_exams;
  v_student record;
  v_question jsonb;
  v_items jsonb := '[]'::jsonb;
  v_score jsonb;
begin
  select x.* into v_attempt from public.academic_exam_attempts x where x.id = p_submission_id;
  if not found then raise exception '[NOT_FOUND] This submission was not found.'; end if;
  select e.* into v_exam from public.academic_exams e
   where e.id = v_attempt.exam_id and e.teacher_id = p_teacher_id;
  if not found then raise exception '[NOT_FOUND] This submission is not assigned to your account.'; end if;
  select s.student_id, concat_ws(' ', s.first_name, s.last_name) as full_name, s.section
    into v_student from public.student_masterlist s where s.student_id = v_attempt.student_id;
  for v_question in select value from jsonb_array_elements(public.academic_exam__questions(v_exam.document))
  loop
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'id', v_question->'id', 'section', v_question->'sectionTitle', 'type', v_question->'type',
      'prompt', v_question->'prompt', 'points', v_question->'points',
      'options', v_question->'options', 'key', v_question->'answer',
      'guide', coalesce(v_question->'guide', '""'::jsonb),
      'response', v_attempt.answers->(v_question->>'id'),
      'auto', v_attempt.auto_scores->(v_question->>'id'),
      'manual', v_attempt.manual_scores->(v_question->>'id'),
      'awarded', coalesce(v_attempt.manual_scores->(v_question->>'id'), v_attempt.auto_scores->(v_question->>'id'))
    ));
  end loop;
  v_score := public.academic_exam__score(v_exam.document, v_attempt.auto_scores, v_attempt.manual_scores);
  return jsonb_build_object(
    'id', v_attempt.id, 'exam', public.academic_exam__teacher_view(v_exam.id),
    'student', jsonb_build_object('studentNo', v_student.student_id, 'fullName', v_student.full_name, 'section', v_student.section),
    'submittedAt', v_attempt.submitted_at, 'attemptNo', v_attempt.attempt_no,
    'status', v_attempt.grade_status, 'released', v_attempt.released_at is not null,
    'version', v_attempt.grade_version, 'feedback', v_attempt.grade_feedback,
    'items', v_items, 'score', (v_score->>'score')::numeric,
    'pending', (v_score->>'pending')::integer,
    'total', (select coalesce(sum((q.value->>'points')::numeric), 0)
                from jsonb_array_elements(public.academic_exam__questions(v_exam.document)) as q(value)),
    'history', v_attempt.grade_history
  );
end;
$$;

create or replace function public.teacher_list_exam_submissions(p_exam_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_exam public.academic_exams;
  v_row record;
  v_rows jsonb := '[]'::jsonb;
  v_score jsonb;
  v_total numeric;
  v_enrolled integer := 0;
  v_submitted integer := 0;
  v_missing integer := 0;
  v_needs integer := 0;
  v_final integer := 0;
  v_graded integer := 0;
  v_percent_total numeric := 0;
  v_released boolean;
  v_timeout record;
  v_auto jsonb;
begin
  select * into v_exam from public.academic_exams e where e.id = p_exam_id and e.teacher_id = v_teacher;
  if not found then raise exception '[NOT_FOUND] This examination is not assigned to your account.'; end if;
  for v_timeout in
    select x.id, x.student_id, x.answers, x.manual_scores
      from public.academic_exam_attempts x
     where x.exam_id = p_exam_id and x.status = 'in-progress' and x.ends_at <= clock_timestamp()
     for update
  loop
    v_auto := public.academic_exam__auto_scores(v_exam.document, v_timeout.answers);
    update public.academic_exam_attempts set status = 'submitted', reason = 'timeout',
      submitted_at = ends_at, auto_scores = v_auto,
      grade_status = public.academic_exam__grading_status(v_exam.document, v_auto, v_timeout.manual_scores)
     where id = v_timeout.id;
    insert into public.academic_audit_events(actor_portal, actor_id, action, class_id, student_id, details)
      values ('student', v_timeout.student_id, 'exam.submitted', v_exam.class_id, v_timeout.student_id,
        jsonb_build_object('examId', p_exam_id, 'attemptId', v_timeout.id, 'reason', 'timeout'));
  end loop;
  select coalesce(sum((q.value->>'points')::numeric), 0)
    into v_total from jsonb_array_elements(public.academic_exam__questions(v_exam.document)) as q(value);
  for v_row in
    select s.student_id, concat_ws(' ', s.first_name, s.last_name) as full_name,
           latest.id as submission_id, latest.submitted_at, latest.attempt_no,
           latest.grade_status, latest.grade_version, latest.auto_scores, latest.manual_scores, latest.released_at
      from public.academic_enrollments en
      join public.student_masterlist s on s.student_id = en.student_id
      left join lateral (
        select x.* from public.academic_exam_attempts x
         where x.exam_id = p_exam_id and x.student_id = en.student_id and x.status = 'submitted'
         order by x.attempt_no desc limit 1
      ) latest on true
     where en.class_id = v_exam.class_id and en.status = 'active'
     order by s.last_name, s.first_name
  loop
    v_enrolled := v_enrolled + 1;
    if v_row.submission_id is null then
      if (v_exam.document->>'deadline')::timestamptz < clock_timestamp() then
        v_missing := v_missing + 1;
        v_rows := v_rows || jsonb_build_array(jsonb_build_object(
          'submissionId', null, 'studentNo', v_row.student_id, 'fullName', v_row.full_name,
          'status', 'missing', 'score', null, 'total', v_total
        ));
      else
        v_rows := v_rows || jsonb_build_array(jsonb_build_object(
          'submissionId', null, 'studentNo', v_row.student_id, 'fullName', v_row.full_name,
          'status', 'not-yet', 'score', null, 'total', v_total
        ));
      end if;
    else
      v_submitted := v_submitted + 1;
      v_score := public.academic_exam__score(v_exam.document, v_row.auto_scores, v_row.manual_scores);
      if v_row.grade_status = 'needs-grading' then v_needs := v_needs + 1; end if;
      if v_row.grade_status = 'final' then v_final := v_final + 1; end if;
      if (v_score->>'pending')::integer = 0 then
        v_graded := v_graded + 1;
        if v_total > 0 then v_percent_total := v_percent_total + (v_score->>'score')::numeric / v_total * 100; end if;
      end if;
      v_rows := v_rows || jsonb_build_array(jsonb_build_object(
        'submissionId', v_row.submission_id, 'studentNo', v_row.student_id,
        'fullName', v_row.full_name, 'submittedAt', v_row.submitted_at,
        'status', v_row.grade_status, 'released', v_row.released_at is not null,
        'score', case when (v_score->>'pending')::integer = 0 then (v_score->>'score')::numeric else null end,
        'partial', (v_score->>'score')::numeric, 'pending', (v_score->>'pending')::integer,
        'total', v_total,
        'percentage', case when (v_score->>'pending')::integer = 0 and v_total > 0
                           then round((v_score->>'score')::numeric / v_total * 100) else null end,
        'version', v_row.grade_version
      ));
    end if;
  end loop;
  v_released := v_exam.results_released_at is not null;
  return jsonb_build_object(
    'exam', public.academic_exam__teacher_summary(p_exam_id),
    'submissions', v_rows,
    'summary', jsonb_build_object(
      'enrolled', v_enrolled, 'submitted', v_submitted, 'missing', v_missing,
      'needsGrading', v_needs, 'final', v_final,
      'average', case when v_graded > 0 then round(v_percent_total / v_graded) else null end,
      'canRelease', v_submitted > 0 and v_final = v_submitted and not v_released,
      'released', v_released
    )
  );
end;
$$;

create or replace function public.teacher_get_exam_submission(p_submission_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return public.academic_exam__submission_view(p_submission_id, public.academic__teacher_id());
end;
$$;

create or replace function public.teacher_save_exam_grade(p_submission_id uuid, p_input jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_attempt public.academic_exam_attempts;
  v_exam public.academic_exams;
  v_item record;
  v_question jsonb;
  v_qid text;
  v_raw jsonb;
  v_points numeric;
  v_manual jsonb;
  v_score jsonb;
  v_status text;
  v_feedback text;
  v_history jsonb;
  v_at timestamptz := clock_timestamp();
begin
  select * into v_attempt from public.academic_exam_attempts a
   where a.id = p_submission_id and a.status = 'submitted' for update;
  if not found then raise exception '[NOT_FOUND] This submission was not found.'; end if;
  select * into v_exam from public.academic_exams e
   where e.id = v_attempt.exam_id and e.teacher_id = v_teacher;
  if not found then raise exception '[NOT_FOUND] This submission is not assigned to your account.'; end if;
  if v_attempt.grade_status = 'final' then
    raise exception '[GRADE_FINALIZED] This grade is finalized and locked. Submit an academic record correction to change it.';
  end if;
  if coalesce((p_input->>'baseVersion')::integer, -1) <> v_attempt.grade_version then
    raise exception '[VERSION_CONFLICT] This grade changed elsewhere. Reload the submission before saving.';
  end if;
  if jsonb_typeof(p_input->'points') <> 'object' then raise exception '[VALIDATION] Grade points must be an object.'; end if;
  v_manual := v_attempt.manual_scores;
  for v_item in select key, value from jsonb_each(p_input->'points')
  loop
    v_qid := v_item.key;
    select value into v_question
      from jsonb_array_elements(public.academic_exam__questions(v_exam.document))
     where value->>'id' = v_qid;
    if v_question is null then raise exception '[VALIDATION] A grade references an unknown question.'; end if;
    v_raw := v_item.value;
    if v_raw = 'null'::jsonb or v_raw = '""'::jsonb then
      v_manual := v_manual - v_qid;
    else
      if jsonb_typeof(v_raw) not in ('number', 'string') or coalesce(v_raw #>> '{}', '') !~ '^[0-9]+([.][0-9]+)?$' then
        raise exception '[VALIDATION] Grade points must be a non-negative number.';
      end if;
      v_points := (v_raw #>> '{}')::numeric;
      if v_points < 0 or v_points > (v_question->>'points')::numeric then
        raise exception '[VALIDATION] Points for question % must be between zero and the question maximum.', v_qid;
      end if;
      v_manual := jsonb_set(v_manual, array[v_qid], to_jsonb(v_points), true);
    end if;
  end loop;
  v_feedback := left(coalesce(p_input->>'feedback', v_attempt.grade_feedback, ''), 2000);
  v_score := public.academic_exam__score(v_exam.document, v_attempt.auto_scores, v_manual);
  if coalesce((p_input->>'finalize')::boolean, false) and (v_score->>'pending')::integer > 0 then
    raise exception '[VALIDATION] % item(s) still need points before the grade can be finalized.', v_score->>'pending';
  end if;
  v_status := case when coalesce((p_input->>'finalize')::boolean, false) then 'final'
                   else public.academic_exam__grading_status(v_exam.document, v_attempt.auto_scores, v_manual) end;
  v_history := jsonb_build_array(jsonb_build_object(
    'at', v_at, 'by', v_teacher,
    'action', case when v_status = 'final' then 'finalized' else 'draft saved' end,
    'detail', case when v_status = 'final' then 'Final score ' || (v_score->>'score') || ' / ' ||
      (select coalesce(sum((q.value->>'points')::numeric), 0)
         from jsonb_array_elements(public.academic_exam__questions(v_exam.document)) as q(value))
      else 'Grading draft saved.' end
  )) || v_attempt.grade_history;
  update public.academic_exam_attempts set manual_scores = v_manual,
    grade_feedback = v_feedback, grade_status = v_status, grade_version = grade_version + 1,
    grade_history = v_history
   where id = p_submission_id;
  insert into public.academic_audit_events(actor_portal, actor_id, action, class_id, student_id, details)
    values ('teacher', v_teacher, case when v_status = 'final' then 'grade.finalized' else 'grade.saved' end,
      v_exam.class_id, v_attempt.student_id, jsonb_build_object('examId', v_exam.id, 'attemptId', p_submission_id));
  return public.academic_exam__submission_view(p_submission_id, v_teacher);
end;
$$;

create or replace function public.teacher_release_exam_results(p_exam_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_exam public.academic_exams;
  v_total integer;
  v_pending integer;
begin
  select * into v_exam from public.academic_exams e
   where e.id = p_exam_id and e.teacher_id = v_teacher for update;
  if not found then raise exception '[NOT_FOUND] This examination is not assigned to your account.'; end if;
  if v_exam.status not in ('published', 'archived') then
    raise exception '[NOT_READY] Publish the examination before releasing results.';
  end if;
  select count(*), count(*) filter (where x.grade_status <> 'final')
    into v_total, v_pending from public.academic_exam_attempts x
   where x.exam_id = p_exam_id and x.status = 'submitted';
  if v_total = 0 then raise exception '[NOT_READY] There are no submissions to release.'; end if;
  if v_pending > 0 then
    raise exception '[NOT_READY] % submission(s) are not finalized yet. Finalize every grade before release.', v_pending;
  end if;
  if v_exam.results_released_at is not null then
    return jsonb_build_object('released', v_total, 'already', true);
  end if;
  update public.academic_exam_attempts set released_at = clock_timestamp()
   where exam_id = p_exam_id and status = 'submitted' and released_at is null;
  update public.academic_exams set results_released_at = clock_timestamp(), version = version + 1,
    updated_at = clock_timestamp() where id = p_exam_id;
  insert into public.academic_audit_events(actor_portal, actor_id, action, class_id, details)
    values ('teacher', v_teacher, 'grade.released', v_exam.class_id,
      jsonb_build_object('examId', p_exam_id, 'released', v_total));
  return jsonb_build_object('released', v_total);
end;
$$;

create or replace function public.student_list_exam_results()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
  v_released jsonb := '[]'::jsonb;
  v_pending jsonb := '[]'::jsonb;
  v_row record;
  v_score jsonb;
  v_total numeric;
  v_base jsonb;
begin
  for v_row in
    select e.*, a.subject_code, a.subject_name, a.section, a.teacher_id,
           concat_ws(' ', t.honorific, t.first_name, t.last_name) as teacher_name,
           c.status as class_status, latest.id as attempt_id, latest.submitted_at,
           latest.attempt_no, latest.auto_scores, latest.manual_scores, latest.grade_status,
           latest.grade_feedback, latest.released_at
      from public.academic_exams e
      join public.academic_classes c on c.id = e.class_id
      join public.academic_assignments a on a.id = c.assignment_id
      join public.teacher_masterlist t on t.employee_id = a.teacher_id
      join public.academic_enrollments en on en.class_id = e.class_id
        and en.student_id = v_student and en.status = 'active'
      left join lateral (
        select x.* from public.academic_exam_attempts x
         where x.exam_id = e.id and x.student_id = v_student and x.status = 'submitted'
         order by x.attempt_no desc limit 1
      ) latest on true
     where e.status in ('published', 'archived')
     order by e.updated_at desc
  loop
    if v_row.attempt_id is null then continue; end if;
    v_total := (select coalesce(sum((q.value->>'points')::numeric), 0)
                  from jsonb_array_elements(public.academic_exam__questions(v_row.document)) as q(value));
    v_base := jsonb_build_object(
      'examId', v_row.id, 'classId', v_row.class_id, 'title', v_row.document->'title',
      'type', v_row.document->'type', 'subject', v_row.subject_name,
      'subjectCode', v_row.subject_code, 'instructor', nullif(v_row.teacher_name, ''),
      'classAvailable', v_row.class_status = 'active'
    );
    if v_row.released_at is not null then
      v_score := public.academic_exam__score(v_row.document, v_row.auto_scores, v_row.manual_scores);
      v_released := v_released || jsonb_build_array(v_base || jsonb_build_object(
        'score', (v_score->>'score')::numeric, 'total', v_total,
        'percentage', case when v_total > 0 then round((v_score->>'score')::numeric / v_total * 100, 1) else 0 end,
        'gradingStatus', 'Released', 'completedAt', v_row.submitted_at,
        'releasedAt', v_row.released_at, 'feedback', v_row.grade_feedback
      ));
    else
      v_pending := v_pending || jsonb_build_array(v_base || jsonb_build_object(
        'gradingStatus', 'Awaiting release', 'submittedAt', v_row.submitted_at, 'attempts', v_row.attempt_no
      ));
    end if;
  end loop;
  return jsonb_build_object('released', v_released, 'pending', v_pending);
end;
$$;

revoke all on function public.academic_exam__questions(jsonb) from public, anon, authenticated;
revoke all on function public.academic_exam__student_questions(jsonb) from public, anon, authenticated;
revoke all on function public.academic_exam__teacher_view(uuid) from public, anon, authenticated;
revoke all on function public.academic_exam__teacher_summary(uuid) from public, anon, authenticated;
revoke all on function public.academic_exam__student_view(uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.academic_exam__attempt_view(uuid, text) from public, anon, authenticated;
revoke all on function public.academic_exam__idempotency_get(text, text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.academic_exam__idempotency_save(text, text, text, text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.academic_exam__validate_document(jsonb) from public, anon, authenticated;
revoke all on function public.academic_exam__teacher_view_admin(uuid) from public, anon, authenticated;
revoke all on function public.academic_exam__auto_scores(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.academic_exam__valid_answer(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.academic_exam__grading_status(jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.academic_exam__score(jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.academic_exam__submission_view(uuid, text) from public, anon, authenticated;

revoke all on function public.teacher_list_exams(text) from public, anon, authenticated;
revoke all on function public.teacher_get_exam(uuid) from public, anon, authenticated;
revoke all on function public.teacher_save_exam(jsonb) from public, anon, authenticated;
revoke all on function public.teacher_duplicate_exam(uuid, text) from public, anon, authenticated;
revoke all on function public.teacher_submit_exam(uuid, integer) from public, anon, authenticated;
revoke all on function public.teacher_publish_exam(uuid, integer) from public, anon, authenticated;
revoke all on function public.teacher_archive_exam(uuid, integer) from public, anon, authenticated;
revoke all on function public.admin_list_exam_reviews() from public, anon, authenticated;
revoke all on function public.admin_decide_exam(uuid, text, text) from public, anon, authenticated;
revoke all on function public.student_list_exams(text) from public, anon, authenticated;
revoke all on function public.student_get_exam(uuid) from public, anon, authenticated;
revoke all on function public.student_start_exam_attempt(uuid, text) from public, anon, authenticated;
revoke all on function public.student_get_exam_attempt(uuid) from public, anon, authenticated;
revoke all on function public.student_get_exam_attempt_status(uuid) from public, anon, authenticated;
revoke all on function public.student_save_exam_answers(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.student_submit_exam_attempt(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.teacher_list_exam_submissions(uuid) from public, anon, authenticated;
revoke all on function public.teacher_get_exam_submission(uuid) from public, anon, authenticated;
revoke all on function public.teacher_save_exam_grade(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.teacher_release_exam_results(uuid) from public, anon, authenticated;
revoke all on function public.student_list_exam_results() from public, anon, authenticated;

grant execute on function public.teacher_list_exams(text) to authenticated;
grant execute on function public.teacher_get_exam(uuid) to authenticated;
grant execute on function public.teacher_save_exam(jsonb) to authenticated;
grant execute on function public.teacher_duplicate_exam(uuid, text) to authenticated;
grant execute on function public.teacher_submit_exam(uuid, integer) to authenticated;
grant execute on function public.teacher_publish_exam(uuid, integer) to authenticated;
grant execute on function public.teacher_archive_exam(uuid, integer) to authenticated;
grant execute on function public.admin_list_exam_reviews() to authenticated;
grant execute on function public.admin_decide_exam(uuid, text, text) to authenticated;
grant execute on function public.student_list_exams(text) to authenticated;
grant execute on function public.student_get_exam(uuid) to authenticated;
grant execute on function public.student_start_exam_attempt(uuid, text) to authenticated;
grant execute on function public.student_get_exam_attempt(uuid) to authenticated;
grant execute on function public.student_get_exam_attempt_status(uuid) to authenticated;
grant execute on function public.student_save_exam_answers(uuid, jsonb) to authenticated;
grant execute on function public.student_submit_exam_attempt(uuid, jsonb) to authenticated;
grant execute on function public.teacher_list_exam_submissions(uuid) to authenticated;
grant execute on function public.teacher_get_exam_submission(uuid) to authenticated;
grant execute on function public.teacher_save_exam_grade(uuid, jsonb) to authenticated;
grant execute on function public.teacher_release_exam_results(uuid) to authenticated;
grant execute on function public.student_list_exam_results() to authenticated;
