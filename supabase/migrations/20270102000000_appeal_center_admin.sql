-- Appeal & Resolution Center, Phase 3: Central Management (Super Admin).
-- Plan: docs/appeals/implementation-plan.md
--
-- * One list of every student and teacher appeal, with figures and filters.
-- * Investigation records (append-only revisions) and a read-only view of the
--   related academic records.
-- * Responses, decisions, reopening, assignment. Every response is a message
--   in the appeal's history; nothing is sent outside it.
-- * Appeal categories are edited or switched off, never deleted.
-- * Alerts for the Super Admin bell, with a read state per administrator.
-- * Redefined: appeal__folder_uploadable (administrators may attach files),
--   admin_review_teacher_appeal (asks an old page to reload).
--   academic_teacher_appeals is not changed.
--
-- Every admin_* function below checks admin__me() first.

do $$
begin
  if to_regclass('public.appeals') is null
     or to_regprocedure('public.teacher_portal_student_appeal_action(jsonb)') is null
     or to_regprocedure('public.admin__me()') is null then
    raise exception 'Apply 20261231 and 20270101 (Appeal Center) first. Nothing was changed.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
create table if not exists public.appeal_investigations (
  id bigint generated always as identity primary key,
  appeal_id uuid not null references public.appeals(id) on delete restrict,
  revision integer not null check (revision > 0),
  verification text not null check (verification in ('verified', 'partially-verified', 'unverified', 'duplicate', 'no-issue', 'further-investigation')),
  issue_reported text not null default '' check (length(issue_reported) <= 4000),
  information_verified text not null default '' check (length(information_verified) <= 4000),
  records_checked text not null default '' check (length(records_checked) <= 4000),
  related_found text not null default '' check (length(related_found) <= 4000),
  findings text not null check (length(btrim(findings)) between 1 and 4000),
  decision text not null default '' check (length(decision) <= 4000),
  recommended_action text not null default '' check (length(recommended_action) <= 4000),
  saved_by text not null,
  at timestamptz not null default clock_timestamp(),
  unique (appeal_id, revision)
);

