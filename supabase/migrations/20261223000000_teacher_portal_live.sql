-- Teacher Portal on Supabase: every remaining Teacher page.
--
--   Dashboard, My Subjects, Student Directory, Reports, Announcements,
--   Appeal Center, Notifications, Activity History and Examination codes.
--
-- * Every RPC resolves the caller with academic__teacher_id() and only reads
--   the teacher's own active assignments, classes, examinations and records.
-- * Examination codes: 8 characters from a cryptographic generator, stored as
--   a SHA-256 hash plus pgp_sym ciphertext (same Vault key as class codes).
--   A student unlocks a code-protected examination once with
--   student_unlock_exam; a trigger refuses any new attempt without it.
-- * Notifications are written by triggers (student submissions, appeal
--   status changes) and by the teacher's own appeal submissions.
-- * Additive only: new tables, new functions, two triggers, and
--   teacher_publish_exam without the old "codes not available" block.

do $$
begin
  if to_regclass('public.academic_exams') is null
     or to_regclass('public.academic_exam_attempts') is null
     or to_regclass('public.academic_class_schedules') is null
     or to_regclass('public.admin_activity') is null
     or to_regprocedure('public.academic__teacher_id()') is null
     or to_regprocedure('public.academic__student_id()') is null
     or to_regprocedure('public.academic__eligible_student(uuid,text)') is null
     or to_regprocedure('public.academic__code_key()') is null
     or to_regprocedure('public.academic_exam__teacher_summary(uuid)') is null
     or to_regprocedure('public.academic_exam__score(jsonb,jsonb,jsonb)') is null
     or to_regprocedure('public.academic__schedule_json(uuid)') is null
     or to_regprocedure('public.admin__log(text,text,text,text)') is null then
    raise exception 'Apply the earlier academic migrations first. Nothing was changed.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
create table if not exists public.academic_announcements (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.academic_classes(id) on update cascade on delete restrict,
  teacher_id text not null references public.teacher_masterlist(employee_id) on update cascade on delete restrict,
  title text not null check (btrim(title) <> '' and length(title) <= 150),
  body text not null check (btrim(body) <> '' and length(body) <= 5000),
  status text not null default 'draft' check (status in ('draft', 'scheduled', 'published', 'archived')),
  pinned boolean not null default false,
  publish_at timestamptz,
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status not in ('scheduled', 'published') or publish_at is not null)
);
create index if not exists academic_announcements_teacher_idx on public.academic_announcements(teacher_id, updated_at desc);
create index if not exists academic_announcements_class_idx on public.academic_announcements(class_id, status);

