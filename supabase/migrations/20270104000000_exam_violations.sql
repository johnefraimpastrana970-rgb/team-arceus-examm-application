-- Examination Violation Monitoring (brief of 2026-12-18, approved).
--
-- One log: the existing academic_exam_integrity_events table is extended, not
-- duplicated. Every record keeps the server's time and the identity of the
-- signed-in student; the browser never supplies either.
--
--   * new event types: blocked copy / cut / paste / drop / right-click /
--     shortcut, server-made "repeated" records, session interruptions and
--     verified unauthorized access attempts (no attempt for those)
--   * new columns, filled by the server: event_id, class_id, assessment_type
--     (EXAM or QUIZ), account_id, student_name (as it was), detail, repeat_count
--   * records can never be changed or removed
--   * teacher reviews are stored separately (append-only) and never change a
--     grade; students can attach their own records to an appeal
--   * Realtime: each new record sends a small signal (id + exam) on a PRIVATE
--     broadcast channel: violations:exam:<exam id> for the exam's teacher and
--     violations:admin for Super Admins. Pages then fetch through the RPCs.
--
-- Same conventions as before: RLS on, no direct table access, SECURITY
-- DEFINER functions with an empty search_path, errors as '[CODE] message'.

-- ---- 1. the existing log, extended -----------------------------------------------

drop trigger if exists academic_exam_violations_guard on public.academic_exam_integrity_events;
drop trigger if exists academic_exam_violations_guard_truncate on public.academic_exam_integrity_events;

alter table public.academic_exam_integrity_events
  add column if not exists event_id uuid not null default gen_random_uuid(),
  add column if not exists class_id uuid references public.academic_classes(id) on update cascade on delete restrict,
  add column if not exists assessment_type text,
  add column if not exists account_id uuid,
  add column if not exists student_name text,
  add column if not exists detail text not null default '',
  add column if not exists repeat_count integer not null default 1;

alter table public.academic_exam_integrity_events alter column attempt_id drop not null;

-- Rows recorded before this migration get the same details from their attempt.
update public.academic_exam_integrity_events e
   set class_id = x.class_id,
       assessment_type = case when x.document->>'type' = 'Quiz' then 'QUIZ' else 'EXAM' end,
       student_name = s.last_name || ', ' || s.first_name || case when s.middle_name <> '' then ' ' || s.middle_name else '' end,
       account_id = (select p.auth_user_id from public.portal_identities p
                      where p.portal = 'student' and p.external_id = e.student_id limit 1)
  from public.academic_exams x, public.student_masterlist s
 where x.id = e.exam_id and s.student_id = e.student_id
   and (e.class_id is null or e.assessment_type is null or e.student_name is null);

alter table public.academic_exam_integrity_events
  alter column class_id set not null,
  alter column assessment_type set not null,
  alter column student_name set not null;

do $$
declare r record;
begin
  -- The original inline check on "kind" is replaced by the wider list below.
  for r in select conname from pg_constraint
            where conrelid = 'public.academic_exam_integrity_events'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) like '%kind%' loop
    execute format('alter table public.academic_exam_integrity_events drop constraint %I', r.conname);
  end loop;
  for r in select conname from pg_constraint
            where conrelid = 'public.academic_exam_integrity_events'::regclass and contype = 'c'
              and conname in ('academic_exam_violation_type_check', 'academic_exam_violation_detail_check',
                              'academic_exam_violation_repeat_check', 'academic_exam_violation_attempt_check') loop
    execute format('alter table public.academic_exam_integrity_events drop constraint %I', r.conname);
  end loop;
end $$;

alter table public.academic_exam_integrity_events
  add constraint academic_exam_integrity_events_kind_check check (kind in (
    'fullscreen-exit', 'tab-hidden', 'window-blur', 'pointer-left', 'split-screen', 'second-display', 'screenshot', 'print', 'page-left',
    'copy', 'cut', 'paste', 'drop', 'right-click', 'shortcut', 'repeated', 'session-interrupted', 'access-denied')),
  add constraint academic_exam_violation_type_check check (assessment_type in ('EXAM', 'QUIZ')),
  add constraint academic_exam_violation_detail_check check (length(detail) <= 60),
  add constraint academic_exam_violation_repeat_check check (repeat_count between 1 and 10000),
  add constraint academic_exam_violation_attempt_check check (attempt_id is not null or kind = 'access-denied');

create unique index if not exists academic_exam_violations_event_idx on public.academic_exam_integrity_events(event_id);
create unique index if not exists academic_exam_violations_denied_idx
  on public.academic_exam_integrity_events(exam_id, student_id, idempotency_key) where attempt_id is null;
create index if not exists academic_exam_violations_exam_id_idx on public.academic_exam_integrity_events(exam_id, id);
create index if not exists academic_exam_violations_student_idx on public.academic_exam_integrity_events(student_id, at desc);
create index if not exists academic_exam_violations_at_idx on public.academic_exam_integrity_events(at desc);

-- Records are permanent. Only the keys that other tables cascade into may
-- change (a corrected student number, for example), and a missing account id
-- may be filled in once.
create or replace function public.academic__violation_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception '[IMMUTABLE] Violation records are permanent and cannot be removed.';
  end if;
  if (new.id, new.event_id, new.kind, new.at, new.detail, new.repeat_count, new.idempotency_key,
      new.assessment_type, new.student_name, new.client_count)
     is distinct from
     (old.id, old.event_id, old.kind, old.at, old.detail, old.repeat_count, old.idempotency_key,
      old.assessment_type, old.student_name, old.client_count)
     or (old.account_id is not null and new.account_id is distinct from old.account_id) then
    raise exception '[IMMUTABLE] Violation records are permanent and cannot be changed.';
  end if;
  return new;
end;
$$;

create trigger academic_exam_violations_guard
  before update or delete on public.academic_exam_integrity_events
  for each row execute function public.academic__violation_guard();
create trigger academic_exam_violations_guard_truncate
  before truncate on public.academic_exam_integrity_events
  for each statement execute function public.academic__violation_guard();

-- ---- 2. reviews and appeal links ------------------------------------------------------

create table if not exists public.academic_exam_violation_reviews (
  id bigint generated always as identity primary key,
  event_id bigint not null references public.academic_exam_integrity_events(id) on update cascade on delete restrict,
  decision text not null check (decision in ('no-issue', 'technical', 'follow-up', 'confirmed')),
  note text not null default '' check (length(note) <= 2000),
  by_portal text not null check (by_portal in ('teacher', 'admin')),
  by_id text not null,
  at timestamptz not null default clock_timestamp()
);
create index if not exists academic_exam_violation_reviews_event_idx on public.academic_exam_violation_reviews(event_id, id desc);