create table if not exists public.admin_notifications (
  id uuid primary key default gen_random_uuid(),
  priority text not null default 'normal' check (priority in ('normal', 'high')),
  title text not null check (length(title) <= 200),
  body text not null default '' check (length(body) <= 1000),
  appeal_id uuid references public.appeals(id) on delete cascade,
  for_admin text,                                   -- null: every Super Admin
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists admin_notifications_at_idx on public.admin_notifications(created_at desc);
create index if not exists admin_notifications_appeal_idx on public.admin_notifications(appeal_id) where appeal_id is not null;

create table if not exists public.admin_notification_reads (
  notification_id uuid not null references public.admin_notifications(id) on delete cascade,
  admin_email text not null,
  read_at timestamptz not null default clock_timestamp(),
  primary key (notification_id, admin_email)
);

alter table public.appeal_investigations enable row level security;
alter table public.admin_notifications enable row level security;
alter table public.admin_notification_reads enable row level security;
revoke all on public.appeal_investigations, public.admin_notifications, public.admin_notification_reads
  from public, anon, authenticated, service_role;

drop trigger if exists appeal_investigations_append_only on public.appeal_investigations;
create trigger appeal_investigations_append_only before update or delete on public.appeal_investigations
  for each row execute function public.appeal__append_only();
drop trigger if exists appeal_investigations_no_truncate on public.appeal_investigations;
create trigger appeal_investigations_no_truncate before truncate on public.appeal_investigations
  for each statement execute function public.appeal__append_only();

-- ---------------------------------------------------------------------
-- Alerts for the Super Admin
-- ---------------------------------------------------------------------
-- p_for: the responsible administrator, if any and still active; else everyone.
create or replace function public.appeal__notify_admin(p_appeal uuid, p_priority text, p_title text, p_body text, p_for text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.admin_notifications(priority, title, body, appeal_id, for_admin)
  values (coalesce(p_priority, 'normal'), left(p_title, 200), left(coalesce(p_body, ''), 1000), p_appeal,
          (select d.email from public.super_admins d where d.email = p_for and d.active));
$$;

create or replace function public.appeal__on_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_about text := (select c.label from public.appeal_categories c where c.key = new.category) || coalesce(' · ' || nullif(new.section, ''), '');
begin
  if tg_op = 'INSERT' then
    if new.legacy_reference is not null then return null; end if;   -- copied, not new
    if new.kind = 'teacher' then
      perform public.appeal__notify_admin(new.id, 'normal', 'New teacher appeal · ' || new.reference, v_about, null);
    elsif new.kind in ('group', 'section') then
      perform public.appeal__notify_admin(new.id, 'high', 'New ' || new.kind || ' appeal · ' || new.reference, v_about, null);
    elsif new.needs_admin then
      perform public.appeal__notify_admin(new.id, 'normal', 'New student appeal · ' || new.reference, v_about, null);
    end if;
    return null;
  end if;
  if new.needs_admin and not old.needs_admin and new.status = 'escalated' then
    perform public.appeal__notify_admin(new.id, 'high', 'Escalated by a teacher · ' || new.reference, v_about, null);
  end if;
  if new.reopen_requested_at is not null and old.reopen_requested_at is null then
    perform public.appeal__notify_admin(new.id, 'normal', 'Reopening requested · ' || new.reference, v_about, new.assigned_admin);
  end if;
  return null;
end;
$$;
drop trigger if exists appeals_notify_admin on public.appeals;
create trigger appeals_notify_admin after insert or update of needs_admin, reopen_requested_at on public.appeals
  for each row execute function public.appeal__on_change();

-- An answer restarts the time limit, and reaches the Super Admin when the
-- appeal is with them.
create or replace function public.appeal__on_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a public.appeals;
begin
  if new.author_role not in ('student', 'teacher') or new.response_type <> 'message'
     or new.at < clock_timestamp() - interval '1 hour' then return null; end if;   -- copied history
  select * into v_a from public.appeals a where a.id = new.appeal_id;
  if (new.author_role = 'student' and v_a.status = 'awaiting-student')
     or (new.author_role = 'teacher' and v_a.status = 'awaiting-teacher' and (new.channel = 'teacher_admin' or v_a.kind = 'teacher')) then
    update public.appeals a
       set due_at = greatest(a.due_at, clock_timestamp() + make_interval(days => case when a.needs_admin then c.admin_days else c.teacher_days end))
      from public.appeal_categories c where a.id = v_a.id and c.key = a.category;
  end if;
  -- What a teacher writes to the student is not a message to the Super Admin.
  if v_a.needs_admin and new.channel in ('shared', 'student_admin', 'teacher_admin')
     and not (new.author_role = 'teacher' and new.channel = 'shared' and v_a.kind <> 'teacher') then
    perform public.appeal__notify_admin(v_a.id, 'normal',
      case new.author_role when 'student' then 'Student replied · ' else 'Teacher replied · ' end || v_a.reference, left(new.body, 200), v_a.assigned_admin);
  end if;
  return null;
end;
$$;
drop trigger if exists appeal_messages_notify_admin on public.appeal_messages;
create trigger appeal_messages_notify_admin after insert on public.appeal_messages
  for each row execute function public.appeal__on_message();

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
-- Uploads, while the appeal is open: its submitter, its teacher, or a Super Admin.
-- At most 20 files that were uploaded but never attached, so nobody can fill the storage.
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
       and (select count(*) from storage.objects o
             where o.bucket_id = 'appeal-files' and o.name like a.id::text || '/%' and o.owner_id = auth.uid()::text
               and not exists (select 1 from public.appeal_attachments f where f.object_path = o.name)) < 20
       and (exists (select 1 from public.portal_identities i
                      join public.student_masterlist s on s.student_id = i.external_id and s.status = 'enrolled'
                     where i.portal = 'student' and i.active and i.auth_user_id = auth.uid() and i.external_id = a.student_id)
         or exists (select 1 from public.portal_identities i
                      join public.teacher_masterlist t on t.employee_id = i.external_id and t.status = 'active'
                     where i.portal = 'teacher' and i.active and i.auth_user_id = auth.uid()
                       and i.external_id in (a.teacher_id, a.assigned_teacher_id))
         or exists (select 1 from public.super_admins d
                      join auth.users u on lower(u.email) = d.email and u.email_confirmed_at is not null
                     where d.active and u.id = auth.uid())));
$$;

-- One request key gives one result, even when the answer was lost on the way.
create or replace function public.appeal__admin_once(p_admin text, p_operation text, p_key text, p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.admin_idempotency;
begin
  if length(coalesce(p_key, '')) < 8 or length(p_key) > 100 then raise exception '[VALIDATION] A valid request key is required.'; end if;
  perform pg_advisory_xact_lock(hashtext('admin:' || p_admin || ':' || p_key));
  select * into v_row from public.admin_idempotency x
   where x.actor_email = p_admin and x.operation = p_operation and x.request_key = p_key;
  if not found then return null; end if;
  if v_row.request_hash <> md5(p_request::text) then raise exception '[IDEMPOTENCY_MISMATCH] This request key was already used for something else.'; end if;
  return v_row.response;
end;
$$;

create or replace function public.appeal__admin_once_save(p_admin text, p_operation text, p_key text, p_request jsonb, p_response jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.admin_idempotency(actor_email, operation, request_key, request_hash, response)
  values (p_admin, p_operation, p_key, md5(p_request::text), p_response) on conflict do nothing;
$$;

-- The first administrator who acts becomes responsible, until it is assigned.
create or replace function public.appeal__admin_claim(p_appeal uuid, p_admin text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.appeals set assigned_admin = p_admin where id = p_appeal and assigned_admin is null;
  if found then
    insert into public.appeal_assignments(appeal_id, role, assignee_id, assigned_by, reason)
    values (p_appeal, 'admin', p_admin, p_admin, 'First administrator to act.');
  end if;
end;
$$;

-- Waiting for a Super Admin to act.
create or replace function public.appeal__needs_action(a public.appeals)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case when a.status in ('resolved', 'rejected') then a.reopen_requested_at is not null
              else a.needs_admin and a.status not in ('awaiting-student', 'awaiting-teacher') end;
$$;

create or replace function public.appeal__overdue(a public.appeals)
returns boolean
language sql
stable
set search_path = ''
as $$
  select a.status not in ('resolved', 'rejected', 'approved', 'awaiting-student', 'awaiting-teacher') and a.due_at < clock_timestamp();
$$;

-- Teachers who may help with a student appeal: those who teach the class, or
-- the same program and year level. Nobody for a complaint about a teacher.
create or replace function public.appeal__helper_teachers(p_appeal uuid)
returns table (employee_id text, full_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct t.employee_id, concat_ws(' ', nullif(t.honorific, ''), t.first_name, t.last_name)
    from public.appeals a
    join public.academic_assignments s on s.status = 'active'
    left join public.academic_classes c on c.assignment_id = s.id
    join public.teacher_masterlist t on t.employee_id = s.teacher_id and t.status = 'active'
   where a.id = p_appeal and a.kind <> 'teacher' and a.category <> 'teacher-related'
     and case when a.class_id is not null then c.id = a.class_id
              else lower(btrim(s.program)) = lower(btrim(a.program)) and s.year_level = a.year_level end;
$$;

create or replace function public.appeal__investigation_json(i public.appeal_investigations)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object('revision', i.revision, 'verification', i.verification, 'reported', i.issue_reported,
    'informationVerified', i.information_verified, 'recordsChecked', i.records_checked, 'relatedFound', i.related_found,
    'findings', i.findings, 'decision', i.decision, 'recommendedAction', i.recommended_action, 'by', i.saved_by, 'at', i.at);
$$;

-- An appeal as a Super Admin sees it: every channel, reason and file.
create or replace function public.appeal__admin_json(p_appeal uuid, p_admin text, p_full boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
      'id', a.id, 'reference', a.reference, 'legacyReference', a.legacy_reference, 'kind', a.kind,
      'category', a.category, 'categoryLabel', c.label,
      'from', case when a.kind = 'teacher' then
          jsonb_build_object('role', 'teacher', 'no', t.employee_id, 'name', public.appeal__teacher_name(t.employee_id))
        else jsonb_build_object('role', 'student', 'no', s.student_id, 'name', s.last_name || ', ' || s.first_name) end,
      'teacher', case when a.assigned_teacher_id is not null then
          jsonb_build_object('no', a.assigned_teacher_id, 'name', public.appeal__teacher_name(a.assigned_teacher_id)) end,
      'classId', a.class_id, 'subjectCode', a.subject_code, 'subjectName', a.subject_name, 'section', a.section,
      'program', a.program, 'yearLevel', a.year_level, 'unverifiedClass', a.unverified_class_text,
      'academicYear', a.academic_year, 'semester', a.semester,
      'summary', a.summary, 'excerpt', left(a.description, 160),
      'status', a.status, 'withAdmin', a.needs_admin, 'assignedAdmin', a.assigned_admin, 'version', a.version,
      'submittedAt', a.submitted_at, 'updatedAt', a.updated_at, 'resolvedAt', a.resolved_at,
      'dueAt', case when not public.appeal__is_closed(a.status) then a.due_at end,
      'overdue', public.appeal__overdue(a), 'reopenRequestedAt', a.reopen_requested_at,
      'verification', (select i.verification from public.appeal_investigations i where i.appeal_id = a.id order by i.revision desc limit 1),
      'confirmedCount', case when a.kind in ('group', 'section') then
          (select count(*) from public.appeal_participants p where p.appeal_id = a.id and p.state = 'confirmed') end)
    || case when not p_full then '{}'::jsonb else jsonb_build_object(
      'description', a.description, 'incidentDate', a.incident_date, 'contactMethod', a.contact_method,
      'contactEmail', coalesce(s.email, t.email), 'requestedAction', a.requested_action, 'aboutStudentNo', a.about_student_no,
      'examId', a.exam_id, 'examTitle', (select x.document->>'title' from public.academic_exams x where x.id = a.exam_id),
      'can', jsonb_build_object(
          'takeOver',      not a.needs_admin and not public.appeal__is_closed(a.status),
          'respond',       a.needs_admin and not public.appeal__is_closed(a.status),
          'decide',        a.needs_admin and not public.appeal__is_closed(a.status) and a.status <> 'approved',
          'reopen',        public.appeal__is_closed(a.status),
          'keepClosed',    public.appeal__is_closed(a.status) and a.reopen_requested_at is not null,
          'investigate',   a.needs_admin and not public.appeal__is_closed(a.status),
          'assignTeacher', a.needs_admin and not public.appeal__is_closed(a.status) and a.kind <> 'teacher' and a.category <> 'teacher-related'),
      'admins', coalesce((select jsonb_agg(jsonb_build_object('email', d.email, 'isMe', d.email = p_admin) order by d.email)
                            from public.super_admins d where d.active), '[]'::jsonb),
      'teachers', coalesce((select jsonb_agg(jsonb_build_object('no', q.employee_id, 'name', q.full_name) order by q.full_name)
                              from public.appeal__helper_teachers(a.id) q), '[]'::jsonb),
      'participants', case when a.kind in ('group', 'section') then coalesce((
          select jsonb_agg(jsonb_build_object('studentNo', ps.student_id, 'name', ps.last_name || ', ' || ps.first_name,
                             'state', p.state, 'representative', p.is_representative)
                           order by p.is_representative desc, lower(ps.last_name), lower(ps.first_name))
            from public.appeal_participants p join public.student_masterlist ps on ps.student_id = p.student_id
           where p.appeal_id = a.id), '[]'::jsonb) end,
      'files', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'messageId', f.message_id, 'name', f.file_name, 'type', f.mime_type,
                                  'size', f.size_bytes, 'path', f.object_path) order by f.created_at, f.id)
                           from public.appeal_attachments f where f.appeal_id = a.id), '[]'::jsonb),
      'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'channel', m.channel, 'role', m.author_role,
                                  'mine', m.author_role = 'admin' and m.author_id = p_admin,
                                  'author', case m.author_role when 'teacher' then public.appeal__teacher_name(m.author_id)
                                                               when 'student' then s.first_name || ' ' || s.last_name
                                                               when 'admin' then m.author_id end,
                                  'type', m.response_type, 'body', m.body, 'at', m.at) order by m.at, m.id)
                              from public.appeal_messages m where m.appeal_id = a.id), '[]'::jsonb),
      'history', coalesce((select jsonb_agg(jsonb_build_object('status', h.to_status, 'role', h.actor_role, 'actor', h.actor_id,
                                  'note', h.public_note, 'reason', h.reason, 'at', h.at) order by h.id)
                             from public.appeal_status_history h where h.appeal_id = a.id), '[]'::jsonb),
      'assignments', coalesce((select jsonb_agg(jsonb_build_object('role', g.role,
                                  'to', case when g.role = 'teacher' then public.appeal__teacher_name(g.assignee_id) else g.assignee_id end,
                                  'by', g.assigned_by, 'reason', g.reason, 'at', g.at) order by g.id)
                                 from public.appeal_assignments g where g.appeal_id = a.id), '[]'::jsonb),
      'investigations', coalesce((select jsonb_agg(public.appeal__investigation_json(i) order by i.revision desc)
                                    from public.appeal_investigations i where i.appeal_id = a.id), '[]'::jsonb)) end
    from public.appeals a
    join public.appeal_categories c on c.key = a.category
    left join public.student_masterlist s on s.student_id = a.student_id
    left join public.teacher_masterlist t on t.employee_id = a.teacher_id
   where a.id = p_appeal;