create table if not exists public.academic_teacher_appeals (
  reference text primary key check (reference ~ '^TAP-[A-Z0-9]{6}$'),
  teacher_id text not null references public.teacher_masterlist(employee_id) on update cascade on delete restrict,
  category text not null check (category in ('subject-assignment', 'enrollment', 'exam-approval', 'schedule-conflict',
                                             'permission', 'technical', 'record-correction', 'exam-irregularity')),
  subject_code text check (subject_code is null or length(subject_code) <= 20),
  class_id uuid references public.academic_classes(id) on update cascade on delete restrict,
  exam_id uuid references public.academic_exams(id) on update cascade on delete restrict,
  student_no text check (student_no is null or length(student_no) <= 20),
  description text not null check (length(btrim(description)) between 20 and 2000),
  attachment_name text check (attachment_name is null or length(attachment_name) <= 120),
  status text not null default 'submitted' check (status in ('submitted', 'under-review', 'info-requested', 'approved', 'rejected', 'resolved')),
  admin_response text check (admin_response is null or length(admin_response) <= 2000),
  history jsonb not null default '[]'::jsonb check (jsonb_typeof(history) = 'array'),
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists academic_teacher_appeals_teacher_idx on public.academic_teacher_appeals(teacher_id, updated_at desc);
create index if not exists academic_teacher_appeals_status_idx on public.academic_teacher_appeals(status, updated_at);

create table if not exists public.academic_teacher_notifications (
  id uuid primary key default gen_random_uuid(),
  teacher_id text not null references public.teacher_masterlist(employee_id) on update cascade on delete cascade,
  type text not null check (type in ('approval', 'submission', 'schedule', 'appeal', 'announcement', 'admin')),
  priority text not null default 'normal' check (priority in ('normal', 'high')),
  title text not null check (length(title) <= 200),
  body text not null default '' check (length(body) <= 1000),
  exam_id uuid references public.academic_exams(id) on update cascade on delete cascade,
  class_id uuid references public.academic_classes(id) on update cascade on delete cascade,
  appeal_ref text references public.academic_teacher_appeals(reference) on update cascade on delete cascade,
  item_count integer not null default 1 check (item_count > 0),
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists academic_teacher_notifications_teacher_idx on public.academic_teacher_notifications(teacher_id, created_at desc);
create index if not exists academic_teacher_notifications_unread_idx on public.academic_teacher_notifications(teacher_id) where read_at is null;

create table if not exists public.academic_exam_codes (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.academic_exams(id) on update cascade on delete restrict,
  code_hash bytea not null unique,
  code_ciphertext bytea not null,
  last2 text not null check (length(last2) = 2),
  status text not null default 'active' check (status in ('active', 'inactive', 'revoked')),
  single_use boolean not null default false,
  max_uses integer check (max_uses is null or max_uses between 1 and 5000),
  uses integer not null default 0 check (uses >= 0),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  created_by text not null,
  revoked_at timestamptz,
  check ((status = 'revoked') = (revoked_at is not null))
);
create index if not exists academic_exam_codes_exam_idx on public.academic_exam_codes(exam_id, created_at desc);

create table if not exists public.academic_exam_unlocks (
  exam_id uuid not null references public.academic_exams(id) on update cascade on delete restrict,
  student_id text not null references public.student_masterlist(student_id) on update cascade on delete restrict,
  code_id uuid not null references public.academic_exam_codes(id) on update cascade on delete restrict,
  unlocked_at timestamptz not null default now(),
  primary key (exam_id, student_id)
);

create table if not exists public.academic_exam_code_failures (
  id bigint generated always as identity primary key,
  student_id text not null,
  at timestamptz not null default now()
);
create index if not exists academic_exam_code_failures_student_idx on public.academic_exam_code_failures(student_id, at desc);

alter table public.academic_announcements enable row level security;
alter table public.academic_teacher_appeals enable row level security;
alter table public.academic_teacher_notifications enable row level security;
alter table public.academic_exam_codes enable row level security;
alter table public.academic_exam_unlocks enable row level security;
alter table public.academic_exam_code_failures enable row level security;
revoke all on public.academic_announcements, public.academic_teacher_appeals, public.academic_teacher_notifications,
  public.academic_exam_codes, public.academic_exam_unlocks, public.academic_exam_code_failures
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- Helpers (not callable from the browser)
-- ---------------------------------------------------------------------
create or replace function public.academic__portal_ts(p text)
returns timestamptz
language plpgsql
stable
set search_path = ''
as $$
begin
  if p is null or btrim(p) = '' then return null; end if;
  return p::timestamptz;
exception when others then
  return null;
end;
$$;

create or replace function public.academic__portal_uuid(p text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case when p ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p::uuid end;
$$;

create or replace function public.academic__portal_exam_total(p_document jsonb)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select coalesce(sum(case when coalesce(q.value->>'points', '') ~ '^[0-9]{1,4}([.][0-9]{1,2})?$'
                           then (q.value->>'points')::numeric else 0 end), 0)
    from jsonb_array_elements(public.academic_exam__questions(p_document)) as q(value);
$$;

-- Percentage of one submitted attempt; null while an answer still needs grading.
create or replace function public.academic__portal_attempt_pct(p_document jsonb, p_auto jsonb, p_manual jsonb)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_score jsonb := public.academic_exam__score(p_document, p_auto, p_manual);
begin
  if coalesce((v_score->>'pending')::integer, 1) > 0 then return null; end if;
  return (v_score->>'score')::numeric / greatest(public.academic__portal_exam_total(p_document), 1) * 100;
end;
$$;

-- Published now, or archived after it was published (a draft archived without
-- publishing never reached students and is not counted).
create or replace function public.academic__portal_was_published(p_exam_id uuid, p_status text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_status = 'published'
      or (p_status = 'archived' and exists (
            select 1 from public.academic_audit_events e
             where e.action = 'exam.published' and e.details->>'examId' = p_exam_id::text));
$$;
-- The teacher's classes from active assignments (closed classes optional).
create or replace function public.academic__portal_classes(p_teacher text, p_include_closed boolean)
returns table (class_id uuid, class_status text, subject_code text, subject_name text, section text,
               program text, year_level smallint, academic_year text, semester text, label text)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.status, a.subject_code, a.subject_name, a.section, a.program, a.year_level,
         a.academic_year, a.semester, a.subject_code || ' · ' || a.section
    from public.academic_classes c
    join public.academic_assignments a on a.id = c.assignment_id
   where a.teacher_id = p_teacher and a.status = 'active'
     and (p_include_closed or c.status = 'active');
$$;

create or replace function public.academic__portal_ann_json(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', n.id, 'classId', n.class_id, 'classLabel', a.subject_code || ' · ' || a.section,
    'title', n.title, 'body', n.body,
    'status', case when n.status = 'scheduled' and n.publish_at <= clock_timestamp() then 'published' else n.status end,
    'pinned', n.pinned, 'publishAt', n.publish_at, 'attachments', '[]'::jsonb, 'reads', 0,
    'recipients', (select count(*) from public.academic_enrollments e where e.class_id = n.class_id and e.status = 'active'),
    'version', n.version, 'createdAt', n.created_at, 'updatedAt', n.updated_at)
    from public.academic_announcements n
    join public.academic_classes c on c.id = n.class_id
    join public.academic_assignments a on a.id = c.assignment_id
   where n.id = p_id;
$$;

create or replace function public.academic__portal_appeal_json(p_reference text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'reference', x.reference, 'category', x.category,
    'subjectId', x.subject_code, 'subjectCode', x.subject_code,
    'classId', x.class_id,
    'classLabel', (select a.subject_code || ' · ' || a.section from public.academic_classes c
                     join public.academic_assignments a on a.id = c.assignment_id where c.id = x.class_id),
    'examId', x.exam_id, 'studentNo', x.student_no, 'description', x.description,
    'attachmentName', x.attachment_name, 'status', x.status,
    'submittedAt', x.submitted_at, 'updatedAt', x.updated_at, 'adminResponse', x.admin_response,
    'canRespond', x.status = 'info-requested', 'history', x.history)
    from public.academic_teacher_appeals x
   where x.reference = p_reference;
$$;

create or replace function public.academic__portal_note_json(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', n.id, 'type', n.type, 'priority', n.priority, 'title', n.title, 'body', n.body,
    'at', n.created_at, 'read', n.read_at is not null, 'examId', n.exam_id, 'classId', n.class_id, 'appealRef', n.appeal_ref)
    from public.academic_teacher_notifications n
   where n.id = p_id;
$$;

create or replace function public.academic__portal_code_json(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', k.id, 'examId', k.exam_id, 'masked', '••••••' || k.last2,
    'status', case when k.status = 'revoked' then 'revoked'
                   when k.expires_at <= clock_timestamp() then 'expired'
                   when (k.single_use and k.uses >= 1) or (k.max_uses is not null and k.uses >= k.max_uses) then 'used'
                   else k.status end,
    'expiresAt', k.expires_at, 'singleUse', k.single_use, 'maxUses', k.max_uses, 'uses', k.uses, 'createdAt', k.created_at)
    from public.academic_exam_codes k
   where k.id = p_id;
$$;

create or replace function public.academic__portal_notify(
  p_teacher text, p_type text, p_priority text, p_title text, p_body text,
  p_exam uuid, p_class uuid, p_appeal text, p_read boolean
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.academic_teacher_notifications(teacher_id, type, priority, title, body, exam_id, class_id, appeal_ref, read_at)
  values (p_teacher, p_type, coalesce(p_priority, 'normal'), left(p_title, 200), left(coalesce(p_body, ''), 1000),
          p_exam, p_class, p_appeal, case when p_read then clock_timestamp() end);
$$;

-- One teacher's audit trail: academic events + portal actions, newest first.
create or replace function public.academic__portal_activity(p_teacher text, p_page integer, p_size integer, p_group text, p_result text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_size integer := least(greatest(coalesce(p_size, 20), 1), 100);
  v_items jsonb;
begin
  with ev as (
    select 'e' || e.id::text as id, e.at, e.action,
           concat_ws(' · ', a.subject_code || ' · ' || a.section, x.document->>'title', e.student_id) as target,
           'success'::text as result
      from public.academic_audit_events e
      left join public.academic_classes c on c.id = e.class_id
      left join public.academic_assignments a on a.id = c.assignment_id
      left join public.academic_exams x on x.id = public.academic__portal_uuid(e.details->>'examId')
     where e.actor_portal = 'teacher' and e.actor_id = p_teacher
    union all
    select 'l' || l.id::text, l.at, l.action, l.target, l.result
      from public.admin_activity l
     where l.actor = 'teacher:' || p_teacher
  ), grouped as (
    select ev.*, case
        when ev.action like 'exam.file.%' then 'upload'
        when ev.action like 'class-code.%' or ev.action like 'class.%' or ev.action like 'teacher.class.%'
          or ev.action like 'teacher.load.%' then 'class'
        when ev.action like 'student.%' or ev.action like 'class-masterlist.%' then 'student'
        else split_part(ev.action, '.', 1) end as grp
      from ev
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'action', g.action, 'group', g.grp,
           'target', coalesce(g.target, ''), 'result', coalesce(g.result, 'success'), 'at', g.at)
           order by g.at desc, g.id desc), '[]'::jsonb)
    into v_items
    from grouped g
   where (coalesce(p_group, '') = '' or g.grp = p_group)
     and (coalesce(p_result, '') = '' or (p_result = 'denied' and coalesce(g.result, 'success') <> 'success'));
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(t.value order by t.ord) from jsonb_array_elements(v_items) with ordinality as t(value, ord)
                        where t.ord > (v_page - 1) * v_size and t.ord <= v_page * v_size), '[]'::jsonb),
    'total', jsonb_array_length(v_items), 'page', v_page, 'pageSize', v_size);
end;
$$;

-- One student's published examinations in one class (with their latest submitted attempt).
create or replace function public.academic__portal_student_exams(p_class uuid, p_student text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(r.obj order by r.av nulls last), '[]'::jsonb)
    from (
      select public.academic__portal_ts(x.document->>'availableAt') as av,
        jsonb_build_object('examId', x.id, 'title', x.document->>'title', 'type', x.document->>'type',
          'availableAt', x.document->>'availableAt', 'deadline', x.document->>'deadline',
          'state', case when la.id is not null then 'submitted'
                        when exists (select 1 from public.academic_exam_attempts t
                                      where t.exam_id = x.id and t.student_id = p_student and t.status = 'in-progress') then 'in-progress'
                        when public.academic__portal_ts(x.document->>'availableAt') > clock_timestamp() then 'upcoming'
                        when public.academic__portal_ts(x.document->>'deadline') > clock_timestamp() then 'open'
                        else 'missed' end,
          'gradeStatus', la.grade_status,
          'score', case when la.pct is not null
                        then (public.academic_exam__score(x.document, la.auto_scores, la.manual_scores)->>'score')::numeric end,
          'total', public.academic__portal_exam_total(x.document),
          'percentage', round(la.pct)) as obj
        from public.academic_exams x
        left join lateral (
          select t.id, t.grade_status, t.auto_scores, t.manual_scores,
                 public.academic__portal_attempt_pct(x.document, t.auto_scores, t.manual_scores) as pct
            from public.academic_exam_attempts t
           where t.exam_id = x.id and t.student_id = p_student and t.status = 'submitted'
           order by t.attempt_no desc limit 1
        ) la on true
       where x.class_id = p_class and public.academic__portal_was_published(x.id, x.status)
    ) r;
$$;

-- ---------------------------------------------------------------------
-- Subjects
-- ---------------------------------------------------------------------
create or replace function public.teacher_portal_list_subjects()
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
    select jsonb_agg(s.obj order by s.code)
      from (
        select a.subject_code as code, jsonb_build_object(
          'id', a.subject_code, 'code', a.subject_code, 'title', max(a.subject_name), 'units', null,
          'description', string_agg(distinct a.program || ' · Year ' || a.year_level, '; '),
          'academicYear', max(a.academic_year), 'semester', max(a.semester),
          'classCount', count(distinct c.id) filter (where c.status = 'active'),
          'studentCount', (select count(distinct e.student_id)
                             from public.academic_enrollments e
                             join public.academic__portal_classes(v_teacher, false) pc on pc.class_id = e.class_id
                            where pc.subject_code = a.subject_code and e.status = 'active'),
          'sections', coalesce(jsonb_agg(distinct a.section order by a.section) filter (where c.status = 'active'), '[]'::jsonb),
          'assignedBy', case when bool_and(a.source = 'teacher-load') then 'You (load out upload)' else 'Registrar' end,
          'assignedAt', min(a.created_at)) as obj
          from public.academic_assignments a
          left join public.academic_classes c on c.assignment_id = a.id
         where a.teacher_id = v_teacher and a.status = 'active'
         group by a.subject_code
      ) s
  ), '[]'::jsonb);
end;
$$;

create or replace function public.teacher_portal_get_subject(p_subject_id text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_code text := upper(btrim(coalesce(p_subject_id, '')));
  v_subject jsonb;
begin
  select jsonb_build_object('id', a.subject_code, 'code', a.subject_code, 'title', max(a.subject_name), 'units', null,
           'description', string_agg(distinct a.program || ' · Year ' || a.year_level, '; '),
           'academicYear', max(a.academic_year), 'semester', max(a.semester),
           'assignedBy', case when bool_and(a.source = 'teacher-load') then 'You (load out upload)' else 'Registrar' end,
           'assignedAt', min(a.created_at))
    into v_subject
    from public.academic_assignments a
   where a.teacher_id = v_teacher and a.status = 'active' and a.subject_code = v_code
   group by a.subject_code;
  if v_subject is null then raise exception '[NOT_FOUND] That subject is not assigned to you.'; end if;

  return jsonb_build_object(
    'subject', v_subject,
    'classes', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', pc.class_id, 'section', pc.section,
          'status', case when pc.class_status = 'closed' then 'archived' else 'active' end,
          'studentCount', (select count(*) from public.academic_enrollments e where e.class_id = pc.class_id and e.status = 'active'),
          'schedule', (select string_agg(public.academic__schedule_text(s.days, s.start_time, s.end_time)
                                         || case when s.location <> '' then ' · ' || s.location else '' end, '; ' order by s.start_time)
                         from public.academic_class_schedules s where s.class_id = pc.class_id and s.status = 'active'),
          'examCount', (select count(*) from public.academic_exams x where x.class_id = pc.class_id and x.status <> 'archived')
        ) order by pc.class_status, pc.section)
        from public.academic__portal_classes(v_teacher, true) pc
       where pc.subject_code = v_code), '[]'::jsonb),
    'schedules', coalesce((
      select jsonb_agg(public.academic__schedule_json(s.id) order by pc.section, s.start_time)
        from public.academic_class_schedules s
        join public.academic__portal_classes(v_teacher, false) pc on pc.class_id = s.class_id
       where pc.subject_code = v_code and s.status = 'active'), '[]'::jsonb),
    'exams', coalesce((
      select jsonb_agg(public.academic_exam__teacher_summary(x.id) order by x.document->>'availableAt' desc nulls last)
        from public.academic_exams x
        join public.academic__portal_classes(v_teacher, true) pc on pc.class_id = x.class_id
       where pc.subject_code = v_code), '[]'::jsonb),
    'announcementCount', (
      select count(*) from public.academic_announcements n
        join public.academic__portal_classes(v_teacher, true) pc on pc.class_id = n.class_id
       where pc.subject_code = v_code and n.status <> 'archived')
  );