create table if not exists public.appeal_violation_links (
  appeal_id uuid not null references public.appeals(id) on update cascade on delete restrict,
  event_id bigint not null references public.academic_exam_integrity_events(id) on update cascade on delete restrict,
  added_at timestamptz not null default clock_timestamp(),
  primary key (appeal_id, event_id)
);
create index if not exists appeal_violation_links_event_idx on public.appeal_violation_links(event_id);

alter table public.academic_exam_violation_reviews enable row level security;
alter table public.appeal_violation_links enable row level security;
revoke all on table public.academic_exam_violation_reviews from public, anon, authenticated;
revoke all on table public.appeal_violation_links from public, anon, authenticated;

create or replace function public.academic__violation_append_only()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception '[IMMUTABLE] This record is permanent. Add a new one instead.';
end;
$$;

drop trigger if exists academic_exam_violation_reviews_append_only on public.academic_exam_violation_reviews;
create trigger academic_exam_violation_reviews_append_only
  before update or delete on public.academic_exam_violation_reviews
  for each row execute function public.academic__violation_append_only();
drop trigger if exists appeal_violation_links_append_only on public.appeal_violation_links;
create trigger appeal_violation_links_append_only
  before update or delete on public.appeal_violation_links
  for each row execute function public.academic__violation_append_only();

-- ---- 3. helpers --------------------------------------------------------------------------