$$;

-- ---------------------------------------------------------------------
-- A. The list
-- ---------------------------------------------------------------------
-- p: { view: action|waiting|teachers|overdue|open|closed|all, status?, kind?, category?, program?, yearLevel?,
--      section?, subject?, teacher?, term?: "2026-2027|first", from?, to?, handledBy?: me|nobody, q?, page?, pageSize? }
create or replace function public.admin_list_appeals(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_view text := coalesce(nullif(p->>'view', ''), 'action');
  v_status text := coalesce(p->>'status', '');
  v_kind text := coalesce(p->>'kind', '');
  v_cat text := coalesce(p->>'category', '');
  v_program text := coalesce(p->>'program', '');
  v_year text := coalesce(p->>'yearLevel', '');
  v_section text := coalesce(p->>'section', '');
  v_subject text := coalesce(p->>'subject', '');
  v_teacher text := coalesce(p->>'teacher', '');
  v_term text := coalesce(p->>'term', '');
  v_handled text := coalesce(p->>'handledBy', '');
  v_q text := lower(btrim(coalesce(p->>'q', '')));
  v_from date;
  v_to date;
  v_page integer;
  v_size integer;
  v_total integer;
  v_items jsonb;
begin
  if v_view not in ('action', 'waiting', 'teachers', 'overdue', 'open', 'closed', 'all') then raise exception '[VALIDATION] Unknown appeal list.'; end if;
  if v_kind not in ('', 'individual', 'group', 'section', 'teacher') then raise exception '[VALIDATION] Unknown kind of appeal.'; end if;
  if v_handled not in ('', 'me', 'nobody') then raise exception '[VALIDATION] Unknown administrator filter.'; end if;
  if length(v_q) > 100 then raise exception '[VALIDATION] The search can be at most 100 characters.'; end if;
  begin
    v_from := nullif(p->>'from', '')::date;
    v_to := nullif(p->>'to', '')::date;
  exception when others then
    raise exception '[VALIDATION] Enter valid dates.';
  end;
  if v_from > v_to then raise exception '[VALIDATION] The first date must be before the last date.'; end if;
  v_page := case when p->>'page' ~ '^[0-9]{1,6}$' then greatest((p->>'page')::integer, 1) else 1 end;
  v_size := case when p->>'pageSize' ~ '^[0-9]{1,3}$' then least(greatest((p->>'pageSize')::integer, 1), 100) else 25 end;

  with f as (
    select a.id, row_number() over (
             order by case when v_view in ('action', 'overdue') then a.due_at end asc nulls last, a.updated_at desc, a.id) as ord
      from public.appeals a
      join public.appeal_categories c on c.key = a.category
      left join public.student_masterlist s on s.student_id = a.student_id
      left join public.teacher_masterlist t on t.employee_id = coalesce(a.teacher_id, a.assigned_teacher_id)
     where case v_view
             when 'action'   then public.appeal__needs_action(a)
             when 'waiting'  then a.needs_admin and a.status in ('awaiting-student', 'awaiting-teacher')
             when 'teachers' then not a.needs_admin and not public.appeal__is_closed(a.status)
             when 'overdue'  then public.appeal__overdue(a)
             when 'open'     then not public.appeal__is_closed(a.status)
             when 'closed'   then public.appeal__is_closed(a.status)
             else true end
       and (v_status = '' or a.status = v_status)
       and (v_kind = '' or a.kind = v_kind)
       and (v_cat = '' or a.category = v_cat)
       and (v_program = '' or a.program = v_program)
       and (v_year = '' or a.year_level::text = v_year)
       and (v_section = '' or a.section = v_section)
       and (v_subject = '' or a.subject_code = v_subject)
       and (v_teacher = '' or v_teacher in (a.teacher_id, a.assigned_teacher_id))
       and (v_term = '' or a.academic_year || '|' || a.semester = v_term)
       and (v_handled = '' or (v_handled = 'me' and a.assigned_admin = v_me) or (v_handled = 'nobody' and a.needs_admin and a.assigned_admin is null))
       and (v_from is null or a.submitted_at >= (v_from::timestamp at time zone 'Asia/Manila'))
       and (v_to is null or a.submitted_at < ((v_to + 1)::timestamp at time zone 'Asia/Manila'))
       and (v_q = '' or position(v_q in lower(concat_ws(' ', a.reference, a.legacy_reference, s.student_id, s.first_name, s.last_name, s.first_name,
                                  t.employee_id, t.first_name, t.last_name, t.first_name, a.about_student_no, a.subject_code, a.subject_name, a.section,
                                  c.label, a.summary, a.description))) > 0)
  )
  select (select count(*)::integer from f),
         coalesce((select jsonb_agg(public.appeal__admin_json(f.id, v_me, false) order by f.ord)
                     from f where f.ord > (v_page - 1) * v_size and f.ord <= v_page * v_size), '[]'::jsonb)
    into v_total, v_items;

  return jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size,
    'pages', greatest(ceil(v_total::numeric / v_size)::integer, 1),
    'counts', (select jsonb_build_object(
        'action',    count(*) filter (where public.appeal__needs_action(a)),
        'waiting',   count(*) filter (where a.needs_admin and a.status in ('awaiting-student', 'awaiting-teacher')),
        'teachers',  count(*) filter (where not a.needs_admin and not public.appeal__is_closed(a.status)),
        'overdue',   count(*) filter (where public.appeal__overdue(a)),
        'open',      count(*) filter (where not public.appeal__is_closed(a.status)),
        'closed',    count(*) filter (where public.appeal__is_closed(a.status)),
        'all',       count(*),
        'submitted', count(*) filter (where a.status = 'submitted'),
        'escalated', count(*) filter (where a.status = 'escalated'),
        'reopened',  count(*) filter (where a.status = 'reopened'),
        'resolved',  count(*) filter (where a.status = 'resolved'),
        'group',     count(*) filter (where a.kind = 'group'),
        'section',   count(*) filter (where a.kind = 'section'),
        'teacher',   count(*) filter (where a.kind = 'teacher'))
      from public.appeals a));