end;
$$;

-- ---------------------------------------------------------------------
-- Dashboard (one request; every figure from the teacher's own data)
-- ---------------------------------------------------------------------
create or replace function public.teacher_portal_dashboard(p_subject_id text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_code text := nullif(upper(btrim(coalesce(p_subject_id, ''))), '');
  v_now timestamptz := clock_timestamp();
  v_today date := (clock_timestamp() at time zone 'Asia/Manila')::date;
  v_classes uuid[];
  v_subjects integer;
begin
  if v_code is not null and not exists (
    select 1 from public.academic_assignments a
     where a.teacher_id = v_teacher and a.status = 'active' and a.subject_code = v_code) then
    raise exception '[NOT_FOUND] That subject is not assigned to you.';
  end if;
  select coalesce(array_agg(pc.class_id), '{}'::uuid[]) into v_classes
    from public.academic__portal_classes(v_teacher, false) pc
   where v_code is null or pc.subject_code = v_code;
  select count(distinct a.subject_code) into v_subjects
    from public.academic_assignments a
   where a.teacher_id = v_teacher and a.status = 'active' and (v_code is null or a.subject_code = v_code);

  return jsonb_build_object(
    'subjectId', v_code,
    'generatedAt', v_now,
    'stats', jsonb_build_object(
      'subjects', v_subjects,
      'activeClasses', cardinality(v_classes),
      'students', (select count(distinct e.student_id) from public.academic_enrollments e
                    where e.class_id = any(v_classes) and e.status = 'active'),
      'upcomingExams', (select count(*) from public.academic_exams x
                         where x.class_id = any(v_classes) and x.status in ('pending', 'approved', 'published')
                           and public.academic__portal_ts(x.document->>'availableAt') > v_now
                           and public.academic__portal_ts(x.document->>'availableAt') <= v_now + interval '14 days'),
      'pendingApprovals', (select count(*) from public.academic_exams x where x.class_id = any(v_classes) and x.status = 'pending')),
    'upcomingExams', coalesce((
      select jsonb_agg(public.academic_exam__teacher_summary(u.id) order by u.av)
        from (select x.id, public.academic__portal_ts(x.document->>'availableAt') as av
                from public.academic_exams x
               where x.class_id = any(v_classes) and x.status in ('pending', 'approved', 'published')
                 and public.academic__portal_ts(x.document->>'availableAt') > v_now
                 and public.academic__portal_ts(x.document->>'availableAt') <= v_now + interval '14 days'
               order by 2 limit 5) u), '[]'::jsonb),
    'approvals', coalesce((
      select jsonb_agg(public.academic_exam__teacher_summary(u.id) order by u.t desc nulls last)
        from (select x.id, coalesce(x.decided_at, x.submitted_at) as t
                from public.academic_exams x
               where x.class_id = any(v_classes) and x.status in ('pending', 'returned')
               order by 2 desc nulls last limit 5) u), '[]'::jsonb),
    'announcements', coalesce((
      select jsonb_agg(public.academic__portal_ann_json(u.id) order by u.p desc nulls first)
        from (select n.id, n.publish_at as p
                from public.academic_announcements n
               where n.class_id = any(v_classes) and n.status <> 'archived'
               order by 2 desc nulls first limit 5) u), '[]'::jsonb),
    'schedule', coalesce((
      select jsonb_agg(m.obj order by m.st)
        from (select jsonb_build_object('scheduleId', s.id, 'classId', s.class_id, 'classLabel', pc.label,
                       'subjectTitle', pc.subject_name,
                       'start', ((v_today + d.n) + s.start_time) at time zone 'Asia/Manila',
                       'end', ((v_today + d.n) + s.end_time) at time zone 'Asia/Manila',
                       'mode', s.mode, 'location', s.location) as obj,
                     ((v_today + d.n) + s.start_time) at time zone 'Asia/Manila' as st
                from public.academic_class_schedules s
                join public.academic__portal_classes(v_teacher, false) pc on pc.class_id = s.class_id
               cross join generate_series(0, 7) as d(n)
               where s.status = 'active' and s.class_id = any(v_classes)
                 and extract(dow from (v_today + d.n))::smallint = any(s.days)
                 and ((v_today + d.n) + s.end_time) at time zone 'Asia/Manila' > v_now
                 and ((v_today + d.n) + s.start_time) at time zone 'Asia/Manila' <= v_now + interval '7 days'
               order by 2 limit 6) m), '[]'::jsonb),
    'notifications', coalesce((
      select jsonb_agg(public.academic__portal_note_json(u.id) order by u.created_at desc)
        from (select n.id, n.created_at
                from public.academic_teacher_notifications n
               where n.teacher_id = v_teacher and (n.read_at is null or n.priority = 'high')
                 and (v_code is null or ((n.class_id is null or n.class_id = any(v_classes))
                      and (n.exam_id is null or exists (select 1 from public.academic_exams x
                                                         where x.id = n.exam_id and x.class_id = any(v_classes)))))
               order by n.created_at desc limit 5) u), '[]'::jsonb),
    'activity', public.academic__portal_activity(v_teacher, 1, 6, null, null)->'items'
  );
end;
$$;

-- ---------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------
create or replace function public.teacher_portal_unread_count()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
begin
  return jsonb_build_object('unread', (select count(*) from public.academic_teacher_notifications n
                                        where n.teacher_id = v_teacher and n.read_at is null));
end;
$$;

create or replace function public.teacher_portal_list_notifications(p_type text, p_unread boolean)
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
    select jsonb_agg(public.academic__portal_note_json(u.id) order by u.created_at desc)
      from (select n.id, n.created_at
              from public.academic_teacher_notifications n
             where n.teacher_id = v_teacher
               and (coalesce(p_type, '') = '' or n.type = p_type)
               and (not coalesce(p_unread, false) or n.read_at is null)
             order by n.created_at desc limit 200) u), '[]'::jsonb);
end;
$$;

-- p_ids: "all" or an array of notification IDs.
create or replace function public.teacher_portal_mark_notifications_read(p_ids jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
begin
  if p_ids = to_jsonb('all'::text) then
    update public.academic_teacher_notifications n set read_at = clock_timestamp()
     where n.teacher_id = v_teacher and n.read_at is null;
  elsif jsonb_typeof(p_ids) = 'array' then
    update public.academic_teacher_notifications n set read_at = clock_timestamp()
     where n.teacher_id = v_teacher and n.read_at is null
       and n.id in (select public.academic__portal_uuid(x) from jsonb_array_elements_text(p_ids) as x);
  else
    raise exception '[VALIDATION] Choose the notifications to mark as read.';
  end if;
  return jsonb_build_object('unread', (select count(*) from public.academic_teacher_notifications n
                                        where n.teacher_id = v_teacher and n.read_at is null));
end;
$$;

-- ---------------------------------------------------------------------
-- Activity history (read-only)
-- ---------------------------------------------------------------------
create or replace function public.teacher_portal_list_activity(p_page integer, p_page_size integer, p_group text, p_result text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return public.academic__portal_activity(public.academic__teacher_id(), p_page, p_page_size, p_group, p_result);
end;
$$;

-- ---------------------------------------------------------------------
-- Announcements
-- ---------------------------------------------------------------------
create or replace function public.teacher_portal_list_announcements()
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
    select jsonb_agg(public.academic__portal_ann_json(n.id)
                     order by (n.status = 'archived'), n.pinned desc, coalesce(n.publish_at, n.updated_at) desc)
      from public.academic_announcements n
      join public.academic__portal_classes(v_teacher, true) pc on pc.class_id = n.class_id
     where n.teacher_id = v_teacher), '[]'::jsonb);
end;
$$;