create or replace function public.academic__violation_label(p_kind text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_kind
    when 'fullscreen-exit' then 'Exited full screen'
    when 'tab-hidden' then 'Switched tab'
    when 'window-blur' then 'Window lost focus'
    when 'pointer-left' then 'Pointer left the exam screen'
    when 'split-screen' then 'Window resized or split'
    when 'second-display' then 'Second display connected'
    when 'screenshot' then 'Screenshot key pressed'
    when 'print' then 'Print attempt'
    when 'page-left' then 'Page closed or reloaded'
    when 'copy' then 'Copy attempt'
    when 'cut' then 'Cut attempt'
    when 'paste' then 'Paste attempt'
    when 'drop' then 'Drag-and-drop attempt'
    when 'right-click' then 'Right-click attempt'
    when 'shortcut' then 'Restricted keyboard shortcut'
    when 'repeated' then 'Repeated violations'
    when 'session-interrupted' then 'Session interrupted'
    when 'access-denied' then 'Unauthorized access attempt'
    else p_kind end;
$$;

-- Events that a notification, a slow connection or a closed lid can cause.
-- Shown to reviewers so they are never read as proof of cheating.
create or replace function public.academic__violation_maybe_technical(p_kind text)
returns boolean
language sql
immutable
set search_path = ''
as $$ select p_kind in ('window-blur', 'pointer-left', 'split-screen', 'page-left', 'session-interrupted'); $$;

create or replace function public.academic__violation_decision_label(p_decision text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_decision
    when 'no-issue' then 'No issue'
    when 'technical' then 'Technical problem'
    when 'follow-up' then 'Needs follow-up'
    when 'confirmed' then 'Confirmed'
    else p_decision end;
$$;

-- One record as JSON. The first four keys are the report's columns.
create or replace function public.academic__violation_json(p_id bigint, p_reviews boolean default false)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'name', e.student_name,
    'studentId', e.student_id,
    'violationType', public.academic__violation_label(e.kind),
    'timestamp', e.at,
    'id', e.id,
    'eventId', e.event_id,
    'kind', e.kind,
    'examId', e.exam_id,
    'assessmentType', e.assessment_type,
    'classId', e.class_id,
    'attemptId', e.attempt_id,
    'accountId', e.account_id,
    'detail', e.detail,
    'repeat', e.repeat_count,
    'maybeTechnical', public.academic__violation_maybe_technical(e.kind),
    'appealed', exists (select 1 from public.appeal_violation_links l where l.event_id = e.id),
    'review', (select jsonb_build_object('decision', r.decision, 'label', public.academic__violation_decision_label(r.decision),
                                         'by', r.by_portal, 'at', r.at)
                 from public.academic_exam_violation_reviews r where r.event_id = e.id order by r.id desc limit 1),
    'reviews', case when p_reviews then coalesce((
                 select jsonb_agg(jsonb_build_object('decision', r.decision, 'label', public.academic__violation_decision_label(r.decision),
                                                     'note', r.note, 'by', r.by_portal, 'at', r.at) order by r.id desc)
                   from public.academic_exam_violation_reviews r where r.event_id = e.id), '[]'::jsonb) end)
  from public.academic_exam_integrity_events e
  where e.id = p_id;
$$;

-- Saves one record with every server-side detail. Returns its id, or null
-- when the same idempotency key was already used.
create or replace function public.academic__violation_record(
  p_attempt uuid, p_exam uuid, p_student text, p_kind text, p_detail text, p_repeat integer, p_count integer, p_key text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  insert into public.academic_exam_integrity_events
         (attempt_id, exam_id, student_id, kind, client_count, idempotency_key, class_id, assessment_type, account_id,
          student_name, detail, repeat_count)
  select p_attempt, x.id, s.student_id, p_kind, greatest(0, least(coalesce(p_count, 0), 100000)), p_key, x.class_id,
         case when x.document->>'type' = 'Quiz' then 'QUIZ' else 'EXAM' end, auth.uid(),
         s.last_name || ', ' || s.first_name || case when s.middle_name <> '' then ' ' || s.middle_name else '' end,
         left(coalesce(p_detail, ''), 60), greatest(1, least(coalesce(p_repeat, 1), 10000))
    from public.academic_exams x, public.student_masterlist s
   where x.id = p_exam and s.student_id = p_student
  on conflict do nothing
  returning id into v_id;
  return v_id;
end;
$$;

-- Realtime signal: the record's id and exam only. Never breaks the save.
create or replace function public.academic__violation_broadcast()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_exam uuid;
  v_payload jsonb;
begin
  if tg_table_name = 'academic_exam_violation_reviews' then
    select e.exam_id into v_exam from public.academic_exam_integrity_events e where e.id = new.event_id;
    v_payload := jsonb_build_object('type', 'review', 'id', new.event_id, 'examId', v_exam);
  else
    v_exam := new.exam_id;
    v_payload := jsonb_build_object('type', 'violation', 'id', new.id, 'examId', v_exam);
  end if;
  begin
    perform realtime.send(v_payload, 'violation', 'violations:exam:' || v_exam::text, true);
    perform realtime.send(v_payload, 'violation', 'violations:admin', true);
  exception when others then
    null;   -- Realtime unavailable: pages fall back to checking every 20 seconds
  end;
  return null;
end;
$$;

drop trigger if exists academic_exam_violations_broadcast on public.academic_exam_integrity_events;
create trigger academic_exam_violations_broadcast
  after insert on public.academic_exam_integrity_events
  for each row execute function public.academic__violation_broadcast();
drop trigger if exists academic_exam_violation_reviews_broadcast on public.academic_exam_violation_reviews;
create trigger academic_exam_violation_reviews_broadcast
  after insert on public.academic_exam_violation_reviews
  for each row execute function public.academic__violation_broadcast();

-- Who may listen to a channel: the exam's own teacher, or an active Super Admin.
create or replace function public.academic__violation_topic_ok(p_topic text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_exam uuid;
  v_teacher text;
begin
  if p_topic = 'violations:admin' then
    begin perform public.admin__me(); return true; exception when others then return false; end;
  end if;
  if coalesce(p_topic, '') !~ '^violations:exam:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
  v_exam := substr(p_topic, 17)::uuid;
  begin v_teacher := public.academic__teacher_id(); exception when others then v_teacher := null; end;
  if v_teacher is not null and exists (select 1 from public.academic_exams x where x.id = v_exam and x.teacher_id = v_teacher) then
    return true;
  end if;
  begin perform public.admin__me(); return true; exception when others then return false; end;
end;
$$;

do $$
begin
  if to_regclass('realtime.messages') is not null then
    execute 'drop policy if exists "violation monitors receive" on realtime.messages';
    execute 'create policy "violation monitors receive" on realtime.messages for select to authenticated '
         || 'using (realtime.messages.extension = ''broadcast'' and public.academic__violation_topic_ok((select realtime.topic())))';
  end if;
end $$;

-- The teacher's own exam, or '[NOT_FOUND]'.
create or replace function public.academic__violation_teacher_exam(p_exam_id uuid)
returns public.academic_exams
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_x public.academic_exams;
begin
  select * into v_x from public.academic_exams x where x.id = p_exam_id and x.teacher_id = v_teacher;
  if not found then raise exception '[NOT_FOUND] This examination is not assigned to your account.'; end if;
  return v_x;
end;
$$;

-- Filtered, sorted, paged records. p: { examId, teacherId, classId, q, studentId,
-- kind, from, to, review, sort, dir, page, pageSize, all }. The caller has
-- already checked access; p_teacher limits the rows to one teacher's exams.
create or replace function public.academic__violation_rows(p jsonb, p_teacher text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_exam uuid := case when coalesce(p->>'examId', '') ~ '^[0-9a-fA-F-]{36}$' then (p->>'examId')::uuid end;
  v_class uuid := case when coalesce(p->>'classId', '') ~ '^[0-9a-fA-F-]{36}$' then (p->>'classId')::uuid end;
  v_tch text := nullif(btrim(coalesce(p->>'teacherId', '')), '');
  v_q text := nullif(btrim(coalesce(p->>'q', '')), '');
  v_sid text := nullif(btrim(coalesce(p->>'studentId', '')), '');
  v_kind text := nullif(btrim(coalesce(p->>'kind', '')), '');
  v_review text := nullif(btrim(coalesce(p->>'review', '')), '');
  v_from timestamptz := public.academic__portal_ts(p->>'from');
  v_to timestamptz := public.academic__portal_ts(p->>'to');
  v_sort text := coalesce(nullif(p->>'sort', ''), 'timestamp');
  v_desc boolean := coalesce(p->>'dir', 'desc') <> 'asc';
  v_all boolean := coalesce(p->>'all', '') = 'true';
  v_size integer := case when coalesce(p->>'pageSize', '') ~ '^[0-9]{1,3}$' then least(greatest((p->>'pageSize')::integer, 10), 500) else 50 end;
  v_page integer := case when coalesce(p->>'page', '') ~ '^[0-9]{1,6}$' then greatest((p->>'page')::integer, 1) else 1 end;
  v_total integer;
  v_ids bigint[];
begin
  if v_sort not in ('name', 'studentId', 'violationType', 'timestamp') then raise exception '[VALIDATION] Choose a column to sort by.'; end if;
  if v_review is not null and v_review not in ('none', 'no-issue', 'technical', 'follow-up', 'confirmed') then
    raise exception '[VALIDATION] Choose a review state.';
  end if;
  if length(coalesce(v_q, '')) > 100 then raise exception '[VALIDATION] The search is too long.'; end if;
  if v_all then v_size := 20000; v_page := 1; end if;

  -- One read-only query (list reads run in read-only transactions).
  with hits as (
    select e.id, e.student_name as name, e.student_id, public.academic__violation_label(e.kind) as label, e.at
      from public.academic_exam_integrity_events e
      join public.academic_exams x on x.id = e.exam_id
     where (p_teacher is null or x.teacher_id = p_teacher)
       and (v_exam is null or e.exam_id = v_exam)
       and (v_class is null or e.class_id = v_class)
       and (v_tch is null or x.teacher_id = v_tch)
       and (v_sid is null or e.student_id = v_sid)
       and (v_kind is null or e.kind = v_kind)
       and (v_from is null or e.at >= v_from)
       and (v_to is null or e.at <= v_to)
       and (v_q is null or e.student_name ilike '%' || replace(replace(v_q, '%', ''), '_', '') || '%'
                        or e.student_id ilike '%' || replace(replace(v_q, '%', ''), '_', '') || '%')
       and (v_review is null
            or (v_review = 'none' and not exists (select 1 from public.academic_exam_violation_reviews r where r.event_id = e.id))
            or v_review = (select r.decision from public.academic_exam_violation_reviews r where r.event_id = e.id order by r.id desc limit 1))
  ), ordered as (
    select h.id, count(*) over () as total,
           row_number() over (order by
             case when v_sort = 'name' and not v_desc then h.name end asc,
             case when v_sort = 'name' and v_desc then h.name end desc,
             case when v_sort = 'studentId' and not v_desc then h.student_id end asc,
             case when v_sort = 'studentId' and v_desc then h.student_id end desc,
             case when v_sort = 'violationType' and not v_desc then h.label end asc,
             case when v_sort = 'violationType' and v_desc then h.label end desc,
             case when not v_desc then h.at end asc,
             case when v_desc then h.at end desc,
             h.id desc) as rn
      from hits h
  )
  select coalesce(max(o.total), 0)::integer,
         array_agg(o.id order by o.rn) filter (where o.rn > (v_page - 1) * v_size and o.rn <= v_page * v_size)
    into v_total, v_ids
    from ordered o;

  return jsonb_build_object(
    'rows', coalesce((select jsonb_agg(public.academic__violation_json(i) ||
                                       jsonb_build_object('studentTotal', (select count(*) from public.academic_exam_integrity_events e2
                                                                            where e2.exam_id = e.exam_id and e2.student_id = e.student_id),
                                                          'examTitle', x.document->>'title',
                                                          'classLabel', a.subject_code || ' · ' || a.section,
                                                          'teacherName', t.last_name || ', ' || t.first_name)
                                       order by o.ord)
                        from unnest(v_ids) with ordinality o(i, ord)
                        join public.academic_exam_integrity_events e on e.id = o.i
                        join public.academic_exams x on x.id = e.exam_id
                        join public.academic_classes c on c.id = e.class_id
                        join public.academic_assignments a on a.id = c.assignment_id
                        join public.teacher_masterlist t on t.employee_id = x.teacher_id), '[]'::jsonb),
    'total', v_total, 'page', v_page, 'pageSize', v_size,
    'pages', greatest(1, ceil(v_total::numeric / v_size)::integer),
    'maxId', (select max(e.id) from public.academic_exam_integrity_events e join public.academic_exams x on x.id = e.exam_id
               where (p_teacher is null or x.teacher_id = p_teacher) and (v_exam is null or e.exam_id = v_exam)),
    'serverNow', clock_timestamp());
end;
$$;

-- Assessment summary, from the records themselves.
create or replace function public.academic__violation_summary(p_exam_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with ev as (select * from public.academic_exam_integrity_events e where e.exam_id = p_exam_id),
       per as (select ev.student_id, max(ev.student_name) as name, count(*)::integer as n, min(ev.at) as first_at, max(ev.at) as last_at,
                      (select jsonb_object_agg(k.kind, k.c) from (select e2.kind, count(*)::integer c from ev e2 where e2.student_id = ev.student_id group by e2.kind) k) as kinds,
                      count(*) filter (where exists (select 1 from public.academic_exam_violation_reviews r where r.event_id = ev.id))::integer as reviewed
                 from ev group by ev.student_id),
       kinds as (select ev.kind, count(*)::integer as n from ev group by ev.kind)
  select jsonb_build_object(
    'exam', (select jsonb_build_object('id', x.id, 'title', x.document->>'title', 'type', x.document->>'type',
                                       'assessmentType', case when x.document->>'type' = 'Quiz' then 'QUIZ' else 'EXAM' end,
                                       'classId', x.class_id, 'classLabel', a.subject_code || ' · ' || a.section,
                                       'availableAt', x.document->>'availableAt', 'deadline', x.document->>'deadline',
                                       'durationMinutes', x.document->'durationMinutes', 'status', x.status,
                                       'firstStartedAt', (select min(r.started_at) from public.academic_exam_attempts r where r.exam_id = x.id),
                                       'lastSubmittedAt', (select max(r.submitted_at) from public.academic_exam_attempts r where r.exam_id = x.id),
                                       'studentsStarted', (select count(distinct r.student_id) from public.academic_exam_attempts r where r.exam_id = x.id))
               from public.academic_exams x
               join public.academic_classes c on c.id = x.class_id
               join public.academic_assignments a on a.id = c.assignment_id
              where x.id = p_exam_id),
    'total', (select count(*) from ev),
    'students', (select count(*) from per),
    'reviewed', (select count(*) from ev where exists (select 1 from public.academic_exam_violation_reviews r where r.event_id = ev.id)),
    'kinds', coalesce((select jsonb_agg(jsonb_build_object('kind', k.kind, 'label', public.academic__violation_label(k.kind), 'count', k.n)
                                        order by k.n desc, k.kind) from kinds k), '[]'::jsonb),
    'top', (select jsonb_build_object('kind', k.kind, 'label', public.academic__violation_label(k.kind), 'count', k.n)
              from kinds k where k.kind <> 'repeated' order by k.n desc, k.kind limit 1),
    'perStudent', coalesce((select jsonb_agg(jsonb_build_object('studentId', p.student_id, 'name', p.name, 'count', p.n,
                                                                'firstAt', p.first_at, 'lastAt', p.last_at, 'kinds', p.kinds,
                                                                'reviewed', p.reviewed, 'repeated', p.n >= 3)
                                             order by p.n desc, p.name) from per p), '[]'::jsonb),
    'repeatedStudents', (select count(*) from per where n >= 3),
    'maxId', (select max(id) from ev),
    'serverNow', clock_timestamp());
$$;

-- ---- 4. students --------------------------------------------------------------------------

-- p: { kind, count, detail, repeat, idempotencyKey }. Only the attempt's own
-- student, only while it is in progress; at most 300 records per attempt.
-- The server adds a "repeated" record at 3, 5 and 10 records.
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
  v_detail text := btrim(coalesce(p->>'detail', ''));
  v_count integer;
  v_repeat integer;
  v_total integer;
  v_id bigint;
  v_step integer;
begin
  if jsonb_typeof(p) is distinct from 'object' then raise exception '[VALIDATION] Warning data is required.'; end if;
  if v_kind not in ('fullscreen-exit', 'tab-hidden', 'window-blur', 'pointer-left', 'split-screen', 'second-display',
                    'screenshot', 'print', 'page-left', 'copy', 'cut', 'paste', 'drop', 'right-click', 'shortcut',
                    'session-interrupted') then
    raise exception '[VALIDATION] Unknown warning type.';
  end if;
  if length(v_key) < 8 or length(v_key) > 100 then
    raise exception '[VALIDATION] A valid idempotency key is required.';
  end if;
  if v_detail !~ '^[A-Za-z0-9+ .-]{0,40}$' then v_detail := ''; end if;
  v_count := case when coalesce(p->>'count', '') ~ '^[0-9]{1,5}$' then (p->>'count')::integer else 0 end;
  v_repeat := case when coalesce(p->>'repeat', '') ~ '^[0-9]{1,4}$' then greatest(1, (p->>'repeat')::integer) else 1 end;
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
  v_id := public.academic__violation_record(p_attempt_id, v_attempt.exam_id, v_student, v_kind, v_detail, v_repeat, v_count, v_key);
  select count(*) into v_total from public.academic_exam_integrity_events where attempt_id = p_attempt_id and kind <> 'repeated';
  foreach v_step in array array[3, 5, 10] loop
    if v_total >= v_step then
      perform public.academic__violation_record(p_attempt_id, v_attempt.exam_id, v_student, 'repeated',
        v_step || ' or more records', 1, v_total, 'repeated-' || v_step);
    end if;
  end loop;
  select count(*) into v_total from public.academic_exam_integrity_events where attempt_id = p_attempt_id;
  return jsonb_build_object('recorded', true, 'total', v_total, 'id', v_id);
end;
$$;

-- A refused start, reported by the page and CHECKED here again: only a real
-- refusal is recorded (at most once per 10 minutes for each reason).
-- p: { reason: 'not-enrolled' | 'code-invalid' }
create or replace function public.student_report_exam_access_denied(p_exam_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
  v_reason text := coalesce(p->>'reason', '');
  v_x public.academic_exams;
  v_real boolean := false;
  v_id bigint;
begin
  if jsonb_typeof(p) is distinct from 'object' or v_reason not in ('not-enrolled', 'code-invalid') then
    raise exception '[VALIDATION] Unknown reason.';
  end if;
  select * into v_x from public.academic_exams x where x.id = p_exam_id and x.status = 'published';
  if not found then return jsonb_build_object('recorded', false); end if;
  if v_reason = 'not-enrolled' then
    v_real := not exists (select 1 from public.academic_enrollments en
                           where en.class_id = v_x.class_id and en.student_id = v_student and en.status = 'active')
              or not public.academic__eligible_student(v_x.class_id, v_student);
  else
    v_real := v_x.document->'codeRequired' = 'true'::jsonb
              and not exists (select 1 from public.academic_exam_unlocks u where u.exam_id = v_x.id and u.student_id = v_student)
              and exists (select 1 from public.academic_exam_code_failures f
                           where f.student_id = v_student and f.at > clock_timestamp() - interval '2 minutes');
  end if;
  if not v_real then return jsonb_build_object('recorded', false); end if;
  v_id := public.academic__violation_record(null, v_x.id, v_student, 'access-denied',
    case v_reason when 'not-enrolled' then 'Not enrolled in the class' else 'Wrong examination code' end, 1, 0,
    'denied-' || v_reason || '-' || floor(extract(epoch from clock_timestamp()) / 600)::bigint);
  return jsonb_build_object('recorded', v_id is not null);
end;
$$;

-- The student's own records (to attach to an appeal). p: { examId }
create or replace function public.student_list_my_violations(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
  v_exam uuid := case when coalesce(p->>'examId', '') ~ '^[0-9a-fA-F-]{36}$' then (p->>'examId')::uuid end;
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', e.id, 'violationType', public.academic__violation_label(e.kind), 'kind', e.kind,
                                        'timestamp', e.at, 'detail', e.detail, 'repeat', e.repeat_count,
                                        'examId', e.exam_id, 'examTitle', x.document->>'title', 'assessmentType', e.assessment_type,
                                        'appealed', exists (select 1 from public.appeal_violation_links l
                                                             join public.appeals ap on ap.id = l.appeal_id
                                                            where l.event_id = e.id and ap.student_id = v_student))
                     order by e.at desc)
      from (select * from public.academic_exam_integrity_events e0
             where e0.student_id = v_student and (v_exam is null or e0.exam_id = v_exam)
             order by e0.at desc limit 300) e
      join public.academic_exams x on x.id = e.exam_id), '[]'::jsonb);
end;
$$;

-- Attach the student's own records to their own open appeal.
create or replace function public.student_link_appeal_violations(p_reference text, p_ids jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
  v_a public.appeals;
  v_added integer := 0;
  v_n integer;
begin
  if jsonb_typeof(p_ids) is distinct from 'array' or jsonb_array_length(p_ids) = 0 or jsonb_array_length(p_ids) > 50 then
    raise exception '[VALIDATION] Choose 1 to 50 recorded events.';
  end if;
  if exists (select 1 from jsonb_array_elements(p_ids) v where jsonb_typeof(v) <> 'number' or v::text !~ '^[0-9]{1,18}$') then
    raise exception '[VALIDATION] Choose recorded events from your list.';
  end if;
  select * into v_a from public.appeals a where a.reference = upper(btrim(coalesce(p_reference, ''))) and a.student_id = v_student for update;
  if not found then raise exception '[NOT_FOUND] Appeal not found.'; end if;
  if public.appeal__is_closed(v_a.status) then raise exception '[CLOSED] This appeal is closed. You can ask for it to be reopened.'; end if;
  if exists (select 1 from jsonb_array_elements_text(p_ids) v
              where not exists (select 1 from public.academic_exam_integrity_events e where e.id = v::bigint and e.student_id = v_student)) then
    raise exception '[NOT_FOUND] Only your own recorded events can be attached.';
  end if;
  select count(*) into v_n from public.appeal_violation_links l where l.appeal_id = v_a.id;
  if v_n + jsonb_array_length(p_ids) > 50 then raise exception '[VALIDATION] An appeal can hold at most 50 recorded events.'; end if;
  insert into public.appeal_violation_links(appeal_id, event_id)
  select v_a.id, v::bigint from jsonb_array_elements_text(p_ids) v
  on conflict do nothing;
  get diagnostics v_added = row_count;
  if v_added > 0 then
    perform public.admin__log('student:' || v_student, 'appeal.violations', v_a.reference || ' · ' || v_added || ' recorded events attached');
  end if;
  return jsonb_build_object('added', v_added, 'events', public.student_appeal_violations(v_a.reference));
end;
$$;

-- Records attached to an appeal, for each side.
create or replace function public.academic__appeal_violation_list(p_appeal uuid, p_teacher text, p_full boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(case when p_full then public.academic__violation_json(e.id, true)
                                 else jsonb_build_object('id', e.id, 'violationType', public.academic__violation_label(e.kind),
                                                         'kind', e.kind, 'timestamp', e.at, 'detail', e.detail, 'repeat', e.repeat_count) end
                            || jsonb_build_object('examTitle', x.document->>'title')
                            order by e.at), '[]'::jsonb)
    from public.appeal_violation_links l
    join public.academic_exam_integrity_events e on e.id = l.event_id
    join public.academic_exams x on x.id = e.exam_id
   where l.appeal_id = p_appeal and (p_teacher is null or x.teacher_id = p_teacher);
$$;

create or replace function public.student_appeal_violations(p_reference text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
  v_id uuid;
begin
  select a.id into v_id from public.appeals a where a.reference = upper(btrim(coalesce(p_reference, ''))) and a.student_id = v_student;
  if v_id is null then raise exception '[NOT_FOUND] Appeal not found.'; end if;
  return public.academic__appeal_violation_list(v_id, null, false);
end;
$$;

-- ---- 5. teachers ------------------------------------------------------------------------------

-- The teacher's examinations with their record counts.
create or replace function public.teacher_list_violation_exams()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_now timestamptz := clock_timestamp();
begin
  return coalesce((
    select jsonb_agg(z.j order by z.open_now desc, z.last_at desc nulls last, z.opens desc nulls last)
      from (
        select jsonb_build_object(
                 'id', x.id, 'title', x.document->>'title', 'type', x.document->>'type',
                 'assessmentType', case when x.document->>'type' = 'Quiz' then 'QUIZ' else 'EXAM' end,
                 'classLabel', a.subject_code || ' · ' || a.section, 'status', x.status,
                 'availableAt', x.document->>'availableAt', 'deadline', x.document->>'deadline',
                 'violations', (select count(*) from public.academic_exam_integrity_events e where e.exam_id = x.id),
                 'students', (select count(distinct e.student_id) from public.academic_exam_integrity_events e where e.exam_id = x.id),
                 'lastAt', (select max(e.at) from public.academic_exam_integrity_events e where e.exam_id = x.id),
                 'openNow', exists (select 1 from public.academic_exam_attempts r where r.exam_id = x.id and r.status = 'in-progress')) as j,
               exists (select 1 from public.academic_exam_attempts r where r.exam_id = x.id and r.status = 'in-progress') as open_now,
               (select max(e.at) from public.academic_exam_integrity_events e where e.exam_id = x.id) as last_at,
               case when x.document->>'availableAt' ~ '^\d{4}-\d{2}-\d{2}' then (x.document->>'availableAt')::timestamptz end as opens
          from public.academic_exams x
          join public.academic_classes c on c.id = x.class_id
          join public.academic_assignments a on a.id = c.assignment_id
         where x.teacher_id = v_teacher and x.status in ('published', 'archived')
           and (x.document->>'availableAt' is null or x.document->>'availableAt' !~ '^\d{4}-\d{2}-\d{2}'
                or (x.document->>'availableAt')::timestamptz <= v_now + interval '1 day')
      ) z), '[]'::jsonb);
end;
$$;

create or replace function public.teacher_list_exam_violations(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_x public.academic_exams;
begin
  if jsonb_typeof(p) is distinct from 'object' or coalesce(p->>'examId', '') !~ '^[0-9a-fA-F-]{36}$' then
    raise exception '[VALIDATION] Choose an examination.';
  end if;
  v_x := public.academic__violation_teacher_exam((p->>'examId')::uuid);
  return public.academic__violation_rows(p - 'teacherId' - 'classId', v_x.teacher_id);
end;
$$;

create or replace function public.teacher_exam_violation_summary(p_exam_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_x public.academic_exams := public.academic__violation_teacher_exam(p_exam_id);
begin
  return public.academic__violation_summary(v_x.id);
end;
$$;

create or replace function public.teacher_student_violation_history(p_exam_id uuid, p_student_id text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_x public.academic_exams := public.academic__violation_teacher_exam(p_exam_id);
begin
  if not exists (select 1 from public.academic_exam_integrity_events e where e.exam_id = v_x.id and e.student_id = p_student_id)
     and not exists (select 1 from public.academic_exam_attempts r where r.exam_id = v_x.id and r.student_id = p_student_id) then
    raise exception '[NOT_FOUND] This student has no record in this examination.';
  end if;
  return jsonb_build_object(
    'student', (select jsonb_build_object('studentId', s.student_id,
                                          'name', s.last_name || ', ' || s.first_name || case when s.middle_name <> '' then ' ' || s.middle_name else '' end)
                  from public.student_masterlist s where s.student_id = p_student_id),
    'events', coalesce((select jsonb_agg(public.academic__violation_json(e.id, true) order by e.at, e.id)
                          from public.academic_exam_integrity_events e where e.exam_id = v_x.id and e.student_id = p_student_id), '[]'::jsonb),
    'attempts', coalesce((select jsonb_agg(jsonb_build_object('attemptId', r.id, 'attemptNo', r.attempt_no, 'status', r.status,
                                                              'startedAt', r.started_at, 'submittedAt', r.submitted_at, 'reason', r.reason)
                                           order by r.attempt_no)
                            from public.academic_exam_attempts r where r.exam_id = v_x.id and r.student_id = p_student_id), '[]'::jsonb));
end;
$$;

-- p: { eventId, decision, note }. Recorded next to the event; the event and
-- the student's grade are never changed.
create or replace function public.teacher_review_exam_violation(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_decision text := coalesce(p->>'decision', '');
  v_note text := btrim(coalesce(p->>'note', ''));
  v_e public.academic_exam_integrity_events;
begin
  if jsonb_typeof(p) is distinct from 'object' or coalesce(p->>'eventId', '') !~ '^[0-9]{1,18}$' then
    raise exception '[VALIDATION] Choose a recorded event.';
  end if;
  if v_decision not in ('no-issue', 'technical', 'follow-up', 'confirmed') then raise exception '[VALIDATION] Choose a decision.'; end if;
  if length(v_note) > 2000 then raise exception '[VALIDATION] Write at most 2000 characters.'; end if;
  if v_decision in ('follow-up', 'confirmed') and length(v_note) < 5 then
    raise exception '[VALIDATION] Explain the decision in a short note.';
  end if;
  select e.* into v_e from public.academic_exam_integrity_events e
    join public.academic_exams x on x.id = e.exam_id and x.teacher_id = v_teacher
   where e.id = (p->>'eventId')::bigint;
  if not found then raise exception '[NOT_FOUND] This record is not from your examinations.'; end if;
  insert into public.academic_exam_violation_reviews(event_id, decision, note, by_portal, by_id)
  values (v_e.id, v_decision, v_note, 'teacher', v_teacher);
  insert into public.academic_audit_events(actor_portal, actor_id, action, class_id, student_id, details)
  values ('teacher', v_teacher, 'violation.review', v_e.class_id, v_e.student_id,
          jsonb_build_object('eventId', v_e.event_id, 'examId', v_e.exam_id, 'decision', v_decision));
  return public.academic__violation_json(v_e.id, true);
end;
$$;

-- Report views (at most once an hour per exam) and exports, for the audit log.
-- p: { examId, action: 'view' | 'export', format: 'xlsx' | 'csv', scope: 'filtered' | 'all', rows }
create or replace function public.teacher_log_violation_report(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_x public.academic_exams;
  v_action text := coalesce(p->>'action', '');
begin
  if jsonb_typeof(p) is distinct from 'object' or coalesce(p->>'examId', '') !~ '^[0-9a-fA-F-]{36}$'
     or v_action not in ('view', 'export')
     or (v_action = 'export' and (coalesce(p->>'format', '') not in ('xlsx', 'csv') or coalesce(p->>'scope', '') not in ('filtered', 'all'))) then
    raise exception '[VALIDATION] Unknown report action.';
  end if;
  v_x := public.academic__violation_teacher_exam((p->>'examId')::uuid);
  if v_action = 'view' and exists (select 1 from public.academic_audit_events ev
                                    where ev.actor_portal = 'teacher' and ev.actor_id = v_x.teacher_id and ev.action = 'violation.report.view'
                                      and ev.class_id = v_x.class_id and ev.details->>'examId' = v_x.id::text
                                      and ev.at > clock_timestamp() - interval '1 hour') then
    return jsonb_build_object('logged', false);
  end if;
  insert into public.academic_audit_events(actor_portal, actor_id, action, class_id, details)
  values ('teacher', v_x.teacher_id, 'violation.report.' || v_action, v_x.class_id,
          jsonb_build_object('examId', v_x.id, 'format', p->>'format', 'scope', p->>'scope',
                             'rows', case when coalesce(p->>'rows', '') ~ '^[0-9]{1,6}$' then (p->>'rows')::integer end));
  return jsonb_build_object('logged', true);
end;
$$;

create or replace function public.teacher_portal_appeal_violations(p_reference text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_id uuid;
begin
  select a.id into v_id from public.appeals a
   where a.reference = upper(btrim(coalesce(p_reference, ''))) and a.assigned_teacher_id = v_teacher and a.kind <> 'teacher';
  if v_id is null then raise exception '[NOT_FOUND] That appeal is not assigned to you.'; end if;
  return public.academic__appeal_violation_list(v_id, v_teacher, true);
end;
$$;

-- ---- 6. Super Admin --------------------------------------------------------------------------

create or replace function public.admin_list_violations(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.admin__me();
  if jsonb_typeof(p) is distinct from 'object' then raise exception '[VALIDATION] Filters are required.'; end if;
  return public.academic__violation_rows(p, null);
end;
$$;

-- Institution-wide summary. p: { from, to } (default: the last 30 days)
create or replace function public.admin_violation_summary(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_from timestamptz := coalesce(public.academic__portal_ts(p->>'from'), clock_timestamp() - interval '30 days');
  v_to timestamptz := coalesce(public.academic__portal_ts(p->>'to'), clock_timestamp());
begin
  perform public.admin__me();
  return (
    with ev as (select * from public.academic_exam_integrity_events e where e.at between v_from and v_to)
    select jsonb_build_object(
      'from', v_from, 'to', v_to,
      'total', (select count(*) from ev),
      'students', (select count(distinct student_id) from ev),
      'exams', (select count(distinct exam_id) from ev),
      'reviewed', (select count(*) from ev where exists (select 1 from public.academic_exam_violation_reviews r where r.event_id = ev.id)),
      'appealed', (select count(*) from ev where exists (select 1 from public.appeal_violation_links l where l.event_id = ev.id)),
      'kinds', coalesce((select jsonb_agg(jsonb_build_object('kind', k.kind, 'label', public.academic__violation_label(k.kind), 'count', k.n) order by k.n desc)
                           from (select kind, count(*)::integer n from ev group by kind) k), '[]'::jsonb),
      'byExam', coalesce((select jsonb_agg(jsonb_build_object('examId', z.exam_id, 'title', x.document->>'title',
                                                              'assessmentType', case when x.document->>'type' = 'Quiz' then 'QUIZ' else 'EXAM' end,
                                                              'classLabel', a.subject_code || ' · ' || a.section,
                                                              'teacherName', t.last_name || ', ' || t.first_name,
                                                              'count', z.n, 'students', z.s, 'lastAt', z.last_at) order by z.n desc)
                            from (select exam_id, count(*)::integer n, count(distinct student_id)::integer s, max(at) last_at
                                    from ev group by exam_id order by count(*) desc limit 50) z
                            join public.academic_exams x on x.id = z.exam_id
                            join public.academic_classes c on c.id = x.class_id
                            join public.academic_assignments a on a.id = c.assignment_id
                            join public.teacher_masterlist t on t.employee_id = x.teacher_id), '[]'::jsonb),
      'serverNow', clock_timestamp()));
end;
$$;

create or replace function public.admin_student_violation_history(p_exam_id uuid, p_student_id text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.admin__me();
  return jsonb_build_object(
    'student', (select jsonb_build_object('studentId', s.student_id,
                                          'name', s.last_name || ', ' || s.first_name || case when s.middle_name <> '' then ' ' || s.middle_name else '' end)
                  from public.student_masterlist s where s.student_id = p_student_id),
    'events', coalesce((select jsonb_agg(public.academic__violation_json(e.id, true) order by e.at, e.id)
                          from public.academic_exam_integrity_events e where e.exam_id = p_exam_id and e.student_id = p_student_id), '[]'::jsonb),
    'appeals', coalesce((select jsonb_agg(distinct ap.reference)
                           from public.appeal_violation_links l
                           join public.appeals ap on ap.id = l.appeal_id
                           join public.academic_exam_integrity_events e on e.id = l.event_id
                          where e.exam_id = p_exam_id and e.student_id = p_student_id), '[]'::jsonb));
end;
$$;

-- A Super Admin's finding on a disputed record (kept next to the teacher's).
create or replace function public.admin_review_violation(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_decision text := coalesce(p->>'decision', '');
  v_note text := btrim(coalesce(p->>'note', ''));
  v_e public.academic_exam_integrity_events;
begin
  if jsonb_typeof(p) is distinct from 'object' or coalesce(p->>'eventId', '') !~ '^[0-9]{1,18}$' then
    raise exception '[VALIDATION] Choose a recorded event.';
  end if;
  if v_decision not in ('no-issue', 'technical', 'follow-up', 'confirmed') then raise exception '[VALIDATION] Choose a decision.'; end if;
  if length(v_note) < 5 or length(v_note) > 2000 then raise exception '[VALIDATION] Explain the finding in 5 to 2000 characters.'; end if;
  select * into v_e from public.academic_exam_integrity_events e where e.id = (p->>'eventId')::bigint;
  if not found then raise exception '[NOT_FOUND] Record not found.'; end if;
  insert into public.academic_exam_violation_reviews(event_id, decision, note, by_portal, by_id)
  values (v_e.id, v_decision, v_note, 'admin', v_me);
  perform public.admin__log(v_me, 'violation.review', v_e.student_id || ' · ' || public.academic__violation_label(v_e.kind) || ' · ' || v_decision);
  return public.academic__violation_json(v_e.id, true);
end;
$$;

-- p: { action: 'view' | 'export', format, scope, rows }
create or replace function public.admin_log_violation_report(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_action text := coalesce(p->>'action', '');
begin
  if jsonb_typeof(p) is distinct from 'object' or v_action not in ('view', 'export')
     or (v_action = 'export' and coalesce(p->>'format', '') not in ('xlsx', 'csv')) then
    raise exception '[VALIDATION] Unknown report action.';
  end if;
  if v_action = 'view' and exists (select 1 from public.admin_activity a where a.actor = v_me and a.action = 'violation.report.view'
                                     and a.at > clock_timestamp() - interval '1 hour') then
    return jsonb_build_object('logged', false);
  end if;
  perform public.admin__log(v_me, 'violation.report.' || v_action,
    case when v_action = 'export' then upper(p->>'format') || ' · ' || coalesce(p->>'scope', '') || ' · '
                                       || case when coalesce(p->>'rows', '') ~ '^[0-9]{1,6}$' then p->>'rows' else '?' end || ' rows'
         else 'Violation reports opened' end);
  return jsonb_build_object('logged', true);
end;
$$;

create or replace function public.admin_appeal_violations(p_reference text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform public.admin__me();
  select a.id into v_id from public.appeals a where a.reference = upper(btrim(coalesce(p_reference, '')));
  if v_id is null then raise exception '[NOT_FOUND] Appeal not found.'; end if;
  return public.academic__appeal_violation_list(v_id, null, true);
end;
$$;

-- ---- 7. grants -------------------------------------------------------------------------------

revoke all on function public.academic__violation_guard() from public, anon, authenticated;
revoke all on function public.academic__violation_append_only() from public, anon, authenticated;
revoke all on function public.academic__violation_label(text) from public, anon, authenticated;
revoke all on function public.academic__violation_maybe_technical(text) from public, anon, authenticated;
revoke all on function public.academic__violation_decision_label(text) from public, anon, authenticated;
revoke all on function public.academic__violation_json(bigint, boolean) from public, anon, authenticated;
revoke all on function public.academic__violation_record(uuid, uuid, text, text, text, integer, integer, text) from public, anon, authenticated;
revoke all on function public.academic__violation_broadcast() from public, anon, authenticated;
revoke all on function public.academic__violation_topic_ok(text) from public, anon, authenticated;
revoke all on function public.academic__violation_teacher_exam(uuid) from public, anon, authenticated;
revoke all on function public.academic__violation_rows(jsonb, text) from public, anon, authenticated;
revoke all on function public.academic__violation_summary(uuid) from public, anon, authenticated;
revoke all on function public.academic__appeal_violation_list(uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.student_report_exam_integrity(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.student_report_exam_access_denied(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.student_list_my_violations(jsonb) from public, anon, authenticated;
revoke all on function public.student_link_appeal_violations(text, jsonb) from public, anon, authenticated;
revoke all on function public.student_appeal_violations(text) from public, anon, authenticated;
revoke all on function public.teacher_list_violation_exams() from public, anon, authenticated;
revoke all on function public.teacher_list_exam_violations(jsonb) from public, anon, authenticated;
revoke all on function public.teacher_exam_violation_summary(uuid) from public, anon, authenticated;
revoke all on function public.teacher_student_violation_history(uuid, text) from public, anon, authenticated;
revoke all on function public.teacher_review_exam_violation(jsonb) from public, anon, authenticated;
revoke all on function public.teacher_log_violation_report(jsonb) from public, anon, authenticated;
revoke all on function public.teacher_portal_appeal_violations(text) from public, anon, authenticated;
revoke all on function public.admin_list_violations(jsonb) from public, anon, authenticated;
revoke all on function public.admin_violation_summary(jsonb) from public, anon, authenticated;
revoke all on function public.admin_student_violation_history(uuid, text) from public, anon, authenticated;
revoke all on function public.admin_review_violation(jsonb) from public, anon, authenticated;
revoke all on function public.admin_log_violation_report(jsonb) from public, anon, authenticated;
revoke all on function public.admin_appeal_violations(text) from public, anon, authenticated;

-- The Realtime policy runs as the listening user, so it may call this check
-- (it answers true/false for the caller only).
grant execute on function public.academic__violation_topic_ok(text) to authenticated, service_role;
grant execute on function public.student_report_exam_integrity(uuid, jsonb) to authenticated, service_role;
grant execute on function public.student_report_exam_access_denied(uuid, jsonb) to authenticated, service_role;
grant execute on function public.student_list_my_violations(jsonb) to authenticated, service_role;
grant execute on function public.student_link_appeal_violations(text, jsonb) to authenticated, service_role;
grant execute on function public.student_appeal_violations(text) to authenticated, service_role;
grant execute on function public.teacher_list_violation_exams() to authenticated, service_role;
grant execute on function public.teacher_list_exam_violations(jsonb) to authenticated, service_role;
grant execute on function public.teacher_exam_violation_summary(uuid) to authenticated, service_role;
grant execute on function public.teacher_student_violation_history(uuid, text) to authenticated, service_role;
grant execute on function public.teacher_review_exam_violation(jsonb) to authenticated, service_role;
grant execute on function public.teacher_log_violation_report(jsonb) to authenticated, service_role;
grant execute on function public.teacher_portal_appeal_violations(text) to authenticated, service_role;
grant execute on function public.admin_list_violations(jsonb) to authenticated, service_role;
grant execute on function public.admin_violation_summary(jsonb) to authenticated, service_role;
grant execute on function public.admin_student_violation_history(uuid, text) to authenticated, service_role;
grant execute on function public.admin_review_violation(jsonb) to authenticated, service_role;
grant execute on function public.admin_log_violation_report(jsonb) to authenticated, service_role;
grant execute on function public.admin_appeal_violations(text) to authenticated, service_role;