end;
$$;

-- Values that exist in the appeals, for the filter lists.
create or replace function public.admin_appeal_filters()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
begin
  return jsonb_build_object(
    'categories', coalesce((select jsonb_agg(jsonb_build_object('key', c.key, 'label', c.label, 'audience', c.audience) order by c.audience, c.sort, c.label)
                              from public.appeal_categories c), '[]'::jsonb),
    'programs', coalesce((select jsonb_agg(q.v order by q.v) from (select distinct a.program as v from public.appeals a where a.program <> '') q), '[]'::jsonb),
    'sections', coalesce((select jsonb_agg(q.v order by q.v) from (select distinct a.section as v from public.appeals a where a.section <> '') q), '[]'::jsonb),
    'subjects', coalesce((select jsonb_agg(jsonb_build_object('code', q.code, 'name', q.name) order by q.code)
                            from (select a.subject_code as code, max(a.subject_name) as name from public.appeals a where a.subject_code <> '' group by 1) q), '[]'::jsonb),
    'teachers', coalesce((select jsonb_agg(jsonb_build_object('no', t.employee_id, 'name', public.appeal__teacher_name(t.employee_id)) order by lower(t.last_name), lower(t.first_name))
                            from public.teacher_masterlist t
                           where exists (select 1 from public.appeals a where a.teacher_id = t.employee_id)
                              or exists (select 1 from public.appeals a where a.assigned_teacher_id = t.employee_id)), '[]'::jsonb),
    'terms', coalesce((select jsonb_agg(jsonb_build_object('academicYear', q.y, 'semester', q.s) order by q.y desc, array_position(array['summer', 'second', 'first'], q.s))
                         from (select distinct a.academic_year as y, a.semester as s from public.appeals a where a.academic_year <> '' and a.semester <> '') q), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------
-- B. One appeal (opening it is recorded in the audit log)
-- ---------------------------------------------------------------------
create or replace function public.admin_open_appeal(p_reference text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_ref text := upper(btrim(coalesce(p_reference, '')));
  v_a public.appeals;
begin
  select * into v_a from public.appeals a where a.reference = v_ref or a.legacy_reference = v_ref;
  if not found then raise exception '[NOT_FOUND] Appeal not found.'; end if;
  perform public.admin__log(v_me, 'appeal.view', v_a.reference);
  return public.appeal__admin_json(v_a.id, v_me, true);
end;
$$;

-- The official records around an appeal. Read-only: answers to examinations
-- are not included, and nothing here says what caused a problem.
create or replace function public.admin_appeal_records(p_reference text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_a public.appeals;
  v_student text;
begin
  select * into v_a from public.appeals a where a.reference = upper(btrim(coalesce(p_reference, '')));
  if not found then raise exception '[NOT_FOUND] Appeal not found.'; end if;
  -- A teacher may name a student; it counts only if that student exists.
  v_student := coalesce(v_a.student_id, (select s.student_id from public.student_masterlist s where s.student_id = v_a.about_student_no));
  return jsonb_build_object(
    'student', (select jsonb_build_object('studentNo', s.student_id, 'name', concat_ws(' ', s.first_name, nullif(s.middle_name, ''), s.last_name),
                    'program', s.program, 'yearLevel', s.year_level, 'section', s.section, 'status', s.status, 'email', s.email,
                    'academicYear', s.academic_year, 'semester', s.semester,
                    'signedIn', exists (select 1 from public.portal_identities i where i.portal = 'student' and i.external_id = s.student_id and i.auth_user_id is not null))
                  from public.student_masterlist s where s.student_id = v_student),
    'teacher', (select jsonb_build_object('employeeId', t.employee_id, 'name', public.appeal__teacher_name(t.employee_id), 'title', t.title,
                    'department', t.department, 'status', t.status, 'email', t.email,
                    'signedIn', exists (select 1 from public.portal_identities i where i.portal = 'teacher' and i.external_id = t.employee_id and i.auth_user_id is not null))
                  from public.teacher_masterlist t where t.employee_id = coalesce(v_a.teacher_id, v_a.assigned_teacher_id)),
    'enrollments', case when v_student is not null then coalesce((
        select jsonb_agg(jsonb_build_object('subjectCode', s.subject_code, 'subjectName', s.subject_name, 'section', s.section,
                 'academicYear', s.academic_year, 'semester', s.semester, 'teacher', public.appeal__teacher_name(s.teacher_id),
                 'status', e.status, 'joinedAt', e.joined_at, 'leftAt', e.left_at, 'sameClass', c.id = v_a.class_id)
                 order by (c.id = v_a.class_id) desc nulls last, s.academic_year desc, s.subject_code)
          from public.academic_enrollments e join public.academic_classes c on c.id = e.class_id
          join public.academic_assignments s on s.id = c.assignment_id where e.student_id = v_student), '[]'::jsonb) end,
    'assignments', case when v_a.teacher_id is not null then coalesce((
        select jsonb_agg(jsonb_build_object('subjectCode', s.subject_code, 'subjectName', s.subject_name, 'section', s.section, 'program', s.program,
                 'yearLevel', s.year_level, 'academicYear', s.academic_year, 'semester', s.semester, 'status', s.status, 'classStatus', c.status,
                 'sameClass', c.id = v_a.class_id) order by (c.id = v_a.class_id) desc nulls last, s.academic_year desc, s.subject_code)
          from public.academic_assignments s left join public.academic_classes c on c.assignment_id = s.id where s.teacher_id = v_a.teacher_id), '[]'::jsonb) end,
    'class', (select jsonb_build_object('subjectCode', s.subject_code, 'subjectName', s.subject_name, 'section', s.section, 'program', s.program,
                  'yearLevel', s.year_level, 'teacher', public.appeal__teacher_name(s.teacher_id), 'status', c.status, 'assignmentStatus', s.status,
                  'students', (select count(*) from public.academic_enrollments e where e.class_id = c.id and e.status = 'active'))
                from public.academic_classes c join public.academic_assignments s on s.id = c.assignment_id where c.id = v_a.class_id),
    'exams', case when v_a.class_id is not null then coalesce((
        select jsonb_agg(jsonb_build_object('id', x.id, 'title', coalesce(nullif(x.document->>'title', ''), 'Examination'), 'type', x.document->>'type', 'status', x.status,
                 'availableAt', x.document->>'availableAt', 'deadline', x.document->>'deadline', 'releasedAt', x.results_released_at, 'reported', x.id = v_a.exam_id,
                 'total', public.academic__portal_exam_total(x.document),
                 'submitted', (select count(distinct t.student_id) from public.academic_exam_attempts t where t.exam_id = x.id and t.status = 'submitted'),
                 'ungraded', (select count(*) from public.academic_exam_attempts t where t.exam_id = x.id and t.status = 'submitted' and t.grade_status in ('needs-grading', 'draft')),
                 'attempts', case when v_student is not null then coalesce((
                     select jsonb_agg(jsonb_build_object('no', t.attempt_no, 'status', t.status, 'reason', t.reason, 'startedAt', t.started_at, 'submittedAt', t.submitted_at,
                              'gradeStatus', t.grade_status, 'releasedAt', t.released_at, 'gradeChanges', jsonb_array_length(t.grade_history),
                              'score', case when t.status = 'submitted' then public.academic_exam__score(x.document, t.auto_scores, t.manual_scores)->'score' end,
                              'warnings', (select count(*) from public.academic_exam_integrity_events g where g.attempt_id = t.id)) order by t.attempt_no)
                       from public.academic_exam_attempts t where t.exam_id = x.id and t.student_id = v_student), '[]'::jsonb) end)
                 order by (x.id = v_a.exam_id) desc nulls last, x.updated_at desc)
          from public.academic_exams x
         where x.class_id = v_a.class_id and (v_a.teacher_id is not null or public.academic__portal_was_published(x.id, x.status))), '[]'::jsonb) end,
    'participants', case when v_a.kind in ('group', 'section') then coalesce((
        select jsonb_agg(jsonb_build_object('studentNo', s.student_id, 'name', s.last_name || ', ' || s.first_name, 'state', q.state,
                 'representative', q.is_representative, 'accountStatus', s.status,
                 'enrolled', exists (select 1 from public.academic_enrollments e where e.class_id = v_a.class_id and e.student_id = s.student_id and e.status = 'active'),
                 'submitted', w.submitted, 'graded', w.graded, 'released', w.released)
                 order by array_position(array['confirmed', 'invited', 'declined'], q.state), lower(s.last_name), lower(s.first_name))
          from public.appeal_participants q join public.student_masterlist s on s.student_id = q.student_id
          left join lateral (
            select count(distinct t.exam_id) as submitted, count(distinct t.exam_id) filter (where t.grade_status = 'final') as graded,
                   count(distinct t.exam_id) filter (where t.released_at is not null or x.results_released_at is not null) as released
              from public.academic_exam_attempts t join public.academic_exams x on x.id = t.exam_id
             where t.student_id = s.student_id and t.status = 'submitted' and x.class_id = v_a.class_id and (v_a.exam_id is null or x.id = v_a.exam_id)) w on true
         where q.appeal_id = v_a.id), '[]'::jsonb) end,
    'activity', coalesce((select jsonb_agg(jsonb_build_object('at', q.at, 'who', q.who, 'action', q.action) order by q.at desc)
        from (select * from (
                (select e.at, e.actor_portal || ':' || e.actor_id as who, e.action from public.academic_audit_events e
                  where v_a.class_id is not null and e.class_id = v_a.class_id and (v_student is null or e.student_id is null or e.student_id = v_student)
                  order by e.at desc limit 25)
                union all
                (select l.at, l.actor, l.action from public.admin_activity l
                  where l.actor = case when v_a.kind = 'teacher' then 'teacher:' || v_a.teacher_id else 'student:' || v_a.student_id end
                  order by l.at desc limit 25)) u order by u.at desc limit 30) q), '[]'::jsonb),
    -- Same category, and the same class (or section and term). A hint, not a conclusion.
    'others', coalesce((select jsonb_agg(public.appeal__admin_json(q.id, v_me, false) order by q.submitted_at desc)
        from (select a.id, a.submitted_at from public.appeals a
               where a.id <> v_a.id and a.category = v_a.category
                 and ((v_a.class_id is not null and a.class_id = v_a.class_id)
                   or (v_a.section <> '' and a.section = v_a.section and a.academic_year = v_a.academic_year and a.semester = v_a.semester))
               order by a.submitted_at desc limit 20) q), '[]'::jsonb),
    'fromSame', coalesce((select jsonb_agg(public.appeal__admin_json(q.id, v_me, false) order by q.submitted_at desc)
        from (select a.id, a.submitted_at from public.appeals a
               where a.id <> v_a.id and (a.student_id = v_a.student_id or a.teacher_id = v_a.teacher_id)
               order by a.submitted_at desc limit 10) q), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------
-- C. Responses and decisions
-- ---------------------------------------------------------------------
-- p: { reference, type, to?: both|student|teacher, message, version, idempotencyKey }
--   message, acknowledgment, decision   an answer
--   info-request         → Awaiting Student / Awaiting Teacher Response
--   under-investigation  → Under Investigation
--   approved, rejected   the reason is required; rejecting needs a finished investigation
--   resolved             closes the appeal
--   reopened             a closed appeal, with the reason
--   keep-closed          answers a request to reopen without reopening
--   take-over            an appeal a teacher is handling
--   note                 Super Admins only
-- A decision is always sent to everyone in the appeal. Returns { appeal, messageId }.
create or replace function public.admin_respond_appeal(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_ref text := upper(btrim(coalesce(p->>'reference', '')));
  v_type text := coalesce(p->>'type', '');
  v_to text := coalesce(nullif(p->>'to', ''), 'both');
  v_body text := btrim(coalesce(p->>'message', ''));
  v_request jsonb := p - 'idempotencyKey';
  v_prior jsonb;
  v_a public.appeals;
  v_label text;
  v_days integer;
  v_channel text;
  v_title text;
  v_high text;
  v_found text;
  v_msg uuid;
begin
  if v_type not in ('message', 'acknowledgment', 'info-request', 'under-investigation', 'decision', 'approved', 'rejected', 'resolved',
                    'reopened', 'keep-closed', 'take-over', 'note') then
    raise exception '[VALIDATION] Choose a response.';
  end if;
  if v_to not in ('both', 'student', 'teacher') then raise exception '[VALIDATION] Choose who receives it.'; end if;
  v_prior := public.appeal__admin_once(v_me, 'appeal.respond', p->>'idempotencyKey', v_request);
  if v_prior is not null then
    return v_prior || jsonb_build_object('appeal', public.appeal__admin_json((v_prior->>'id')::uuid, v_me, true));
  end if;

  select * into v_a from public.appeals a where a.reference = v_ref for update;
  if not found then raise exception '[NOT_FOUND] Appeal not found.'; end if;
  if length(v_body) < 1 or length(v_body) > 4000 then raise exception '[VALIDATION] Write a message of at most 4000 characters.'; end if;
  if v_type in ('approved', 'rejected', 'reopened', 'keep-closed', 'take-over') and length(v_body) < 20 then
    raise exception '[VALIDATION] Explain the reason in at least 20 characters.';
  end if;

  -- What is possible from here.
  if v_type in ('reopened', 'keep-closed') then
    if not public.appeal__is_closed(v_a.status) then raise exception '[VERSION_CONFLICT] This appeal is already open.'; end if;
    if v_type = 'keep-closed' and v_a.reopen_requested_at is null then raise exception '[VERSION_CONFLICT] Nobody is waiting for an answer about reopening.'; end if;
  elsif v_type <> 'note' then
    if public.appeal__is_closed(v_a.status) then raise exception '[CLOSED] This appeal is closed. Reopen it first.'; end if;
    if v_type = 'take-over' and v_a.needs_admin then raise exception '[VERSION_CONFLICT] This appeal is already with the Super Admin.'; end if;
    if v_type <> 'take-over' and not v_a.needs_admin then raise exception '[TAKE_OVER] A teacher is handling this appeal. Take it over first.'; end if;
    if v_a.status = 'approved' and v_type in ('info-request', 'under-investigation', 'approved', 'rejected') then
      raise exception '[VERSION_CONFLICT] This appeal is already approved. It can only be marked resolved.';
    end if;
  end if;
  if v_type not in ('note', 'message', 'acknowledgment') and p->>'version' is distinct from v_a.version::text then
    raise exception '[VERSION_CONFLICT] This appeal changed since you opened it. Read the latest messages, then try again.';
  end if;
  if v_type = 'rejected' then
    select i.verification into v_found from public.appeal_investigations i where i.appeal_id = v_a.id order by i.revision desc limit 1;
    if v_found is null then raise exception '[INVESTIGATION_REQUIRED] Save the investigation before rejecting an appeal.'; end if;
    if v_found in ('unverified', 'further-investigation') then
      raise exception '[INVESTIGATION_REQUIRED] A problem that could not be verified yet is not a reason to reject. Finish the investigation first.';
    end if;
  end if;

  -- Who reads it. A decision, and anything on a teacher's own appeal, is shared.
  if v_a.kind = 'teacher' or v_type not in ('message', 'acknowledgment', 'info-request', 'under-investigation', 'note') then v_to := 'both'; end if;
  if v_to = 'teacher' and v_a.assigned_teacher_id is null then raise exception '[VALIDATION] No teacher is assigned to this appeal.'; end if;
  v_channel := case when v_type = 'note' then 'admin_note' when v_to = 'student' then 'student_admin' when v_to = 'teacher' then 'teacher_admin' else 'shared' end;

  select c.label, c.admin_days into v_label, v_days from public.appeal_categories c where c.key = v_a.category;
  insert into public.appeal_messages(appeal_id, channel, author_role, author_id, response_type, body)
  values (v_a.id, v_channel, 'admin', v_me,
          case v_type when 'note' then 'message' when 'keep-closed' then 'decision' when 'take-over' then 'under-investigation' else v_type end, v_body)
  returning id into v_msg;

  if v_type = 'take-over' then
    update public.appeals set needs_admin = true, due_at = clock_timestamp() + make_interval(days => v_days) where id = v_a.id;
    perform public.appeal__set_status(v_a.id, 'under-investigation', 'admin', v_me, 'The Super Admin is now handling this.', v_body);
  elsif v_type = 'reopened' then
    update public.appeals set needs_admin = true, reopen_requested_at = null, due_at = clock_timestamp() + make_interval(days => v_days) where id = v_a.id;
    perform public.appeal__set_status(v_a.id, 'reopened', 'admin', v_me, 'Reopened by the Super Admin.', v_body);
  elsif v_type = 'keep-closed' then
    update public.appeals set reopen_requested_at = null, updated_at = clock_timestamp(), version = version + 1 where id = v_a.id;
  elsif v_type <> 'note' then
    -- Answering or deciding starts the investigation; an acknowledgment only says it arrived.
    if v_type = 'under-investigation'
       or (v_a.status in ('submitted', 'escalated', 'reopened') and v_type <> 'acknowledgment')
       or v_a.status = 'awaiting-admin'
       or (v_a.status in ('awaiting-student', 'awaiting-teacher') and v_type in ('approved', 'rejected', 'resolved')) then
      perform public.appeal__set_status(v_a.id, 'under-investigation', 'admin', v_me, 'The Super Admin is investigating.', null);
    end if;
    if v_type = 'info-request' then
      perform public.appeal__set_status(v_a.id, case when v_to = 'teacher' or v_a.kind = 'teacher' then 'awaiting-teacher' else 'awaiting-student' end,
        'admin', v_me, 'The Super Admin needs more information.', null);
    elsif v_type in ('approved', 'rejected', 'resolved') then
      perform public.appeal__set_status(v_a.id, v_type, 'admin', v_me,
        case v_type when 'approved' then 'Approved by the Super Admin.' when 'rejected' then 'Rejected by the Super Admin.' else 'Resolved by the Super Admin.' end, v_body);
    end if;
    update public.appeals set updated_at = clock_timestamp(), version = version + 1 where id = v_a.id;
  end if;
  if v_type not in ('note', 'keep-closed') then perform public.appeal__admin_claim(v_a.id, v_me); end if;

  if v_type <> 'note' then
    v_title := case v_type
      when 'message' then 'The Super Admin replied' when 'acknowledgment' then 'The Super Admin received it'
      when 'info-request' then 'More information needed' when 'under-investigation' then 'The Super Admin is investigating'
      when 'decision' then 'Administrative decision' when 'approved' then 'Appeal approved' when 'rejected' then 'Appeal rejected'
      when 'resolved' then 'Appeal resolved' when 'reopened' then 'Appeal reopened'
      when 'keep-closed' then 'About reopening' else 'Now with the Super Admin' end || ' · ' || v_ref;
    v_high := case when v_type in ('info-request', 'approved', 'rejected', 'decision') then 'high' else 'normal' end;
    if v_a.kind = 'teacher' then
      perform public.appeal__notify_teacher(v_a.teacher_id, v_a.id, v_high, v_title, left(v_body, 200));
    else
      if v_channel = 'shared' then
        perform public.appeal__notify_students(v_a.id, v_high, v_title, left(v_body, 200));
      elsif v_channel = 'student_admin' then
        perform public.appeal__notify_student(v_a.student_id, v_a.id, v_high, v_title, left(v_body, 200), false);
      end if;
      if v_channel in ('shared', 'teacher_admin') then
        perform public.appeal__notify_teacher(v_a.assigned_teacher_id, v_a.id, v_high, v_title, left(v_body, 200));
      end if;
    end if;
  end if;

  perform public.admin__log(v_me, 'appeal.' || v_type, v_ref || ' · ' || v_label || case when v_channel in ('student_admin', 'teacher_admin') then ' · to the ' || v_to || ' only' else '' end);
  v_prior := jsonb_build_object('id', v_a.id, 'messageId', v_msg);
  perform public.appeal__admin_once_save(v_me, 'appeal.respond', p->>'idempotencyKey', v_request, v_prior);
  return v_prior || jsonb_build_object('appeal', public.appeal__admin_json(v_a.id, v_me, true));
end;
$$;

-- p: { reference, verification, reported, informationVerified, recordsChecked, relatedFound, findings, decision,
--      recommendedAction, baseRevision }. Each save adds a revision; the earlier ones stay.
create or replace function public.admin_investigate_appeal(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_a public.appeals;
  v_last public.appeal_investigations;
  v_new public.appeal_investigations;
  k text;
begin
  select * into v_a from public.appeals a where a.reference = upper(btrim(coalesce(p->>'reference', ''))) for update;
  if not found then raise exception '[NOT_FOUND] Appeal not found.'; end if;
  if public.appeal__is_closed(v_a.status) then raise exception '[CLOSED] This appeal is closed. Reopen it first.'; end if;
  if not v_a.needs_admin then raise exception '[TAKE_OVER] A teacher is handling this appeal. Take it over first.'; end if;
  if coalesce(p->>'verification', '') not in ('verified', 'partially-verified', 'unverified', 'duplicate', 'no-issue', 'further-investigation') then
    raise exception '[VALIDATION] Choose the result of the investigation.';
  end if;
  foreach k in array array['reported', 'informationVerified', 'recordsChecked', 'relatedFound', 'findings', 'decision', 'recommendedAction'] loop
    if length(btrim(coalesce(p->>k, ''))) > 4000 then raise exception '[VALIDATION] Keep each part under 4000 characters.'; end if;
  end loop;
  if btrim(coalesce(p->>'findings', '')) = '' then raise exception '[VALIDATION] Write the findings.'; end if;

  v_new.verification := p->>'verification';
  v_new.issue_reported := btrim(coalesce(p->>'reported', ''));
  v_new.information_verified := btrim(coalesce(p->>'informationVerified', ''));
  v_new.records_checked := btrim(coalesce(p->>'recordsChecked', ''));
  v_new.related_found := btrim(coalesce(p->>'relatedFound', ''));
  v_new.findings := btrim(p->>'findings');
  v_new.decision := btrim(coalesce(p->>'decision', ''));
  v_new.recommended_action := btrim(coalesce(p->>'recommendedAction', ''));

  select * into v_last from public.appeal_investigations i where i.appeal_id = v_a.id order by i.revision desc limit 1;
  -- The same save sent twice (a lost answer) is not a new revision.
  if v_last.id is not null and v_last.saved_by = v_me
     and (v_last.verification, v_last.issue_reported, v_last.information_verified, v_last.records_checked, v_last.related_found, v_last.findings, v_last.decision, v_last.recommended_action)
       = (v_new.verification, v_new.issue_reported, v_new.information_verified, v_new.records_checked, v_new.related_found, v_new.findings, v_new.decision, v_new.recommended_action) then
    return public.appeal__admin_json(v_a.id, v_me, true);
  end if;
  if p->>'baseRevision' is distinct from coalesce(v_last.revision, 0)::text then
    raise exception '[VERSION_CONFLICT] Another administrator saved this investigation. Read their version first.';
  end if;

  insert into public.appeal_investigations(appeal_id, revision, verification, issue_reported, information_verified, records_checked,
      related_found, findings, decision, recommended_action, saved_by)
  values (v_a.id, coalesce(v_last.revision, 0) + 1, v_new.verification, v_new.issue_reported, v_new.information_verified, v_new.records_checked,
      v_new.related_found, v_new.findings, v_new.decision, v_new.recommended_action, v_me);
  if v_a.status in ('submitted', 'escalated', 'reopened') then
    perform public.appeal__set_status(v_a.id, 'under-investigation', 'admin', v_me, 'The Super Admin is investigating.', null);
  end if;
  perform public.appeal__admin_claim(v_a.id, v_me);
  perform public.admin__log(v_me, 'appeal.investigate', v_a.reference || ' · ' || v_new.verification);
  return public.appeal__admin_json(v_a.id, v_me, true);
end;
$$;

-- p: { reference, role: admin|teacher, to, reason, version }
create or replace function public.admin_assign_appeal(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_role text := coalesce(p->>'role', '');
  v_to text := btrim(coalesce(p->>'to', ''));
  v_reason text := btrim(coalesce(p->>'reason', ''));
  v_a public.appeals;
begin
  if v_role not in ('admin', 'teacher') then raise exception '[VALIDATION] Choose an administrator or a teacher.'; end if;
  select * into v_a from public.appeals a where a.reference = upper(btrim(coalesce(p->>'reference', ''))) for update;
  if not found then raise exception '[NOT_FOUND] Appeal not found.'; end if;
  if public.appeal__is_closed(v_a.status) then raise exception '[CLOSED] This appeal is closed. Reopen it first.'; end if;
  if not v_a.needs_admin then raise exception '[TAKE_OVER] A teacher is handling this appeal. Take it over first.'; end if;
  if length(v_reason) < 1 or length(v_reason) > 500 then raise exception '[VALIDATION] Write the reason in at most 500 characters.'; end if;
  if p->>'version' is distinct from v_a.version::text then
    raise exception '[VERSION_CONFLICT] This appeal changed since you opened it. Read the latest messages, then try again.';
  end if;

  if v_role = 'admin' then
    v_to := lower(v_to);
    if not exists (select 1 from public.super_admins d where d.email = v_to and d.active) then raise exception '[VALIDATION] Choose an active Super Admin.'; end if;
    if v_a.assigned_admin = v_to then raise exception '[VALIDATION] This administrator is already responsible.'; end if;
    update public.appeals set assigned_admin = v_to, updated_at = clock_timestamp(), version = version + 1 where id = v_a.id;
    if v_to <> v_me then perform public.appeal__notify_admin(v_a.id, 'high', 'Assigned to you · ' || v_a.reference, v_reason, v_to); end if;
  else
    if v_a.category = 'teacher-related' then raise exception '[NOT_ALLOWED] A concern about a teacher cannot be shown to teachers.'; end if;
    if not exists (select 1 from public.appeal__helper_teachers(v_a.id) q where q.employee_id = v_to) then
      raise exception '[VALIDATION] Choose a teacher of this class, or of the same program and year level.';
    end if;
    if v_a.assigned_teacher_id = v_to then raise exception '[VALIDATION] This teacher is already assigned.'; end if;
    update public.appeals set assigned_teacher_id = v_to, updated_at = clock_timestamp(), version = version + 1 where id = v_a.id;
    perform public.appeal__notify_teacher(v_to, v_a.id, 'high', 'The Super Admin asks for your help · ' || v_a.reference, v_reason);
    perform public.appeal__notify_student(v_a.student_id, v_a.id, 'normal', 'A teacher was added · ' || v_a.reference,
      public.appeal__teacher_name(v_to) || ' can now read this appeal.', false);
  end if;
  insert into public.appeal_assignments(appeal_id, role, assignee_id, assigned_by, reason) values (v_a.id, v_role, v_to, v_me, v_reason);
  perform public.admin__log(v_me, 'appeal.assign', v_a.reference || ' · ' || v_to);
  return public.appeal__admin_json(v_a.id, v_me, true);
end;
$$;

-- Registers one uploaded file with a message this administrator wrote.
create or replace function public.admin_attach_appeal_file(p_appeal_id uuid, p_message_id uuid, p_path text, p_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_a public.appeals;
  v_channel text;
  v_file jsonb;
  v_id uuid;
begin
  select * into v_a from public.appeals a where a.id = p_appeal_id for update;
  if not found then raise exception '[NOT_FOUND] Appeal not found.'; end if;
  if public.appeal__is_closed(v_a.status) then raise exception '[CLOSED] Files cannot be added to a closed appeal.'; end if;
  select m.channel into v_channel from public.appeal_messages m
   where m.id = p_message_id and m.appeal_id = v_a.id and m.author_role = 'admin' and m.author_id = v_me;
  if not found then raise exception '[NOT_FOUND] That message is not yours.'; end if;
  if (select count(*) from public.appeal_attachments f where f.message_id = p_message_id) >= 5 then
    raise exception '[LIMIT] You can attach up to 5 files at a time.';
  end if;
  v_file := public.appeal__file_check(v_a.id, p_path, p_name);
  insert into public.appeal_attachments(appeal_id, message_id, channel, object_path, file_name, mime_type, size_bytes, uploaded_role, uploaded_by)
  values (v_a.id, p_message_id, v_channel, p_path, v_file->>'name', v_file->>'type', (v_file->>'size')::bigint, 'admin', v_me)
  returning id into v_id;
  perform public.admin__log(v_me, 'appeal.file.upload', v_a.reference || ' · ' || (v_file->>'name'));
  return v_file || jsonb_build_object('id', v_id, 'path', p_path);
end;
$$;

-- ---------------------------------------------------------------------
-- D. Categories
-- ---------------------------------------------------------------------
create or replace function public.admin_appeal_categories()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('key', c.key, 'audience', c.audience, 'label', c.label, 'hint', c.hint, 'active', c.active,
           'sort', c.sort, 'route', c.route, 'teacherDays', c.teacher_days, 'adminDays', c.admin_days, 'updatedAt', c.updated_at,
           'fixedRoute', c.audience = 'teacher' or c.key = 'teacher-related',
           'used', (select count(*) from public.appeals a where a.category = c.key)) order by c.audience, c.sort, c.label)
         from public.appeal_categories c), '[]'::jsonb);
end;
$$;

-- p: { key?: existing, audience (new only), label, hint, active, sort, route, teacherDays, adminDays, updatedAt }
create or replace function public.admin_save_appeal_category(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_key text := nullif(p->>'key', '');
  v_label text := btrim(coalesce(p->>'label', ''));
  v_hint text := btrim(coalesce(p->>'hint', ''));
  v_audience text := coalesce(p->>'audience', '');
  v_route text := coalesce(p->>'route', '');
  v_active boolean := coalesce(p->>'active', '') = 'true';
  v_cur public.appeal_categories;
  v_base text;
  v_n integer := 1;
begin
  perform pg_advisory_xact_lock(hashtext('appeal_categories'));
  if v_key is not null then
    select * into v_cur from public.appeal_categories c where c.key = v_key for update;
    if not found then raise exception '[NOT_FOUND] That category does not exist.'; end if;
    if public.academic__portal_ts(p->>'updatedAt') is distinct from v_cur.updated_at then
      raise exception '[VERSION_CONFLICT] Another administrator changed this category. Open it again.';
    end if;
    v_audience := v_cur.audience;
  end if;
  if v_audience not in ('student', 'teacher') then raise exception '[VALIDATION] Choose who uses this category.'; end if;
  if length(v_label) < 3 or length(v_label) > 80 then raise exception '[VALIDATION] Write a name of 3 to 80 characters.'; end if;
  if length(v_hint) > 200 then raise exception '[VALIDATION] Keep the explanation under 200 characters.'; end if;
  if v_audience = 'teacher' or v_key = 'teacher-related' then v_route := 'admin'; end if;   -- never to the teacher it may be about
  if v_route not in ('teacher', 'admin') then raise exception '[VALIDATION] Choose who handles it first.'; end if;
  if coalesce(p->>'teacherDays', '') !~ '^[0-9]{1,2}$' or coalesce(p->>'adminDays', '') !~ '^[0-9]{1,2}$' or coalesce(p->>'sort', '') !~ '^[0-9]{1,4}$'
     or (p->>'teacherDays')::integer not between 1 and 60 or (p->>'adminDays')::integer not between 1 and 60 then
    raise exception '[VALIDATION] Use 1 to 60 days, and a position from 0 to 9999.';
  end if;
  if exists (select 1 from public.appeal_categories c where c.audience = v_audience and lower(c.label) = lower(v_label) and c.key is distinct from v_key) then
    raise exception '[VALIDATION] Another category already has this name.';
  end if;
  if v_key is not null and not v_active and not exists (select 1 from public.appeal_categories c where c.audience = v_audience and c.active and c.key <> v_key) then
    raise exception '[VALIDATION] At least one category must stay on.';
  end if;

  if v_key is null then
    v_base := left(v_audience || '-' || coalesce(nullif(btrim(regexp_replace(lower(v_label), '[^a-z0-9]+', '-', 'g'), '-'), ''), 'category'), 34);
    v_key := v_base;
    while exists (select 1 from public.appeal_categories c where c.key = v_key) loop
      v_n := v_n + 1;
      v_key := v_base || '-' || v_n;
    end loop;
    insert into public.appeal_categories(key, audience, label, hint, active, sort, route, teacher_days, admin_days, updated_at)
    values (v_key, v_audience, v_label, v_hint, v_active, (p->>'sort')::integer, v_route, (p->>'teacherDays')::integer, (p->>'adminDays')::integer, clock_timestamp());
    perform public.admin__log(v_me, 'appeal.category-add', v_label);
  else
    update public.appeal_categories set label = v_label, hint = v_hint, active = v_active, sort = (p->>'sort')::integer, route = v_route,
           teacher_days = (p->>'teacherDays')::integer, admin_days = (p->>'adminDays')::integer, updated_at = clock_timestamp()
     where key = v_key;
    perform public.admin__log(v_me, 'appeal.category-edit', case when v_cur.label <> v_label then v_cur.label || ' → ' else '' end || v_label
      || case when v_cur.active and not v_active then ' · turned off' when v_active and not v_cur.active then ' · turned on' else '' end);
  end if;
  return public.admin_appeal_categories();
end;
$$;

-- ---------------------------------------------------------------------
-- E. The bell
-- ---------------------------------------------------------------------
create or replace function public.admin_list_notices()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
begin
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'priority', n.priority, 'title', n.title, 'body', n.body, 'at', n.created_at,
                 'read', r.notification_id is not null, 'appealRef', a.reference) order by n.created_at desc)
               from (select * from public.admin_notifications x where x.for_admin is null or x.for_admin = v_me order by x.created_at desc limit 50) n
               left join public.admin_notification_reads r on r.notification_id = n.id and r.admin_email = v_me
               left join public.appeals a on a.id = n.appeal_id), '[]'::jsonb),
    'unread', (select count(*) from public.admin_notifications n
                where (n.for_admin is null or n.for_admin = v_me)
                  and not exists (select 1 from public.admin_notification_reads r where r.notification_id = n.id and r.admin_email = v_me)),
    'overdue', (select count(*) from public.appeals a where public.appeal__overdue(a)));
end;
$$;

-- p_ids: an array of ids, or null for all.
create or replace function public.admin_mark_notices_read(p_ids jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_n integer;
begin
  if p_ids is not null and (jsonb_typeof(p_ids) <> 'array' or jsonb_array_length(p_ids) > 200) then
    raise exception '[VALIDATION] Choose up to 200 notifications.';
  end if;
  insert into public.admin_notification_reads(notification_id, admin_email)
  select n.id, v_me from public.admin_notifications n
   where (n.for_admin is null or n.for_admin = v_me)
     and (p_ids is null or n.id in (select public.academic__portal_uuid(k.value) from jsonb_array_elements_text(p_ids) as k(value)))
  on conflict do nothing;
  get diagnostics v_n = row_count;
  return jsonb_build_object('updated', v_n);
end;
$$;

-- A page opened before this update would decide on the old table.
create or replace function public.admin_review_teacher_appeal(p_reference text, p_status text, p_response text, p_updated_at timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.admin__me();
  raise exception '[PAGE_UPDATED] Teacher appeals moved to Appeal Management. Reload this page.';
end;
$$;

-- ---------------------------------------------------------------------
-- Rate limit (per account; list reads are never counted) and grants
-- ---------------------------------------------------------------------
insert into app_private.api_rate_rules(rule, path_like, user_max, anon_max, window_seconds) values
  ('appeal-management', '/rpc/admin_%appeal%', 300, 5, 600)
on conflict (rule) do update
  set path_like = excluded.path_like, user_max = excluded.user_max, anon_max = excluded.anon_max, window_seconds = excluded.window_seconds;

revoke all on function public.appeal__notify_admin(uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function public.appeal__on_change() from public, anon, authenticated;
revoke all on function public.appeal__on_message() from public, anon, authenticated;
revoke all on function public.appeal__folder_uploadable(text) from public, anon, authenticated;
revoke all on function public.appeal__admin_once(text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.appeal__admin_once_save(text, text, text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.appeal__admin_claim(uuid, text) from public, anon, authenticated;
revoke all on function public.appeal__needs_action(public.appeals) from public, anon, authenticated;
revoke all on function public.appeal__overdue(public.appeals) from public, anon, authenticated;
revoke all on function public.appeal__helper_teachers(uuid) from public, anon, authenticated;
revoke all on function public.appeal__investigation_json(public.appeal_investigations) from public, anon, authenticated;
revoke all on function public.appeal__admin_json(uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.admin_list_appeals(jsonb) from public, anon, authenticated;
revoke all on function public.admin_appeal_filters() from public, anon, authenticated;
revoke all on function public.admin_open_appeal(text) from public, anon, authenticated;
revoke all on function public.admin_appeal_records(text) from public, anon, authenticated;
revoke all on function public.admin_respond_appeal(jsonb) from public, anon, authenticated;
revoke all on function public.admin_investigate_appeal(jsonb) from public, anon, authenticated;
revoke all on function public.admin_assign_appeal(jsonb) from public, anon, authenticated;
revoke all on function public.admin_attach_appeal_file(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.admin_appeal_categories() from public, anon, authenticated;
revoke all on function public.admin_save_appeal_category(jsonb) from public, anon, authenticated;
revoke all on function public.admin_list_notices() from public, anon, authenticated;
revoke all on function public.admin_mark_notices_read(jsonb) from public, anon, authenticated;
revoke all on function public.admin_review_teacher_appeal(text, text, text, timestamptz) from public, anon, authenticated;

-- Storage RLS runs this one as the signed-in user; it only answers yes or no.
grant execute on function public.appeal__folder_uploadable(text) to authenticated;

grant execute on function public.admin_list_appeals(jsonb) to authenticated, service_role;
grant execute on function public.admin_appeal_filters() to authenticated, service_role;
grant execute on function public.admin_open_appeal(text) to authenticated, service_role;
grant execute on function public.admin_appeal_records(text) to authenticated, service_role;
grant execute on function public.admin_respond_appeal(jsonb) to authenticated, service_role;
grant execute on function public.admin_investigate_appeal(jsonb) to authenticated, service_role;
grant execute on function public.admin_assign_appeal(jsonb) to authenticated, service_role;
grant execute on function public.admin_attach_appeal_file(uuid, uuid, text, text) to authenticated, service_role;
grant execute on function public.admin_appeal_categories() to authenticated, service_role;
grant execute on function public.admin_save_appeal_category(jsonb) to authenticated, service_role;
grant execute on function public.admin_list_notices() to authenticated, service_role;
grant execute on function public.admin_mark_notices_read(jsonb) to authenticated, service_role;
grant execute on function public.admin_review_teacher_appeal(text, text, text, timestamptz) to authenticated, service_role;