-- p: { id?, classIds, title, body, publish: draft|now|schedule, publishAt?, pinned, attachments, baseVersion?, idempotencyKey }
create or replace function public.teacher_portal_save_announcement(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_id uuid := public.academic__portal_uuid(p->>'id');
  v_title text := btrim(coalesce(p->>'title', ''));
  v_body text := btrim(coalesce(p->>'body', ''));
  v_mode text := coalesce(nullif(p->>'publish', ''), 'now');
  v_at timestamptz := public.academic__portal_ts(p->>'publishAt');
  v_pinned boolean := coalesce(p->'pinned' = 'true'::jsonb, false);
  v_issues jsonb := '[]'::jsonb;
  v_status text;
  v_class uuid;
  v_new uuid;
  v_ids uuid[] := '{}'::uuid[];
  v_request jsonb;
  v_replay jsonb;
  v_cur_status text;
  v_cur_version integer;
  v_cur_at timestamptz;
  v_now timestamptz := clock_timestamp();
begin
  if v_mode not in ('draft', 'now', 'schedule') then raise exception '[VALIDATION] Choose when to publish.'; end if;
  if jsonb_typeof(p->'attachments') = 'array' and jsonb_array_length(p->'attachments') > 0 then
    raise exception '[ATTACHMENTS_UNAVAILABLE] Attachments are not available in the live portal yet. Remove the files and post again.';
  end if;
  if v_title = '' then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('field', 'title', 'message', 'Enter a title.'));
  elsif length(v_title) > 150 then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('field', 'title', 'message', 'The title can be at most 150 characters.'));
  end if;
  if v_body = '' then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('field', 'body', 'message', 'Enter the message.'));
  elsif length(v_body) > 5000 then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('field', 'body', 'message', 'The message can be at most 5000 characters.'));
  end if;
  v_status := case v_mode when 'draft' then 'draft' when 'schedule' then 'scheduled' else 'published' end;

  if v_id is null then
    if v_mode = 'schedule' and (v_at is null or v_at <= v_now) then
      v_issues := v_issues || jsonb_build_array(jsonb_build_object('field', 'publishAt', 'message', 'Choose a publishing time in the future.'));
    end if;
    if jsonb_array_length(v_issues) > 0 then
      raise exception '[INVALID_ANNOUNCEMENT] Check the highlighted fields.' using detail = jsonb_build_object('issues', v_issues)::text;
    end if;
    if jsonb_typeof(p->'classIds') is distinct from 'array' or jsonb_array_length(p->'classIds') = 0 then
      raise exception '[VALIDATION] Choose at least one class to post to.';
    end if;
    v_request := jsonb_build_object('classIds', p->'classIds', 'title', v_title, 'body', v_body, 'mode', v_mode,
                                    'at', v_at, 'pinned', v_pinned);
    v_replay := public.academic_exam__idempotency_get('teacher', v_teacher, p->>'idempotencyKey', 'saveAnnouncement', v_request);
    if v_replay is not null then
      return coalesce((select jsonb_agg(public.academic__portal_ann_json(x.id::uuid) order by x.ord)
                         from jsonb_array_elements_text(v_replay->'ids') with ordinality as x(id, ord)), '[]'::jsonb);
    end if;
    for v_class in select distinct public.academic__portal_uuid(x) from jsonb_array_elements_text(p->'classIds') as x
    loop
      if v_class is null or not exists (select 1 from public.academic__portal_classes(v_teacher, false) pc where pc.class_id = v_class) then
        raise exception '[NOT_FOUND] One of the chosen classes is not yours or is archived.';
      end if;
      insert into public.academic_announcements(class_id, teacher_id, title, body, status, pinned, publish_at)
      values (v_class, v_teacher, v_title, v_body, v_status, v_pinned,
              case v_status when 'published' then v_now when 'scheduled' then v_at end)
      returning id into v_new;
      v_ids := v_ids || v_new;
    end loop;
    perform public.academic_exam__idempotency_save('teacher', v_teacher, p->>'idempotencyKey', 'saveAnnouncement', v_request,
      jsonb_build_object('ids', to_jsonb(v_ids)));
    perform public.admin__log('teacher:' || v_teacher, case when v_status = 'published' then 'announcement.publish' else 'announcement.create' end,
      v_title || ' · ' || cardinality(v_ids) || ' class' || case when cardinality(v_ids) = 1 then '' else 'es' end);
    return coalesce((select jsonb_agg(public.academic__portal_ann_json(x.id) order by x.ord)
                       from unnest(v_ids) with ordinality as x(id, ord)), '[]'::jsonb);
  end if;

  -- Edit one announcement.
  select n.status, n.version, n.publish_at into v_cur_status, v_cur_version, v_cur_at
    from public.academic_announcements n
   where n.id = v_id and n.teacher_id = v_teacher
     and exists (select 1 from public.academic__portal_classes(v_teacher, true) pc where pc.class_id = n.class_id)
   for update;
  if v_cur_status is null then raise exception '[NOT_FOUND] That announcement is not yours.'; end if;
  if v_cur_status = 'archived' then raise exception '[VALIDATION] Archived announcements cannot be edited.'; end if;
  if coalesce(p->>'baseVersion', '') !~ '^[0-9]{1,9}$' or (p->>'baseVersion')::integer <> v_cur_version then
    raise exception '[VERSION_CONFLICT] This announcement changed elsewhere. Reload and try again.';
  end if;
  if v_cur_status = 'published' or (v_cur_status = 'scheduled' and v_cur_at <= v_now) then
    v_status := 'published';                -- already visible: stays published
    v_at := v_cur_at;
  elsif v_status = 'published' then
    v_at := v_now;
  elsif v_status = 'draft' then
    v_at := null;
  elsif v_at is null or v_at <= v_now then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('field', 'publishAt', 'message', 'Choose a publishing time in the future.'));
  end if;
  if jsonb_array_length(v_issues) > 0 then
    raise exception '[INVALID_ANNOUNCEMENT] Check the highlighted fields.' using detail = jsonb_build_object('issues', v_issues)::text;
  end if;
  update public.academic_announcements
     set title = v_title, body = v_body, pinned = v_pinned, status = v_status, publish_at = v_at,
         version = version + 1, updated_at = v_now
   where id = v_id;
  perform public.admin__log('teacher:' || v_teacher, 'announcement.update', v_title);
  return jsonb_build_array(public.academic__portal_ann_json(v_id));
end;
$$;

create or replace function public.teacher_portal_pin_announcement(p_id uuid, p_pinned boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_status text;
  v_title text;
begin
  select n.status, n.title into v_status, v_title from public.academic_announcements n
   where n.id = p_id and n.teacher_id = v_teacher for update;
  if v_status is null then raise exception '[NOT_FOUND] That announcement is not yours.'; end if;
  if v_status = 'archived' then raise exception '[VALIDATION] Archived announcements cannot be pinned.'; end if;
  update public.academic_announcements set pinned = coalesce(p_pinned, false), version = version + 1, updated_at = clock_timestamp()
   where id = p_id;
  perform public.admin__log('teacher:' || v_teacher, 'announcement.pin', v_title || case when p_pinned then ' · pinned' else ' · unpinned' end);
  return public.academic__portal_ann_json(p_id);
end;
$$;

create or replace function public.teacher_portal_archive_announcement(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_status text;
  v_title text;
begin
  select n.status, n.title into v_status, v_title from public.academic_announcements n
   where n.id = p_id and n.teacher_id = v_teacher for update;
  if v_status is null then raise exception '[NOT_FOUND] That announcement is not yours.'; end if;
  if v_status = 'archived' then return public.academic__portal_ann_json(p_id); end if;
  update public.academic_announcements set status = 'archived', pinned = false, version = version + 1, updated_at = clock_timestamp()
   where id = p_id;
  perform public.admin__log('teacher:' || v_teacher, 'announcement.archive', v_title);
  return public.academic__portal_ann_json(p_id);
end;
$$;

create or replace function public.teacher_portal_delete_announcement(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_status text;
  v_title text;
begin
  select n.status, n.title into v_status, v_title from public.academic_announcements n
   where n.id = p_id and n.teacher_id = v_teacher for update;
  if v_status is null then raise exception '[NOT_FOUND] That announcement is not yours.'; end if;
  if v_status <> 'draft' then
    raise exception '[VALIDATION] Only drafts can be deleted. Archive a published announcement instead.';
  end if;
  delete from public.academic_announcements where id = p_id;
  perform public.admin__log('teacher:' || v_teacher, 'announcement.delete', v_title);
  return jsonb_build_object('deleted', true);
end;
$$;

-- ---------------------------------------------------------------------
-- Student Directory (students enrolled in the teacher's classes)
-- ---------------------------------------------------------------------
-- p: { classId?, q?, status?: enrolled|dropped|inactive, sort?: name|studentNo|section|average, page?, pageSize? }
create or replace function public.teacher_portal_list_students(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_class uuid;
  v_q text := lower(btrim(coalesce(p->>'q', '')));
  v_status text := coalesce(p->>'status', '');
  v_sort text := coalesce(nullif(p->>'sort', ''), 'name');
  v_page integer := case when coalesce(p->>'page', '') ~ '^[0-9]{1,6}$' then greatest((p->>'page')::integer, 1) else 1 end;
  v_size integer := case when coalesce(p->>'pageSize', '') ~ '^[0-9]{1,3}$' then least(greatest((p->>'pageSize')::integer, 1), 100) else 20 end;
  v_now timestamptz := clock_timestamp();
  v_all jsonb;
begin
  if coalesce(p->>'classId', '') <> '' then
    v_class := public.academic__portal_uuid(p->>'classId');
    if v_class is null or not exists (select 1 from public.academic__portal_classes(v_teacher, false) pc where pc.class_id = v_class) then
      raise exception '[NOT_FOUND] That class is not one of your active classes.';
    end if;
  end if;

  with cls as (
    select * from public.academic__portal_classes(v_teacher, false)
  ), en as (
    select distinct on (e.class_id, e.student_id) e.class_id, e.student_id, e.status
      from public.academic_enrollments e
      join cls on cls.class_id = e.class_id
     order by e.class_id, e.student_id, (e.status = 'active') desc, e.joined_at desc
  ), ex as (
    select x.id, x.class_id, x.document
      from public.academic_exams x
      join cls on cls.class_id = x.class_id
     where public.academic__portal_was_published(x.id, x.status)
       and public.academic__portal_ts(x.document->>'availableAt') <= v_now
  ), res as (
    select en.student_id, la.done, la.pct
      from en
      join ex on ex.class_id = en.class_id
      left join lateral (
        select true as done, public.academic__portal_attempt_pct(ex.document, t.auto_scores, t.manual_scores) as pct
          from public.academic_exam_attempts t
         where t.exam_id = ex.id and t.student_id = en.student_id and t.status = 'submitted'
         order by t.attempt_no desc limit 1
      ) la on true
     where en.status = 'active'
  ), part as (
    select res.student_id, count(*) as total, count(*) filter (where res.done) as taken, round(avg(res.pct)) as avg
      from res group by res.student_id
  ), agg as (
    select s.student_id, s.last_name, s.first_name, s.section, s.program, s.year_level, s.email, s.status as ms,
           bool_or(en.status = 'active') as active_any,
           bool_or(en.class_id = v_class) as in_class,
           jsonb_agg(jsonb_build_object('classId', en.class_id, 'label', cls.label) order by cls.label)
             filter (where en.status = 'active') as classes
      from en
      join cls on cls.class_id = en.class_id
      join public.student_masterlist s on s.student_id = en.student_id
     group by s.student_id
  ), shaped as (
    select agg.*, case when not agg.active_any then 'dropped' when agg.ms = 'enrolled' then 'enrolled' else 'inactive' end as est,
           part.total, part.taken, part.avg
      from agg left join part on part.student_id = agg.student_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'studentNo', x.student_id, 'fullName', x.last_name || ', ' || x.first_name, 'gmail', x.email,
           'section', x.section, 'program', x.program, 'yearLevel', x.year_level, 'enrollmentStatus', x.est,
           'classes', coalesce(x.classes, '[]'::jsonb),
           'participation', jsonb_build_object('taken', coalesce(x.taken, 0), 'total', coalesce(x.total, 0), 'average', x.avg))
         order by case when v_sort = 'studentNo' then x.student_id
                       when v_sort = 'section' then lower(x.section) end,
                  case when v_sort = 'average' then coalesce(x.avg, -1) end desc,
                  lower(x.last_name), lower(x.first_name), x.student_id), '[]'::jsonb)
    into v_all
    from shaped x
   where (v_class is null or x.in_class)
     and (v_status = '' or x.est = v_status)
     and (v_q = '' or position(v_q in lower(x.student_id || ' ' || x.last_name || ' ' || x.first_name || ' '
                                         || x.first_name || ' ' || x.last_name || ' ' || x.email || ' ' || x.section)) > 0);

  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(t.value order by t.ord) from jsonb_array_elements(v_all) with ordinality as t(value, ord)
                        where t.ord > (v_page - 1) * v_size and t.ord <= v_page * v_size), '[]'::jsonb),
    'total', jsonb_array_length(v_all), 'page', v_page, 'pageSize', v_size);
end;
$$;

create or replace function public.teacher_portal_get_student(p_student_no text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_no text := upper(btrim(coalesce(p_student_no, '')));
  v_student jsonb;
  v_subjects jsonb := '[]'::jsonb;
  v_class_id uuid;
  v_label text;
  v_title text;
  v_closed boolean;
  v_exams jsonb;
begin
  select jsonb_build_object('studentNo', s.student_id, 'fullName', s.last_name || ', ' || s.first_name,
           'program', s.program, 'yearLevel', s.year_level, 'section', s.section, 'gmail', s.email,
           'enrollmentStatus', case
             when not exists (select 1 from public.academic_enrollments e
                                join public.academic__portal_classes(v_teacher, false) pc on pc.class_id = e.class_id
                               where e.student_id = s.student_id and e.status = 'active') then 'dropped'
             when s.status = 'enrolled' then 'enrolled' else 'inactive' end)
    into v_student
    from public.student_masterlist s
   where s.student_id = v_no
     and exists (select 1 from public.academic_enrollments e
                   join public.academic__portal_classes(v_teacher, true) pc on pc.class_id = e.class_id
                  where e.student_id = s.student_id);
  if v_student is null then raise exception '[NOT_FOUND] That student is not enrolled in any of your classes.'; end if;

  for v_class_id, v_label, v_title, v_closed in
    select pc.class_id, pc.label, pc.subject_name, pc.class_status = 'closed'
      from public.academic__portal_classes(v_teacher, true) pc
     where exists (select 1 from public.academic_enrollments e where e.class_id = pc.class_id and e.student_id = v_no)
     order by pc.class_status, pc.label
  loop
    v_exams := public.academic__portal_student_exams(v_class_id, v_no);
    v_subjects := v_subjects || jsonb_build_array(jsonb_build_object(
      'classId', v_class_id, 'classLabel', v_label, 'subjectTitle', v_title, 'classArchived', v_closed,
      'summary', jsonb_build_object(
        'taken', (select count(*) from jsonb_array_elements(v_exams) as e(v) where e.v->>'state' = 'submitted'),
        'total', (select count(*) from jsonb_array_elements(v_exams) as e(v) where e.v->>'state' <> 'upcoming'),
        'average', (select round(avg((e.v->>'percentage')::numeric)) from jsonb_array_elements(v_exams) as e(v)
                     where jsonb_typeof(e.v->'percentage') = 'number')),
      'exams', v_exams));
  end loop;

  perform public.admin__log('teacher:' || v_teacher, 'student.view', v_no);
  return jsonb_build_object('student', v_student, 'subjects', v_subjects);
end;
$$;

-- ---------------------------------------------------------------------
-- Reports (one subject, optionally one class)
-- ---------------------------------------------------------------------
create or replace function public.teacher_portal_report(p_subject_id text, p_class_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_code text := upper(btrim(coalesce(p_subject_id, '')));
  v_title text;
  v_scope text := 'All my sections';
  v_now timestamptz := clock_timestamp();
  v_body jsonb;
begin
  select max(a.subject_name) into v_title from public.academic_assignments a
   where a.teacher_id = v_teacher and a.status = 'active' and a.subject_code = v_code;
  if v_title is null then raise exception '[NOT_FOUND] That subject is not assigned to you.'; end if;
  if p_class_id is not null then
    select pc.label into v_scope from public.academic__portal_classes(v_teacher, false) pc
     where pc.class_id = p_class_id and pc.subject_code = v_code;
    if v_scope is null then raise exception '[NOT_FOUND] That class is not one of your sections in this subject.'; end if;
  end if;

  with cls as (
    select pc.class_id, pc.label from public.academic__portal_classes(v_teacher, false) pc
     where pc.subject_code = v_code and (p_class_id is null or pc.class_id = p_class_id)
  ), ros as (
    select e.class_id, e.student_id from public.academic_enrollments e
      join cls on cls.class_id = e.class_id where e.status = 'active'
  ), ex as (
    select x.id, x.class_id, cls.label, x.document,
           public.academic__portal_ts(x.document->>'availableAt') as av,
           public.academic__portal_ts(x.document->>'deadline') as dl
      from public.academic_exams x join cls on cls.class_id = x.class_id
     where public.academic__portal_was_published(x.id, x.status)
       and public.academic__portal_ts(x.document->>'availableAt') <= v_now
  ), sub as (
    select ex.id as exam_id, ros.student_id, la.pct
      from ex join ros on ros.class_id = ex.class_id
      join lateral (
        select public.academic__portal_attempt_pct(ex.document, t.auto_scores, t.manual_scores) as pct
          from public.academic_exam_attempts t
         where t.exam_id = ex.id and t.student_id = ros.student_id and t.status = 'submitted'
         order by t.attempt_no desc limit 1
      ) la on true
  ), exr as (
    select ex.id, ex.class_id, ex.label, ex.document, ex.av, ex.dl,
           (select count(*) from ros where ros.class_id = ex.class_id) as enrolled,
           (select count(*) from sub where sub.exam_id = ex.id) as submitted,
           (select count(sub.pct) from sub where sub.exam_id = ex.id) as graded,
           (select round(avg(sub.pct)) from sub where sub.exam_id = ex.id) as average,
           (select round(max(sub.pct)) from sub where sub.exam_id = ex.id) as highest,
           (select round(min(sub.pct)) from sub where sub.exam_id = ex.id) as lowest
      from ex
  ), str as (
    select ros.student_id, ros.class_id, cls.label,
           (select count(*) from ex where ex.class_id = ros.class_id) as total,
           (select count(*) from sub join ex on ex.id = sub.exam_id
             where sub.student_id = ros.student_id and ex.class_id = ros.class_id) as taken,
           (select count(*) from ex where ex.class_id = ros.class_id and ex.dl < v_now
               and not exists (select 1 from sub where sub.exam_id = ex.id and sub.student_id = ros.student_id)) as missing,
           (select round(avg(sub.pct)) from sub join ex on ex.id = sub.exam_id
             where sub.student_id = ros.student_id and ex.class_id = ros.class_id) as average
      from ros join cls on cls.class_id = ros.class_id
  ), mis as (
    select ros.student_id, ex.label, ex.document->>'title' as title, ex.av
      from ex join ros on ros.class_id = ex.class_id
     where ex.dl < v_now and not exists (select 1 from sub where sub.exam_id = ex.id and sub.student_id = ros.student_id)
  )
  select jsonb_build_object(
    'totals', jsonb_build_object(
      'classes', (select count(*) from cls),
      'students', (select count(*) from str),
      'exams', (select count(*) from exr),
      'participation', (select case when sum(exr.enrolled) > 0 then round(sum(exr.submitted) / sum(exr.enrolled) * 100) end from exr),
      'average', (select round(avg(exr.average)) from exr where exr.average is not null),
      'missing', (select count(*) from mis)),
    'exams', coalesce((select jsonb_agg(jsonb_build_object(
        'examId', exr.id, 'title', exr.document->>'title', 'type', exr.document->>'type', 'classLabel', exr.label,
        'closed', coalesce(exr.dl < v_now, false), 'enrolled', exr.enrolled, 'submitted', exr.submitted,
        'completion', case when exr.enrolled > 0 then round(exr.submitted::numeric / exr.enrolled * 100) else 0 end,
        'graded', exr.graded, 'average', exr.average, 'highest', exr.highest, 'lowest', exr.lowest)
        order by exr.av) from exr), '[]'::jsonb),
    'classes', coalesce((select jsonb_agg(jsonb_build_object(
        'classId', cls.class_id, 'classLabel', cls.label,
        'students', (select count(*) from ros where ros.class_id = cls.class_id),
        'exams', (select count(*) from exr where exr.class_id = cls.class_id),
        'participation', (select case when sum(exr.enrolled) > 0 then round(sum(exr.submitted) / sum(exr.enrolled) * 100) end
                            from exr where exr.class_id = cls.class_id),
        'average', (select round(avg(exr.average)) from exr where exr.class_id = cls.class_id and exr.average is not null))
        order by cls.label) from cls), '[]'::jsonb),
    'students', coalesce((select jsonb_agg(jsonb_build_object(
        'studentNo', str.student_id, 'fullName', s.last_name || ', ' || s.first_name, 'classLabel', str.label,
        'taken', str.taken, 'total', str.total, 'missing', str.missing, 'average', str.average)
        order by coalesce(str.average, 101), lower(s.last_name), lower(s.first_name))
        from str join public.student_masterlist s on s.student_id = str.student_id), '[]'::jsonb),
    'missing', coalesce((select jsonb_agg(jsonb_build_object(
        'studentNo', mis.student_id, 'fullName', s.last_name || ', ' || s.first_name, 'classLabel', mis.label, 'examTitle', mis.title)
        order by mis.av, lower(s.last_name)) from mis join public.student_masterlist s on s.student_id = mis.student_id), '[]'::jsonb),
    'distribution', jsonb_build_array(
      jsonb_build_object('label', '90–100%', 'count', (select count(*) from sub where sub.pct >= 90)),
      jsonb_build_object('label', '80–89%', 'count', (select count(*) from sub where sub.pct >= 80 and sub.pct < 90)),
      jsonb_build_object('label', '70–79%', 'count', (select count(*) from sub where sub.pct >= 70 and sub.pct < 80)),
      jsonb_build_object('label', '60–69%', 'count', (select count(*) from sub where sub.pct >= 60 and sub.pct < 70)),
      jsonb_build_object('label', 'Below 60%', 'count', (select count(*) from sub where sub.pct < 60)))
  ) into v_body;

  perform public.admin__log('teacher:' || v_teacher, 'report.view', v_code || case when p_class_id is null then '' else ' · ' || v_scope end);
  return v_body || jsonb_build_object(
    'subject', jsonb_build_object('id', v_code, 'code', v_code, 'title', v_title),
    'scope', v_scope, 'generatedAt', v_now);
end;
$$;

-- ---------------------------------------------------------------------
-- Appeal Center (teacher side; administrators review them)
-- ---------------------------------------------------------------------
create or replace function public.teacher_portal_list_appeals()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
begin
  return coalesce((select jsonb_agg(public.academic__portal_appeal_json(x.reference) order by x.updated_at desc)
                     from public.academic_teacher_appeals x where x.teacher_id = v_teacher), '[]'::jsonb);
end;
$$;

create or replace function public.teacher_portal_get_appeal(p_reference text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_ref text := upper(btrim(coalesce(p_reference, '')));
begin
  if not exists (select 1 from public.academic_teacher_appeals x where x.reference = v_ref and x.teacher_id = v_teacher) then
    raise exception '[NOT_FOUND] That appeal is not yours.';
  end if;
  return public.academic__portal_appeal_json(v_ref);
end;
$$;

-- p: { category, subjectId?, classId?, examId?, studentNo?, description, attachmentName?, idempotencyKey }
create or replace function public.teacher_portal_submit_appeal(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_cat text := coalesce(p->>'category', '');
  v_desc text := btrim(coalesce(p->>'description', ''));
  v_code text := nullif(upper(btrim(coalesce(p->>'subjectId', ''))), '');
  v_class uuid;
  v_exam uuid;
  v_student text := nullif(upper(btrim(coalesce(p->>'studentNo', ''))), '');
  v_att text := nullif(btrim(coalesce(p->>'attachmentName', '')), '');
  v_request jsonb;
  v_replay jsonb;
  v_ref text;
  v_bytes bytea;
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_now timestamptz := clock_timestamp();
  v_label text;
begin
  v_label := case v_cat
    when 'subject-assignment' then 'Incorrect subject assignment'
    when 'enrollment' then 'Incorrect student enrollment'
    when 'exam-approval' then 'Examination approval issue'
    when 'schedule-conflict' then 'Schedule conflict'
    when 'permission' then 'Request for additional permissions'
    when 'technical' then 'Technical problem'
    when 'record-correction' then 'Academic record correction'
    when 'exam-irregularity' then 'Examination irregularity' end;
  if v_label is null then raise exception '[VALIDATION] Choose a category.'; end if;
  if length(v_desc) < 20 or length(v_desc) > 2000 then
    raise exception '[VALIDATION] Describe the issue in 20 to 2000 characters.';
  end if;
  if v_att is not null and length(v_att) > 120 then raise exception '[VALIDATION] The attachment name can be at most 120 characters.'; end if;
  if v_student is not null and v_student !~ '^[A-Z0-9][A-Z0-9-]{3,19}$' then
    raise exception '[VALIDATION] Enter a valid student number.';
  end if;
  if v_code is not null and not exists (select 1 from public.academic_assignments a
                                          where a.teacher_id = v_teacher and a.status = 'active' and a.subject_code = v_code) then
    raise exception '[NOT_FOUND] That subject is not assigned to you.';
  end if;
  if coalesce(p->>'classId', '') <> '' then
    v_class := public.academic__portal_uuid(p->>'classId');
    if v_class is null or not exists (select 1 from public.academic__portal_classes(v_teacher, true) pc where pc.class_id = v_class) then
      raise exception '[NOT_FOUND] That class is not yours.';
    end if;
  end if;
  if coalesce(p->>'examId', '') <> '' then
    v_exam := public.academic__portal_uuid(p->>'examId');
    if v_exam is null or not exists (select 1 from public.academic_exams x where x.id = v_exam and x.teacher_id = v_teacher) then
      raise exception '[NOT_FOUND] That examination is not yours.';
    end if;
  end if;
  if v_cat = 'record-correction' and (v_exam is null or v_student is null) then
    raise exception '[VALIDATION] An academic record correction needs the examination and the student number.';
  end if;

  v_request := jsonb_build_object('category', v_cat, 'subject', v_code, 'class', v_class, 'exam', v_exam,
                                  'student', v_student, 'description', v_desc, 'attachment', v_att);
  v_replay := public.academic_exam__idempotency_get('teacher', v_teacher, p->>'idempotencyKey', 'submitAppeal', v_request);
  if v_replay is not null then return public.academic__portal_appeal_json(v_replay->>'reference'); end if;

  loop
    v_bytes := extensions.gen_random_bytes(6);
    v_ref := 'TAP-';
    for i in 0..5 loop
      v_ref := v_ref || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
    end loop;
    exit when not exists (select 1 from public.academic_teacher_appeals x where x.reference = v_ref);
  end loop;

  insert into public.academic_teacher_appeals(reference, teacher_id, category, subject_code, class_id, exam_id, student_no,
                                              description, attachment_name, status, history, submitted_at, updated_at)
  values (v_ref, v_teacher, v_cat, v_code, v_class, v_exam, v_student, v_desc, v_att, 'submitted',
          jsonb_build_array(jsonb_build_object('at', v_now, 'status', 'submitted', 'by', 'You', 'note', 'Appeal submitted.')),
          v_now, v_now);
  perform public.academic__portal_notify(v_teacher, 'appeal', 'normal', 'Appeal ' || v_ref || ' submitted',
    v_label || ' · the administrator will review it.', null, null, v_ref, true);
  perform public.academic_exam__idempotency_save('teacher', v_teacher, p->>'idempotencyKey', 'submitAppeal', v_request,
    jsonb_build_object('reference', v_ref));
  perform public.admin__log('teacher:' || v_teacher, 'appeal.submit', v_ref || ' · ' || v_label);
  return public.academic__portal_appeal_json(v_ref);
end;
$$;

create or replace function public.teacher_portal_respond_appeal(p_reference text, p_message text, p_attachment_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_ref text := upper(btrim(coalesce(p_reference, '')));
  v_msg text := btrim(coalesce(p_message, ''));
  v_att text := nullif(btrim(coalesce(p_attachment_name, '')), '');
  v_status text;
begin
  select x.status into v_status from public.academic_teacher_appeals x
   where x.reference = v_ref and x.teacher_id = v_teacher for update;
  if v_status is null then raise exception '[NOT_FOUND] That appeal is not yours.'; end if;
  if v_status <> 'info-requested' then raise exception '[VALIDATION] This appeal is not waiting for your reply.'; end if;
  if length(v_msg) < 1 or length(v_msg) > 2000 then raise exception '[VALIDATION] Write a reply of at most 2000 characters.'; end if;
  if v_att is not null and length(v_att) > 120 then raise exception '[VALIDATION] The attachment name can be at most 120 characters.'; end if;
  perform set_config('academic.appeal_actor', 'teacher', true);
  update public.academic_teacher_appeals
     set status = 'under-review', updated_at = clock_timestamp(),
         history = history || jsonb_build_array(jsonb_build_object('at', clock_timestamp(), 'status', 'under-review', 'by', 'You',
                     'note', v_msg || case when v_att is null then '' else ' (attachment: ' || v_att || ')' end))
   where reference = v_ref;
  perform set_config('academic.appeal_actor', '', true);
  perform public.admin__log('teacher:' || v_teacher, 'appeal.respond', v_ref);
  return public.academic__portal_appeal_json(v_ref);
end;
$$;

-- An administrator's status change on an appeal notifies the teacher.
create or replace function public.academic__portal_on_appeal_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status is distinct from old.status and coalesce(current_setting('academic.appeal_actor', true), '') <> 'teacher' then
    perform public.academic__portal_notify(new.teacher_id, 'appeal',
      case when new.status = 'info-requested' then 'high' else 'normal' end,
      'Appeal ' || new.reference || ' ' || case new.status
        when 'under-review' then 'is under review' when 'info-requested' then 'needs more information'
        when 'approved' then 'was approved' when 'rejected' then 'was not approved'
        when 'resolved' then 'was resolved' else new.status end,
      coalesce(new.admin_response, ''), null, null, new.reference, false);
  end if;
  return new;
end;
$$;

drop trigger if exists academic_teacher_appeals_status_notify on public.academic_teacher_appeals;
create trigger academic_teacher_appeals_status_notify
  after update of status on public.academic_teacher_appeals
  for each row execute function public.academic__portal_on_appeal_status();

-- A student's submission notifies the examination's teacher (collapsed per exam while unread).
create or replace function public.academic__portal_on_submission()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text;
  v_title text;
  v_class uuid;
  v_note uuid;
begin
  if new.status = 'submitted' and old.status is distinct from 'submitted' then
    select x.teacher_id, x.document->>'title', x.class_id into v_teacher, v_title, v_class
      from public.academic_exams x where x.id = new.exam_id;
    if v_teacher is null then return new; end if;
    select n.id into v_note from public.academic_teacher_notifications n
     where n.teacher_id = v_teacher and n.type = 'submission' and n.exam_id = new.exam_id and n.read_at is null
     order by n.created_at desc limit 1;
    if v_note is not null then
      update public.academic_teacher_notifications
         set item_count = item_count + 1, created_at = clock_timestamp(),
             body = (item_count + 1)::text || ' new submissions since you last checked.'
       where id = v_note;
    else
      perform public.academic__portal_notify(v_teacher, 'submission', 'normal',
        'New submission: ' || coalesce(nullif(v_title, ''), 'Examination'),
        '1 new submission since you last checked.', new.exam_id, v_class, null, false);
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists academic_exam_attempts_submission_notify on public.academic_exam_attempts;
create trigger academic_exam_attempts_submission_notify
  after update of status on public.academic_exam_attempts
  for each row execute function public.academic__portal_on_submission();

-- ---------------------------------------------------------------------
-- Examination codes
-- ---------------------------------------------------------------------
create or replace function public.teacher_list_exam_codes(p_exam_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
begin
  if not exists (select 1 from public.academic_exams x where x.id = p_exam_id and x.teacher_id = v_teacher) then
    raise exception '[NOT_FOUND] This examination is not assigned to your account.';
  end if;
  return coalesce((select jsonb_agg(public.academic__portal_code_json(k.id) order by k.created_at desc)
                     from public.academic_exam_codes k where k.exam_id = p_exam_id), '[]'::jsonb);
end;
$$;

-- p: { expiresAt, singleUse, maxUses?, idempotencyKey } -> { code, plain }
create or replace function public.teacher_generate_exam_code(p_exam_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_status text;
  v_document jsonb;
  v_class uuid;
  v_exp timestamptz := public.academic__portal_ts(p->>'expiresAt');
  v_deadline timestamptz;
  v_single boolean := coalesce(p->'singleUse' = 'true'::jsonb, false);
  v_max integer;
  v_request jsonb;
  v_replay jsonb;
  v_key text;
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea;
  v_code text;
  v_hash bytea;
  v_id uuid;
begin
  select x.status, x.document, x.class_id into v_status, v_document, v_class
    from public.academic_exams x where x.id = p_exam_id and x.teacher_id = v_teacher for update;
  if v_status is null then raise exception '[NOT_FOUND] This examination is not assigned to your account.'; end if;
  if v_status not in ('approved', 'published') then
    raise exception '[VALIDATION] Codes are available once the examination is ready or published.';
  end if;
  if not exists (select 1 from public.academic__portal_classes(v_teacher, false) pc where pc.class_id = v_class) then
    raise exception '[VALIDATION] This examination belongs to an archived class.';
  end if;
  v_deadline := public.academic__portal_ts(v_document->>'deadline');
  if v_exp is null or v_exp <= clock_timestamp() then
    raise exception '[VALIDATION] Choose an expiry time in the future.';
  end if;
  if v_deadline is not null and v_exp > v_deadline + interval '1 day' then
    raise exception '[VALIDATION] A code can expire at most one day after the examination closes.';
  end if;
  if coalesce(p->>'maxUses', '') <> '' then
    if (p->>'maxUses') !~ '^[0-9]{1,4}$' or (p->>'maxUses')::integer not between 1 and 5000 then
      raise exception '[VALIDATION] Maximum uses must be a whole number from 1 to 5000.';
    end if;
    v_max := (p->>'maxUses')::integer;
  end if;

  v_request := jsonb_build_object('examId', p_exam_id, 'expiresAt', v_exp, 'singleUse', v_single, 'maxUses', v_max);
  v_replay := public.academic_exam__idempotency_get('teacher', v_teacher, p->>'idempotencyKey', 'generateExamCode', v_request);
  v_key := public.academic__code_key();
  if v_replay is not null then
    select extensions.pgp_sym_decrypt(k.code_ciphertext, v_key) into v_code
      from public.academic_exam_codes k where k.id = (v_replay->>'codeId')::uuid;
    return jsonb_build_object('code', public.academic__portal_code_json((v_replay->>'codeId')::uuid), 'plain', v_code);
  end if;

  for v_try in 1..10 loop
    v_bytes := extensions.gen_random_bytes(8);
    v_code := '';
    for i in 0..7 loop
      v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
    end loop;
    v_hash := extensions.digest(convert_to(v_code, 'UTF8'), 'sha256');
    exit when not exists (select 1 from public.academic_exam_codes k where k.code_hash = v_hash);
    v_code := null;
  end loop;
  if v_code is null then raise exception '[SERVICE_UNAVAILABLE] Could not generate a unique code. Try again.'; end if;

  insert into public.academic_exam_codes(exam_id, code_hash, code_ciphertext, last2, single_use, max_uses, expires_at, created_by)
  values (p_exam_id, v_hash, extensions.pgp_sym_encrypt(v_code, v_key, 'cipher-algo=aes256,compress-algo=0'),
          right(v_code, 2), v_single, v_max, v_exp, v_teacher)
  returning id into v_id;
  perform public.academic_exam__idempotency_save('teacher', v_teacher, p->>'idempotencyKey', 'generateExamCode', v_request,
    jsonb_build_object('codeId', v_id));
  perform public.admin__log('teacher:' || v_teacher, 'exam.code.generate', coalesce(v_document->>'title', '') || ' · ••••••' || right(v_code, 2));
  return jsonb_build_object('code', public.academic__portal_code_json(v_id), 'plain', v_code);
end;
$$;

create or replace function public.teacher_reveal_exam_code(p_code_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_cipher bytea;
  v_status text;
  v_title text;
  v_plain text;
begin
  select k.code_ciphertext, k.status, x.document->>'title' into v_cipher, v_status, v_title
    from public.academic_exam_codes k join public.academic_exams x on x.id = k.exam_id
   where k.id = p_code_id and x.teacher_id = v_teacher;
  if v_status is null then raise exception '[NOT_FOUND] That code is not yours.'; end if;
  if v_status = 'revoked' then raise exception '[VALIDATION] A revoked code cannot be shown.'; end if;
  v_plain := extensions.pgp_sym_decrypt(v_cipher, public.academic__code_key());
  perform public.admin__log('teacher:' || v_teacher, 'exam.code.reveal', coalesce(v_title, '') || ' · ••••••' || right(v_plain, 2));
  return jsonb_build_object('plain', v_plain);
end;
$$;

create or replace function public.teacher_set_exam_code_active(p_code_id uuid, p_active boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_view jsonb;
  v_title text;
begin
  select public.academic__portal_code_json(k.id), x.document->>'title' into v_view, v_title
    from public.academic_exam_codes k join public.academic_exams x on x.id = k.exam_id
   where k.id = p_code_id and x.teacher_id = v_teacher;
  if v_view is null then raise exception '[NOT_FOUND] That code is not yours.'; end if;
  if v_view->>'status' = 'revoked' then raise exception '[VALIDATION] A revoked code cannot be changed.'; end if;
  if p_active and v_view->>'status' in ('expired', 'used') then
    raise exception '[VALIDATION] This code has expired or reached its use limit. Generate a new code.';
  end if;
  update public.academic_exam_codes set status = case when p_active then 'active' else 'inactive' end where id = p_code_id;
  perform public.admin__log('teacher:' || v_teacher, case when p_active then 'exam.code.activate' else 'exam.code.deactivate' end,
    coalesce(v_title, '') || ' · ' || (v_view->>'masked'));
  return public.academic__portal_code_json(p_code_id);
end;
$$;

create or replace function public.teacher_revoke_exam_code(p_code_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_status text;
  v_title text;
begin
  select k.status, x.document->>'title' into v_status, v_title
    from public.academic_exam_codes k join public.academic_exams x on x.id = k.exam_id
   where k.id = p_code_id and x.teacher_id = v_teacher;
  if v_status is null then raise exception '[NOT_FOUND] That code is not yours.'; end if;
  if v_status <> 'revoked' then
    update public.academic_exam_codes set status = 'revoked', revoked_at = clock_timestamp() where id = p_code_id;
    perform public.admin__log('teacher:' || v_teacher, 'exam.code.revoke', coalesce(v_title, ''));
  end if;
  return public.academic__portal_code_json(p_code_id);
end;
$$;

-- Student: unlock a code-protected examination once. Wrong guesses are
-- counted (10 per 15 minutes) and answered without raising, so they stay counted.
create or replace function public.student_unlock_exam(p_exam_id uuid, p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_class uuid;
  v_id uuid;
  v_view jsonb;
begin
  select e.class_id into v_class
    from public.academic_exams e
    join public.academic_classes c on c.id = e.class_id and c.status = 'active'
    join public.academic_assignments a on a.id = c.assignment_id and a.status = 'active'
   where e.id = p_exam_id and e.status = 'published'
     and exists (select 1 from public.academic_enrollments en
                  where en.class_id = e.class_id and en.student_id = v_student and en.status = 'active')
     and public.academic__eligible_student(e.class_id, v_student);
  if v_class is null then raise exception '[NOT_FOUND] This examination is not available to your account.'; end if;
  if exists (select 1 from public.academic_exam_unlocks u where u.exam_id = p_exam_id and u.student_id = v_student) then
    return jsonb_build_object('unlocked', true);
  end if;
  if (select count(*) from public.academic_exam_code_failures f
       where f.student_id = v_student and f.at > clock_timestamp() - interval '15 minutes') >= 10 then
    raise exception '[RATE_LIMITED] Too many incorrect codes. Wait 15 minutes and try again.';
  end if;

  select k.id into v_id from public.academic_exam_codes k
   where k.exam_id = p_exam_id and k.code_hash = extensions.digest(convert_to(v_code, 'UTF8'), 'sha256')
   for update;
  if v_id is null then
    insert into public.academic_exam_code_failures(student_id) values (v_student);
    return jsonb_build_object('unlocked', false, 'error', 'EXAM_CODE_INVALID',
      'message', 'That code is not valid for this examination. Check it with your teacher.');
  end if;
  v_view := public.academic__portal_code_json(v_id);
  if v_view->>'status' <> 'active' then
    return jsonb_build_object('unlocked', false, 'error', 'EXAM_CODE_INACTIVE',
      'message', case v_view->>'status'
        when 'expired' then 'This code has expired. Ask your teacher for a new code.'
        when 'used' then 'This code has reached its use limit. Ask your teacher for a new code.'
        else 'This code is not active. Ask your teacher for a new code.' end);
  end if;
  insert into public.academic_exam_unlocks(exam_id, student_id, code_id) values (p_exam_id, v_student, v_id);
  update public.academic_exam_codes set uses = uses + 1 where id = v_id;
  insert into public.academic_audit_events(actor_portal, actor_id, action, class_id, student_id, details)
    values ('student', v_student, 'exam.unlocked', v_class, v_student, jsonb_build_object('examId', p_exam_id));
  return jsonb_build_object('unlocked', true);
end;
$$;

-- No new attempt on a code-protected examination without an unlock.
create or replace function public.academic__portal_require_code()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.academic_exams x where x.id = new.exam_id and x.document->'codeRequired' = 'true'::jsonb)
     and not exists (select 1 from public.academic_exam_unlocks u where u.exam_id = new.exam_id and u.student_id = new.student_id) then
    raise exception '[EXAM_CODE_REQUIRED] Enter the examination code from your teacher to start.';
  end if;
  return new;
end;
$$;

drop trigger if exists academic_exam_attempts_require_code on public.academic_exam_attempts;
create trigger academic_exam_attempts_require_code
  before insert on public.academic_exam_attempts
  for each row execute function public.academic__portal_require_code();

-- Publishing a code-protected examination is now supported.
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

-- ---------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------
revoke all on function public.academic__portal_ts(text) from public, anon, authenticated;
revoke all on function public.academic__portal_uuid(text) from public, anon, authenticated;
revoke all on function public.academic__portal_exam_total(jsonb) from public, anon, authenticated;
revoke all on function public.academic__portal_attempt_pct(jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.academic__portal_classes(text, boolean) from public, anon, authenticated;
revoke all on function public.academic__portal_was_published(uuid, text) from public, anon, authenticated;
revoke all on function public.academic__portal_ann_json(uuid) from public, anon, authenticated;
revoke all on function public.academic__portal_appeal_json(text) from public, anon, authenticated;
revoke all on function public.academic__portal_note_json(uuid) from public, anon, authenticated;
revoke all on function public.academic__portal_code_json(uuid) from public, anon, authenticated;
revoke all on function public.academic__portal_notify(text, text, text, text, text, uuid, uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.academic__portal_activity(text, integer, integer, text, text) from public, anon, authenticated;
revoke all on function public.academic__portal_student_exams(uuid, text) from public, anon, authenticated;
revoke all on function public.academic__portal_on_appeal_status() from public, anon, authenticated;
revoke all on function public.academic__portal_on_submission() from public, anon, authenticated;
revoke all on function public.academic__portal_require_code() from public, anon, authenticated;

revoke all on function public.teacher_portal_list_subjects() from public, anon, authenticated;
revoke all on function public.teacher_portal_get_subject(text) from public, anon, authenticated;
revoke all on function public.teacher_portal_dashboard(text) from public, anon, authenticated;
revoke all on function public.teacher_portal_unread_count() from public, anon, authenticated;
revoke all on function public.teacher_portal_list_notifications(text, boolean) from public, anon, authenticated;
revoke all on function public.teacher_portal_mark_notifications_read(jsonb) from public, anon, authenticated;
revoke all on function public.teacher_portal_list_activity(integer, integer, text, text) from public, anon, authenticated;
revoke all on function public.teacher_portal_list_announcements() from public, anon, authenticated;
revoke all on function public.teacher_portal_save_announcement(jsonb) from public, anon, authenticated;
revoke all on function public.teacher_portal_pin_announcement(uuid, boolean) from public, anon, authenticated;
revoke all on function public.teacher_portal_archive_announcement(uuid) from public, anon, authenticated;
revoke all on function public.teacher_portal_delete_announcement(uuid) from public, anon, authenticated;
revoke all on function public.teacher_portal_list_students(jsonb) from public, anon, authenticated;
revoke all on function public.teacher_portal_get_student(text) from public, anon, authenticated;
revoke all on function public.teacher_portal_report(text, uuid) from public, anon, authenticated;
revoke all on function public.teacher_portal_list_appeals() from public, anon, authenticated;
revoke all on function public.teacher_portal_get_appeal(text) from public, anon, authenticated;
revoke all on function public.teacher_portal_submit_appeal(jsonb) from public, anon, authenticated;
revoke all on function public.teacher_portal_respond_appeal(text, text, text) from public, anon, authenticated;
revoke all on function public.teacher_list_exam_codes(uuid) from public, anon, authenticated;
revoke all on function public.teacher_generate_exam_code(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.teacher_reveal_exam_code(uuid) from public, anon, authenticated;
revoke all on function public.teacher_set_exam_code_active(uuid, boolean) from public, anon, authenticated;
revoke all on function public.teacher_revoke_exam_code(uuid) from public, anon, authenticated;
revoke all on function public.student_unlock_exam(uuid, text) from public, anon, authenticated;
revoke all on function public.teacher_publish_exam(uuid, integer) from public, anon, authenticated;

grant execute on function public.teacher_portal_list_subjects() to authenticated, service_role;
grant execute on function public.teacher_portal_get_subject(text) to authenticated, service_role;
grant execute on function public.teacher_portal_dashboard(text) to authenticated, service_role;
grant execute on function public.teacher_portal_unread_count() to authenticated, service_role;
grant execute on function public.teacher_portal_list_notifications(text, boolean) to authenticated, service_role;
grant execute on function public.teacher_portal_mark_notifications_read(jsonb) to authenticated, service_role;
grant execute on function public.teacher_portal_list_activity(integer, integer, text, text) to authenticated, service_role;
grant execute on function public.teacher_portal_list_announcements() to authenticated, service_role;
grant execute on function public.teacher_portal_save_announcement(jsonb) to authenticated, service_role;
grant execute on function public.teacher_portal_pin_announcement(uuid, boolean) to authenticated, service_role;
grant execute on function public.teacher_portal_archive_announcement(uuid) to authenticated, service_role;
grant execute on function public.teacher_portal_delete_announcement(uuid) to authenticated, service_role;
grant execute on function public.teacher_portal_list_students(jsonb) to authenticated, service_role;
grant execute on function public.teacher_portal_get_student(text) to authenticated, service_role;
grant execute on function public.teacher_portal_report(text, uuid) to authenticated, service_role;
grant execute on function public.teacher_portal_list_appeals() to authenticated, service_role;
grant execute on function public.teacher_portal_get_appeal(text) to authenticated, service_role;
grant execute on function public.teacher_portal_submit_appeal(jsonb) to authenticated, service_role;
grant execute on function public.teacher_portal_respond_appeal(text, text, text) to authenticated, service_role;
grant execute on function public.teacher_list_exam_codes(uuid) to authenticated, service_role;
grant execute on function public.teacher_generate_exam_code(uuid, jsonb) to authenticated, service_role;
grant execute on function public.teacher_reveal_exam_code(uuid) to authenticated, service_role;
grant execute on function public.teacher_set_exam_code_active(uuid, boolean) to authenticated, service_role;
grant execute on function public.teacher_revoke_exam_code(uuid) to authenticated, service_role;
grant execute on function public.student_unlock_exam(uuid, text) to authenticated, service_role;
grant execute on function public.teacher_publish_exam(uuid, integer) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Student masterlist upload: everyone already on the masterlist is accepted
-- (requested 2026-12-15). A different Gmail, a non-enrolled status or a repeated
-- row is now a note, not a rejection. Only a row whose class cannot be found, or a
-- NEW student whose details are invalid, is still rejected.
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
  v_dup boolean;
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
        v_notes := array_append(v_notes, 'This student is "' || v_cur.status || '" on the masterlist and cannot sign in until the Super Admin sets them to enrolled. Access is still given.');
      end if;
      if v_email <> '' and v_email <> v_cur.email then
        v_notes := array_append(v_notes, 'The Gmail in the file differs from the masterlist; the masterlist Gmail is kept.');
      end if;
      if btrim(coalesce(v_row->>'lastName', '')) <> '' and lower(btrim(v_row->>'lastName')) <> lower(v_cur.last_name) then
        v_notes := array_append(v_notes, 'Name in the file differs from the masterlist (' || v_cur.last_name || ', ' || v_cur.first_name || '); the masterlist name is kept.');
      end if;
      v_email := v_cur.email;
    elsif v_id_email ? v_id then
      -- Same new student on an earlier row (another class): reuse that record.
      v_rec := v_new_recs->v_id;
      if v_email <> '' and v_email <> (v_id_email->>v_id) then
        v_notes := array_append(v_notes, 'This student has a different Gmail on another row of this file; the first one is used.');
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

    v_dup := false;
    if v_cid is not null and v_id <> '' then
      v_pair := v_cid::text || '|' || v_id;
      if v_pair = any(v_seen_pairs) then
        v_dup := true;
        v_notes := array_append(v_notes, 'Listed more than once for this class; access is given once.');
      end if;
    end if;

    if cardinality(v_problems) > 0 then
      v_action := 'rejected'; v_n_rejected := v_n_rejected + 1;
    elsif v_dup then
      v_action := 'already'; v_n_already := v_n_already + 1;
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

