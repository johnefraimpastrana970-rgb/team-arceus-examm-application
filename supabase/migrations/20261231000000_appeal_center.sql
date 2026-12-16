-- Appeal & Resolution Center, Phase 1: core tables and the Student Portal.
-- Plan: docs/appeals/implementation-plan.md
--
-- * Students submit individual, group and section appeals, follow them, reply,
--   attach evidence, and ask for a closed appeal to be reopened.
-- * RLS is on for every table and nothing is granted to the browser. The
--   functions below resolve the caller from the session first.
-- * A teacher-related concern, and any appeal without a verified class, goes
--   to the Super Admin: no teacher is assigned or notified.
-- * Messages, status history, assignments and attachments are append-only.
-- * Evidence lives in the PRIVATE bucket `appeal-files` at
--   <appeal-id>/<random-uuid>.<ext>.
-- * Additive: new tables and functions, one nullable column on
--   academic_teacher_notifications, two rate-limit rules. The live teacher
--   appeals (academic_teacher_appeals) are not touched.
--
-- DO NOT PUSH ALONE: until the Teacher and Super Admin phases are applied too,
-- nobody could open the appeals students submit.

do $$
begin
  if to_regclass('public.academic_enrollments') is null
     or to_regclass('public.academic_teacher_notifications') is null
     or to_regclass('app_private.api_rate_rules') is null
     or to_regprocedure('public.academic__student_id()') is null
     or to_regprocedure('public.academic__portal_uuid(text)') is null
     or to_regprocedure('public.academic_exam__idempotency_get(text,text,text,text,jsonb)') is null
     or to_regprocedure('public.admin__log(text,text,text,text)') is null then
    raise exception 'Apply the earlier migrations (through 20261229) first. Nothing was changed.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
create table if not exists public.appeal_categories (
  key text primary key check (key ~ '^[a-z][a-z0-9-]{1,39}$'),
  audience text not null check (audience in ('student', 'teacher')),
  label text not null check (length(btrim(label)) between 1 and 80),
  hint text not null default '' check (length(hint) <= 200),
  active boolean not null default true,
  sort integer not null default 100,
  route text not null default 'teacher' check (route in ('teacher', 'admin')),
  teacher_days integer not null default 3 check (teacher_days between 1 and 60),
  admin_days integer not null default 5 check (admin_days between 1 and 60),
  updated_at timestamptz not null default now()
);

insert into public.appeal_categories(key, audience, label, hint, sort, route) values
  ('examination',     'student', 'Examination problem',             'Could not open, finish or submit an examination.', 10, 'teacher'),
  ('quiz',            'student', 'Quiz problem',                    'Could not open, finish or submit a quiz.', 20, 'teacher'),
  ('incorrect-grade', 'student', 'Incorrect grade or score',        'A released score looks wrong.', 30, 'teacher'),
  ('missing-grade',   'student', 'Missing or unreturned grade',     'A result has not been returned.', 40, 'teacher'),
  ('class-access',    'student', 'Class access problem',            'Cannot join or open a class.', 50, 'teacher'),
  ('account',         'student', 'Student account problem',         'Name, program, e-mail or other account details.', 60, 'admin'),
  ('enrollment',      'student', 'Enrollment or section problem',   'Wrong section, subject or term.', 70, 'teacher'),
  ('technical',       'student', 'Technical issue',                 'An error, or a page that does not work.', 80, 'teacher'),
  ('teacher-related', 'student', 'Teacher-related concern',         'Goes directly to the Super Admin. Your teacher is not notified and cannot see it.', 90, 'admin'),
  ('academic',        'student', 'Academic concern',                'Lessons, coverage, schedules or requirements.', 100, 'teacher'),
  ('other',           'student', 'Other concern',                   'Anything not listed above.', 110, 'teacher')
on conflict (key) do nothing;

create table if not exists public.appeal_counters (
  prefix text not null check (prefix in ('STU', 'GRP', 'TCH')),
  year integer not null check (year between 2020 and 9999),
  last_number integer not null default 0 check (last_number >= 0),
  primary key (prefix, year)
);

create table if not exists public.appeals (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique check (reference ~ '^(STU|GRP|TCH)-APL-[0-9]{4}-[0-9]{6,}$'),
  legacy_reference text unique,
  kind text not null check (kind in ('individual', 'group', 'section', 'teacher')),
  category text not null references public.appeal_categories(key) on update cascade on delete restrict,
  student_id text references public.student_masterlist(student_id) on update cascade on delete restrict,   -- submitter / representative
  teacher_id text references public.teacher_masterlist(employee_id) on update cascade on delete restrict,  -- submitter of a teacher appeal
  assigned_teacher_id text references public.teacher_masterlist(employee_id) on update cascade on delete restrict,
  assigned_admin text,
  class_id uuid references public.academic_classes(id) on update cascade on delete restrict,
  exam_id uuid references public.academic_exams(id) on update cascade on delete restrict,
  -- Snapshot at submission, so reports do not change when records are edited.
  program text not null default '',
  year_level smallint,
  section text not null default '',
  subject_code text not null default '',
  subject_name text not null default '',
  academic_year text not null default '',
  semester text not null default '',
  unverified_class_text text check (unverified_class_text is null or length(unverified_class_text) <= 160),
  summary text check (summary is null or length(summary) between 5 and 120),        -- shown to classmates
  description text not null check (length(btrim(description)) between 20 and 4000),
  incident_date date not null,
  contact_method text not null default 'portal' check (contact_method in ('portal', 'email', 'in-person')),
  requested_action text check (requested_action is null or length(requested_action) <= 1000),
  status text not null default 'submitted' check (status in ('submitted', 'under-teacher-review', 'awaiting-student',
    'escalated', 'under-investigation', 'awaiting-teacher', 'awaiting-admin', 'approved', 'rejected', 'resolved', 'reopened')),
  needs_admin boolean not null default false,
  reopen_requested_at timestamptz,
  due_at timestamptz,
  resolved_at timestamptz,
  version integer not null default 1 check (version > 0),
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((kind = 'teacher' and teacher_id is not null and student_id is null)
      or (kind <> 'teacher' and student_id is not null and teacher_id is null)),
  check (kind not in ('group', 'section') or (class_id is not null and summary is not null))
);
create index if not exists appeals_student_idx on public.appeals(student_id, updated_at desc);
create index if not exists appeals_teacher_idx on public.appeals(teacher_id, updated_at desc) where teacher_id is not null;
create index if not exists appeals_assigned_teacher_idx on public.appeals(assigned_teacher_id, status, updated_at desc) where assigned_teacher_id is not null;
create index if not exists appeals_queue_idx on public.appeals(status, due_at);
create index if not exists appeals_related_idx on public.appeals(category, class_id, submitted_at desc);
create index if not exists appeals_class_idx on public.appeals(class_id, kind);
create index if not exists appeals_exam_idx on public.appeals(exam_id) where exam_id is not null;

create table if not exists public.appeal_participants (
  appeal_id uuid not null references public.appeals(id) on delete restrict,
  student_id text not null references public.student_masterlist(student_id) on update cascade on delete restrict,
  state text not null default 'invited' check (state in ('invited', 'confirmed', 'declined')),
  is_representative boolean not null default false,
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  primary key (appeal_id, student_id)
);
create index if not exists appeal_participants_student_idx on public.appeal_participants(student_id, state);

create table if not exists public.appeal_messages (
  id uuid primary key default gen_random_uuid(),
  appeal_id uuid not null references public.appeals(id) on delete restrict,
  channel text not null check (channel in ('shared', 'student_admin', 'teacher_admin', 'teacher_note', 'admin_note')),
  author_role text not null check (author_role in ('student', 'teacher', 'admin', 'system')),
  author_id text not null,
  response_type text not null default 'message' check (response_type in ('message', 'acknowledgment', 'info-request',
    'under-investigation', 'decision', 'approved', 'rejected', 'resolved', 'reopened', 'reopen-request', 'escalation')),
  body text not null check (length(btrim(body)) between 1 and 4000),
  at timestamptz not null default clock_timestamp()
);
create index if not exists appeal_messages_appeal_idx on public.appeal_messages(appeal_id, at);

create table if not exists public.appeal_attachments (
  id uuid primary key default gen_random_uuid(),
  appeal_id uuid not null references public.appeals(id) on delete restrict,
  message_id uuid references public.appeal_messages(id) on delete restrict,    -- null: sent with the appeal itself
  channel text not null default 'shared' check (channel in ('shared', 'student_admin', 'teacher_admin', 'teacher_note', 'admin_note')),
  object_path text not null unique,
  file_name text not null check (length(file_name) between 1 and 200),
  mime_type text not null,
  size_bytes bigint not null check (size_bytes between 1 and 10485760),
  uploaded_role text not null check (uploaded_role in ('student', 'teacher', 'admin')),
  uploaded_by text not null,
  created_at timestamptz not null default now()
);
create index if not exists appeal_attachments_appeal_idx on public.appeal_attachments(appeal_id, created_at);
create index if not exists appeal_attachments_message_idx on public.appeal_attachments(message_id) where message_id is not null;

create table if not exists public.appeal_status_history (
  id bigint generated always as identity primary key,
  appeal_id uuid not null references public.appeals(id) on delete restrict,
  from_status text,
  to_status text not null,
  actor_role text not null check (actor_role in ('student', 'teacher', 'admin', 'system')),
  actor_id text not null,
  public_note text not null default '' check (length(public_note) <= 500),   -- the student may read this
  reason text check (reason is null or length(reason) <= 2000),              -- staff only
  at timestamptz not null default clock_timestamp()
);
create index if not exists appeal_status_history_appeal_idx on public.appeal_status_history(appeal_id, id);

create table if not exists public.appeal_assignments (
  id bigint generated always as identity primary key,
  appeal_id uuid not null references public.appeals(id) on delete restrict,
  role text not null check (role in ('teacher', 'admin')),
  assignee_id text,
  assigned_by text not null,
  reason text not null default '' check (length(reason) <= 500),
  at timestamptz not null default clock_timestamp()
);
create index if not exists appeal_assignments_appeal_idx on public.appeal_assignments(appeal_id, id);

create table if not exists public.student_notifications (
  id uuid primary key default gen_random_uuid(),
  student_id text not null references public.student_masterlist(student_id) on update cascade on delete cascade,
  type text not null check (type in ('appeal', 'exam', 'result', 'announcement', 'admin')),
  priority text not null default 'normal' check (priority in ('normal', 'high')),
  title text not null check (length(title) <= 200),
  body text not null default '' check (length(body) <= 1000),
  appeal_id uuid references public.appeals(id) on delete cascade,
  class_id uuid references public.academic_classes(id) on update cascade on delete cascade,
  read_at timestamptz,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists student_notifications_student_idx on public.student_notifications(student_id, created_at desc);
create index if not exists student_notifications_unread_idx on public.student_notifications(student_id) where read_at is null;
create index if not exists student_notifications_appeal_idx on public.student_notifications(appeal_id) where appeal_id is not null;

alter table public.academic_teacher_notifications
  add column if not exists appeal_id uuid references public.appeals(id) on delete cascade;
create index if not exists academic_teacher_notifications_appeal_idx
  on public.academic_teacher_notifications(appeal_id) where appeal_id is not null;

alter table public.appeal_categories enable row level security;
alter table public.appeal_counters enable row level security;
alter table public.appeals enable row level security;
alter table public.appeal_participants enable row level security;
alter table public.appeal_messages enable row level security;
alter table public.appeal_attachments enable row level security;
alter table public.appeal_status_history enable row level security;
alter table public.appeal_assignments enable row level security;
alter table public.student_notifications enable row level security;
revoke all on public.appeal_categories, public.appeal_counters, public.appeals, public.appeal_participants,
  public.appeal_messages, public.appeal_attachments, public.appeal_status_history, public.appeal_assignments,
  public.student_notifications
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- Records that can never be rewritten or removed
-- ---------------------------------------------------------------------
create or replace function public.appeal__append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '[IMMUTABLE] Appeal records are kept permanently and cannot be changed or removed (%).', lower(tg_op);
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array['appeal_messages', 'appeal_attachments', 'appeal_status_history', 'appeal_assignments'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_append_only', t);
    execute format('create trigger %I before update or delete on public.%I for each row execute function public.appeal__append_only()', t || '_append_only', t);
    execute format('drop trigger if exists %I on public.%I', t || '_no_truncate', t);
    execute format('create trigger %I before truncate on public.%I for each statement execute function public.appeal__append_only()', t || '_no_truncate', t);
  end loop;
end;
$$;
drop trigger if exists appeals_no_delete on public.appeals;
create trigger appeals_no_delete before delete on public.appeals
  for each row execute function public.appeal__append_only();

-- ---------------------------------------------------------------------
-- Helpers (not callable from the browser)
-- ---------------------------------------------------------------------
-- The counter row stays locked until the transaction ends, so two
-- submissions at the same moment can never get the same number.
create or replace function public.appeal__next_reference(p_prefix text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_year integer := extract(year from (clock_timestamp() at time zone 'Asia/Manila'))::integer;
  v_n integer;
begin
  insert into public.appeal_counters as c (prefix, year, last_number) values (p_prefix, v_year, 1)
  on conflict (prefix, year) do update set last_number = c.last_number + 1
  returning c.last_number into v_n;
  return p_prefix || '-APL-' || v_year || '-' || case when v_n > 999999 then v_n::text else lpad(v_n::text, 6, '0') end;
end;
$$;

create or replace function public.appeal__is_closed(p_status text)
returns boolean
language sql
immutable
set search_path = ''
as $$ select p_status in ('resolved', 'rejected'); $$;

create or replace function public.appeal__notify_student(p_student text, p_appeal uuid, p_priority text, p_title text, p_body text, p_read boolean)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.student_notifications(student_id, type, priority, title, body, appeal_id, read_at)
  values (p_student, 'appeal', coalesce(p_priority, 'normal'), left(p_title, 200), left(coalesce(p_body, ''), 1000), p_appeal,
          case when p_read then clock_timestamp() end);
$$;

create or replace function public.appeal__notify_teacher(p_teacher text, p_appeal uuid, p_priority text, p_title text, p_body text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.academic_teacher_notifications(teacher_id, type, priority, title, body, class_id, appeal_id)
  select p_teacher, 'appeal', coalesce(p_priority, 'normal'), left(p_title, 200), left(coalesce(p_body, ''), 1000), a.class_id, a.id
    from public.appeals a where a.id = p_appeal and p_teacher is not null;
$$;

-- The one way a status changes: locks nothing itself (the caller holds the
-- row lock), writes the history and moves the version.
create or replace function public.appeal__set_status(p_appeal uuid, p_to text, p_role text, p_actor text, p_note text, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from text;
begin
  select a.status into v_from from public.appeals a where a.id = p_appeal;
  if v_from = p_to then return; end if;
  update public.appeals
     set status = p_to, version = version + 1, updated_at = clock_timestamp(),
         resolved_at = case when p_to = 'resolved' then clock_timestamp() when p_to = 'reopened' then null else resolved_at end
   where id = p_appeal;
  insert into public.appeal_status_history(appeal_id, from_status, to_status, actor_role, actor_id, public_note, reason)
  values (p_appeal, v_from, p_to, p_role, p_actor, coalesce(p_note, ''), p_reason);
end;
$$;

-- May the signed-in user read this channel of this appeal? Never raises.
-- Used by Storage RLS for every portal.
create or replace function public.appeal__can_read(p_appeal uuid, p_channel text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.appeals a
     where a.id = p_appeal
       and (
         exists (select 1 from public.portal_identities i
                   join public.student_masterlist s on s.student_id = i.external_id and s.status = 'enrolled'
                  where i.portal = 'student' and i.active and i.auth_user_id = auth.uid()
                    and ((a.student_id = i.external_id and p_channel in ('shared', 'student_admin'))
                      or (p_channel = 'shared' and exists (
                            select 1 from public.appeal_participants p
                             where p.appeal_id = a.id and p.student_id = i.external_id and p.state = 'confirmed'))))
         or exists (select 1 from public.portal_identities i
                      join public.teacher_masterlist t on t.employee_id = i.external_id and t.status = 'active'
                     where i.portal = 'teacher' and i.active and i.auth_user_id = auth.uid()
                       and ((a.assigned_teacher_id = i.external_id and p_channel in ('shared', 'teacher_admin', 'teacher_note'))
                         or (a.teacher_id = i.external_id and p_channel = 'shared')))
         or exists (select 1 from public.super_admins d
                      join auth.users u on lower(u.email) = d.email and u.email_confirmed_at is not null
                     where d.active and u.id = auth.uid())));
$$;

create or replace function public.appeal__object_readable(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.appeal_attachments f
                  where f.object_path = p_name and public.appeal__can_read(f.appeal_id, f.channel));
$$;

-- Uploads: the student who submitted it, while it is open.
create or replace function public.appeal__folder_uploadable(p_folder text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.appeals a
      join public.portal_identities i on i.portal = 'student' and i.active and i.auth_user_id = auth.uid() and i.external_id = a.student_id
      join public.student_masterlist s on s.student_id = i.external_id and s.status = 'enrolled'
     where a.id = public.academic__portal_uuid(p_folder) and not public.appeal__is_closed(a.status));
$$;

create or replace function public.appeal__object_registered(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select exists (select 1 from public.appeal_attachments f where f.object_path = p_name); $$;

-- ---------------------------------------------------------------------
-- Storage: private bucket for evidence (10 MB each)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('appeal-files', 'appeal-files', false, 10485760, array[
  'application/pdf', 'image/png', 'image/jpeg',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do update
set public = false, file_size_limit = 10485760, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Appeal files readable by the parties" on storage.objects;
create policy "Appeal files readable by the parties"
on storage.objects for select to authenticated
using (bucket_id = 'appeal-files'
       and (public.appeal__object_readable(name) or owner_id = (select auth.uid())::text));

drop policy if exists "Appeal files uploaded by the submitter" on storage.objects;
create policy "Appeal files uploaded by the submitter"
on storage.objects for insert to authenticated
with check (bucket_id = 'appeal-files' and public.appeal__folder_uploadable((storage.foldername(name))[1]));

-- Only a failed upload can be removed. Registered evidence stays.
drop policy if exists "Appeal files not yet registered can be removed" on storage.objects;
create policy "Appeal files not yet registered can be removed"
on storage.objects for delete to authenticated
using (bucket_id = 'appeal-files' and owner_id = (select auth.uid())::text and not public.appeal__object_registered(name));

create or replace function public.appeal__file_check(p_appeal uuid, p_path text, p_name text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_ext text;
  v_type text;
  v_meta jsonb;
  v_size bigint;
begin
  if v_name = '' or length(v_name) > 200 or v_name ~ '[/\\[:cntrl:]]' then
    raise exception '[VALIDATION] The file name must be 1 to 200 characters, without slashes.';
  end if;
  v_ext := lower(substring(v_name from '\.([A-Za-z0-9]+)$'));
  if v_ext = 'jpeg' then v_ext := 'jpg'; end if;
  v_type := case v_ext
    when 'pdf' then 'application/pdf' when 'png' then 'image/png' when 'jpg' then 'image/jpeg'
    when 'docx' then 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' end;
  if v_type is null then raise exception '[FILE_TYPE] This file type is not allowed. Allowed: PDF, PNG, JPEG, Word.'; end if;
  if p_path is null or p_path !~ ('^' || p_appeal::text
       || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.' || v_ext || '$') then
    raise exception '[VALIDATION] The storage path does not belong to this appeal.';
  end if;
  select o.metadata into v_meta from storage.objects o
   where o.bucket_id = 'appeal-files' and o.name = p_path and o.owner_id = auth.uid()::text;
  if not found then raise exception '[UPLOAD_FAILED] The file did not reach storage. Nothing was saved.'; end if;
  if coalesce(v_meta->>'mimetype', '') <> v_type then raise exception '[FILE_TYPE] The stored file type does not match its name.'; end if;
  v_size := nullif(v_meta->>'size', '')::bigint;
  if v_size is null or v_size < 1 or v_size > 10485760 then raise exception '[FILE_TOO_LARGE] Files must be between 1 byte and 10 MB.'; end if;
  if public.appeal__object_registered(p_path) then raise exception '[VALIDATION] This stored file is already registered.'; end if;
  return jsonb_build_object('name', v_name, 'type', v_type, 'size', v_size);
end;
$$;

create or replace function public.appeal__teacher_name(p_teacher text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select concat_ws(' ', nullif(t.honorific, ''), t.first_name, t.last_name) from public.teacher_masterlist t where t.employee_id = p_teacher;
$$;

-- One appeal as a student may see it. Returns null unless the student
-- submitted it or confirmed taking part. Staff reasons, internal notes and
-- other students' private messages are never included.
create or replace function public.appeal__student_json(p_appeal uuid, p_student text, p_full boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
      'id', a.id, 'reference', a.reference, 'kind', a.kind,
      'category', a.category, 'categoryLabel', c.label,
      'isSubmitter', a.student_id = p_student,
      'subjectCode', a.subject_code, 'subjectName', a.subject_name, 'section', a.section,
      'unverifiedClass', a.unverified_class_text,
      'academicYear', a.academic_year, 'semester', a.semester,
      'summary', a.summary, 'status', a.status,
      'handledBy', case when a.needs_admin then 'admin' else 'teacher' end,
      'teacherName', public.appeal__teacher_name(a.assigned_teacher_id),
      'submittedAt', a.submitted_at, 'updatedAt', a.updated_at, 'resolvedAt', a.resolved_at,
      'confirmedCount', case when a.kind in ('group', 'section') then
          (select count(*) from public.appeal_participants p where p.appeal_id = a.id and p.state = 'confirmed') end,
      'latestResponse', (select jsonb_build_object('role', m.author_role, 'at', m.at, 'body', left(m.body, 240))
          from public.appeal_messages m
         where m.appeal_id = a.id and m.author_role in ('teacher', 'admin')
           and (m.channel = 'shared' or (m.channel = 'student_admin' and a.student_id = p_student))
         order by m.at desc limit 1))
    || case when not p_full then '{}'::jsonb else jsonb_build_object(
      'description', a.description, 'incidentDate', a.incident_date, 'contactMethod', a.contact_method,
      'examTitle', (select x.document->>'title' from public.academic_exams x where x.id = a.exam_id),
      'canReply', a.student_id = p_student and not public.appeal__is_closed(a.status),
      'canReplyPrivately', a.student_id = p_student and not public.appeal__is_closed(a.status)
                           and a.needs_admin and (a.assigned_teacher_id is not null or a.kind in ('group', 'section')),
      'canRequestReopen', a.student_id = p_student and public.appeal__is_closed(a.status) and a.reopen_requested_at is null,
      'reopenRequestedAt', a.reopen_requested_at,
      'participants', case when a.kind in ('group', 'section') and a.student_id = p_student then coalesce((
          select jsonb_agg(jsonb_build_object('name', s.last_name || ', ' || s.first_name, 'state', p.state, 'isYou', p.is_representative)
                           order by p.is_representative desc, lower(s.last_name), lower(s.first_name))
            from public.appeal_participants p join public.student_masterlist s on s.student_id = p.student_id
           where p.appeal_id = a.id), '[]'::jsonb) end,
      'files', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'messageId', f.message_id, 'name', f.file_name, 'type', f.mime_type,
                                  'size', f.size_bytes, 'path', f.object_path) order by f.created_at, f.id)
                           from public.appeal_attachments f
                          where f.appeal_id = a.id
                            and (f.channel = 'shared' or (f.channel = 'student_admin' and a.student_id = p_student))), '[]'::jsonb),
      'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'role', m.author_role,
                                  'mine', m.author_role = 'student' and m.author_id = p_student,
                                  'type', m.response_type, 'private', m.channel = 'student_admin', 'body', m.body, 'at', m.at) order by m.at, m.id)
                              from public.appeal_messages m
                             where m.appeal_id = a.id
                               and (m.channel = 'shared' or (m.channel = 'student_admin' and a.student_id = p_student))), '[]'::jsonb),
      'history', coalesce((select jsonb_agg(jsonb_build_object('status', h.to_status, 'role', h.actor_role, 'note', h.public_note, 'at', h.at) order by h.id)
                             from public.appeal_status_history h where h.appeal_id = a.id), '[]'::jsonb)) end
    from public.appeals a
    join public.appeal_categories c on c.key = a.category
   where a.id = p_appeal and a.kind <> 'teacher'
     and (a.student_id = p_student
          or exists (select 1 from public.appeal_participants p
                      where p.appeal_id = a.id and p.student_id = p_student and p.state = 'confirmed'));
$$;

-- ---------------------------------------------------------------------
-- Student Portal
-- ---------------------------------------------------------------------
-- Everything the form needs, so students do not retype their records.
create or replace function public.student_appeal_options()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
begin
  return jsonb_build_object(
    'student', (select jsonb_build_object('studentId', s.student_id,
                    'fullName', concat_ws(' ', s.first_name, nullif(s.middle_name, ''), s.last_name),
                    'program', s.program, 'yearLevel', s.year_level, 'section', s.section)
                  from public.student_masterlist s where s.student_id = v_student),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('key', c.key, 'label', c.label, 'hint', c.hint, 'route', c.route) order by c.sort, c.label)
                              from public.appeal_categories c where c.audience = 'student' and c.active), '[]'::jsonb),
    'classes', coalesce((select jsonb_agg(jsonb_build_object('classId', c.id, 'subjectCode', a.subject_code, 'subjectName', a.subject_name,
                             'section', a.section, 'academicYear', a.academic_year, 'semester', a.semester,
                             'closed', c.status <> 'active' or a.status <> 'active',
                             'teacherName', public.appeal__teacher_name(a.teacher_id),
                             'exams', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'title', coalesce(nullif(x.document->>'title', ''), 'Examination')) order by x.updated_at desc)
                                                  from public.academic_exams x
                                                 where x.class_id = c.id and public.academic__portal_was_published(x.id, x.status)), '[]'::jsonb))
                             order by a.academic_year desc, a.subject_code)
                           from public.academic_enrollments e
                           join public.academic_classes c on c.id = e.class_id
                           join public.academic_assignments a on a.id = c.assignment_id
                          where e.student_id = v_student and e.status = 'active'), '[]'::jsonb));
end;
$$;

-- Classmates for a group appeal: names and an opaque key, never Student IDs.
create or replace function public.student_appeal_classmates(p_class_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
begin
  if not exists (select 1 from public.academic_enrollments e where e.class_id = p_class_id and e.student_id = v_student and e.status = 'active') then
    raise exception '[NOT_ENROLLED] You are not enrolled in that class.';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('key', e.id, 'name', s.last_name || ', ' || s.first_name)
                                    order by lower(s.last_name), lower(s.first_name))
                     from public.academic_enrollments e
                     join public.student_masterlist s on s.student_id = e.student_id
                    where e.class_id = p_class_id and e.status = 'active' and e.student_id <> v_student), '[]'::jsonb);
end;
$$;

-- p: { kind, category, classId?, examId?, unverifiedClass?, summary?, description,
--      incidentDate, contactMethod, classmates?: [key], separate?: bool, idempotencyKey }
create or replace function public.student_submit_appeal(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
  v_kind text := coalesce(p->>'kind', '');
  v_desc text := btrim(coalesce(p->>'description', ''));
  v_summary text := nullif(btrim(coalesce(p->>'summary', '')), '');
  v_typed text := nullif(btrim(coalesce(p->>'unverifiedClass', '')), '');
  v_contact text := coalesce(nullif(p->>'contactMethod', ''), 'portal');
  v_separate boolean := coalesce(p->>'separate', '') = 'true';
  v_request jsonb := p - 'idempotencyKey';
  v_today date := (clock_timestamp() at time zone 'Asia/Manila')::date;
  v_cat public.appeal_categories;
  v_me public.student_masterlist;
  v_class_id uuid;
  v_exam uuid;
  v_cls record;
  v_date date;
  v_teacher text;
  v_keys uuid[] := '{}';
  v_found integer;
  v_prior jsonb;
  v_same text;
  v_id uuid;
  v_ref text;
  v_about text;
  v_admin boolean;
begin
  if v_kind not in ('individual', 'group', 'section') then raise exception '[VALIDATION] Choose who is affected.'; end if;
  v_prior := public.academic_exam__idempotency_get('student', v_student, p->>'idempotencyKey', 'submitAppeal', v_request);
  if v_prior is not null then return public.appeal__student_json((v_prior->>'id')::uuid, v_student, true); end if;

  select * into v_cat from public.appeal_categories c where c.key = p->>'category' and c.audience = 'student' and c.active;
  if not found then raise exception '[VALIDATION] Choose the kind of problem.'; end if;
  if length(v_desc) < 20 or length(v_desc) > 4000 then raise exception '[VALIDATION] Describe the problem in 20 to 4000 characters.'; end if;
  if v_contact not in ('portal', 'email', 'in-person') then raise exception '[VALIDATION] Choose how you want to be contacted.'; end if;
  begin
    v_date := (p->>'incidentDate')::date;
  exception when others then
    v_date := null;
  end;
  if v_date is null or v_date > v_today or v_date < v_today - 366 then
    raise exception '[VALIDATION] Enter the date it happened: within the last year, and not in the future.';
  end if;
  select * into v_me from public.student_masterlist s where s.student_id = v_student;

  if coalesce(p->>'classId', '') <> '' then
    v_class_id := public.academic__portal_uuid(p->>'classId');
    select c.id, c.status as class_status, a.status as assignment_status, a.teacher_id, a.subject_code, a.subject_name, a.program,
           a.year_level, a.section, a.academic_year, a.semester, t.status as teacher_status
      into v_cls
      from public.academic_enrollments e
      join public.academic_classes c on c.id = e.class_id
      join public.academic_assignments a on a.id = c.assignment_id
      join public.teacher_masterlist t on t.employee_id = a.teacher_id
     where e.class_id = v_class_id and e.student_id = v_student and e.status = 'active';
    if not found then raise exception '[NOT_ENROLLED] You can only choose a class you are enrolled in.'; end if;
    v_typed := null;
  elsif v_kind <> 'individual' then
    raise exception '[VALIDATION] Choose the class that is affected.';
  end if;
  if v_typed is not null and length(v_typed) > 160 then raise exception '[VALIDATION] Keep the subject and section under 160 characters.'; end if;
  if v_cat.key = 'class-access' and v_class_id is null and v_typed is null then
    raise exception '[VALIDATION] Type the subject and section of the class you cannot access.';
  end if;

  if coalesce(p->>'examId', '') <> '' then
    v_exam := public.academic__portal_uuid(p->>'examId');
    if v_class_id is null or not exists (select 1 from public.academic_exams x
         where x.id = v_exam and x.class_id = v_class_id and public.academic__portal_was_published(x.id, x.status)) then
      raise exception '[NOT_FOUND] That examination is not in this class.';
    end if;
  end if;

  if v_kind = 'individual' then
    v_summary := null;
  elsif v_summary is null or length(v_summary) < 5 or length(v_summary) > 120 then
    raise exception '[VALIDATION] Write a one-line summary of 5 to 120 characters. Your classmates will see it.';
  end if;

  if v_kind = 'group' then
    if jsonb_typeof(p->'classmates') is distinct from 'array' or jsonb_array_length(p->'classmates') = 0 then
      raise exception '[VALIDATION] Choose at least one other affected classmate.';
    end if;
    if jsonb_array_length(p->'classmates') > 100 then raise exception '[VALIDATION] Choose up to 100 classmates.'; end if;
    select coalesce(array_agg(distinct public.academic__portal_uuid(k.value)), '{}') into v_keys
      from jsonb_array_elements_text(p->'classmates') as k(value);
    select count(*) into v_found from public.academic_enrollments e
     where e.id = any(v_keys) and e.class_id = v_class_id and e.status = 'active' and e.student_id <> v_student;
    if v_found <> cardinality(v_keys) then raise exception '[NOT_ENROLLED] One of the chosen classmates is no longer in this class. Choose again.'; end if;
  end if;

  -- The same problem reported twice: point to the open appeal first.
  perform pg_advisory_xact_lock(hashtext('appeal:' || case when v_kind = 'section' then v_class_id::text else v_student end || ':' || v_cat.key));
  if not v_separate then
    select a.reference into v_same from public.appeals a
     where a.kind = v_kind and a.category = v_cat.key and not public.appeal__is_closed(a.status)
       and a.class_id is not distinct from v_class_id and a.exam_id is not distinct from v_exam
       and (a.student_id = v_student or v_kind = 'section')
     order by a.submitted_at desc limit 1;
    if v_same is not null then
      raise exception '[SIMILAR_OPEN] %', case when v_kind = 'section'
          then 'Your section already has an open appeal about this (' || v_same || ').'
          else 'You already have an open appeal about this (' || v_same || ').' end
        using detail = jsonb_build_object('reference', v_same)::text;
    end if;
  end if;

  -- Who handles it.
  if v_cat.route = 'teacher' and v_class_id is not null and v_cls.teacher_status = 'active' and v_cls.assignment_status = 'active' then
    v_teacher := v_cls.teacher_id;
  end if;
  v_admin := v_teacher is null;

  v_ref := public.appeal__next_reference(case when v_kind = 'individual' then 'STU' else 'GRP' end);
  insert into public.appeals(reference, kind, category, student_id, assigned_teacher_id, class_id, exam_id,
      program, year_level, section, subject_code, subject_name, academic_year, semester,
      unverified_class_text, summary, description, incident_date, contact_method, needs_admin, due_at)
  values (v_ref, v_kind, v_cat.key, v_student, v_teacher, v_class_id, v_exam,
      case when v_kind = 'individual' then v_me.program else v_cls.program end,
      case when v_kind = 'individual' then v_me.year_level else v_cls.year_level end,
      case when v_kind = 'individual' then v_me.section else v_cls.section end,
      '', '', v_me.academic_year, v_me.semester,
      v_typed, v_summary, v_desc, v_date, v_contact, v_admin,
      clock_timestamp() + make_interval(days => case when v_admin then v_cat.admin_days else v_cat.teacher_days end))
  returning id into v_id;
  if v_class_id is not null then
    update public.appeals set subject_code = v_cls.subject_code, subject_name = v_cls.subject_name,
           academic_year = v_cls.academic_year, semester = v_cls.semester
     where id = v_id;
  end if;

  insert into public.appeal_status_history(appeal_id, to_status, actor_role, actor_id, public_note)
  values (v_id, 'submitted', 'student', v_student,
          case when v_admin then 'Sent to the Super Admin.' else 'Sent to your teacher.' end);
  insert into public.appeal_assignments(appeal_id, role, assignee_id, assigned_by, reason)
  values (v_id, case when v_admin then 'admin' else 'teacher' end, v_teacher, 'system',
          case when not v_admin then 'Teacher of the selected class.'
               when v_cat.route = 'admin' then 'This category goes to the Super Admin.'
               else 'No active teacher could be verified from the selected class.' end);

  v_about := v_cat.label || coalesce(' · ' || nullif(case when v_class_id is null then v_typed else v_cls.subject_code || ' · ' || v_cls.section end, ''), '');
  if v_kind <> 'individual' then
    insert into public.appeal_participants(appeal_id, student_id, state, is_representative, responded_at)
    values (v_id, v_student, 'confirmed', true, clock_timestamp());
  end if;
  if v_kind = 'group' then
    insert into public.appeal_participants(appeal_id, student_id)
    select v_id, e.student_id from public.academic_enrollments e where e.id = any(v_keys);
    perform public.appeal__notify_student(q.student_id, v_id, 'high', 'Were you affected too?', 'A classmate listed you in a group appeal: ' || v_summary, false)
       from public.appeal_participants q where q.appeal_id = v_id and not q.is_representative;
  elsif v_kind = 'section' then
    perform public.appeal__notify_student(e.student_id, v_id, 'normal', 'Were you affected too?',
              'Someone in ' || v_cls.subject_code || ' · ' || v_cls.section || ' sent a section appeal: ' || v_summary, false)
       from public.academic_enrollments e where e.class_id = v_class_id and e.status = 'active' and e.student_id <> v_student;
  end if;

  perform public.appeal__notify_student(v_student, v_id, 'normal', 'Appeal ' || v_ref || ' submitted', v_about, true);
  if v_teacher is not null then
    perform public.appeal__notify_teacher(v_teacher, v_id, case when v_kind = 'individual' then 'normal' else 'high' end,
      case v_kind when 'individual' then 'New student appeal' when 'group' then 'New group appeal' else 'New section appeal' end || ' · ' || v_ref, v_about);
  end if;
  perform public.admin__log('student:' || v_student, 'appeal.submit', v_ref || ' · ' || v_cat.label);
  perform public.academic_exam__idempotency_save('student', v_student, p->>'idempotencyKey', 'submitAppeal', v_request, jsonb_build_object('id', v_id));
  return public.appeal__student_json(v_id, v_student, true);
end;
$$;

-- My appeals, plus group / section appeals waiting for this student's answer.
create or replace function public.student_list_appeals()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
begin
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(public.appeal__student_json(q.id, v_student, false) order by q.updated_at desc)
        from (select a.id, a.updated_at from public.appeals a
               where a.student_id = v_student
                  or a.id in (select p.appeal_id from public.appeal_participants p where p.student_id = v_student and p.state = 'confirmed')
               order by a.updated_at desc limit 200) q), '[]'::jsonb),
    'invitations', coalesce((select jsonb_agg(jsonb_build_object('reference', a.reference, 'kind', a.kind, 'categoryLabel', c.label,
            'subjectCode', a.subject_code, 'subjectName', a.subject_name, 'section', a.section, 'summary', a.summary, 'submittedAt', a.submitted_at,
            'representative', case when a.kind = 'group' then
                (select s.first_name || ' ' || s.last_name from public.student_masterlist s where s.student_id = a.student_id) end)
            order by a.submitted_at desc)
        from public.appeals a join public.appeal_categories c on c.key = a.category
       where a.kind in ('group', 'section') and not public.appeal__is_closed(a.status) and a.student_id <> v_student
         and (exists (select 1 from public.appeal_participants p where p.appeal_id = a.id and p.student_id = v_student and p.state = 'invited')
              or (a.kind = 'section'
                  and exists (select 1 from public.academic_enrollments e where e.class_id = a.class_id and e.student_id = v_student and e.status = 'active')
                  and not exists (select 1 from public.appeal_participants p where p.appeal_id = a.id and p.student_id = v_student)))), '[]'::jsonb));
end;
$$;

create or replace function public.student_get_appeal(p_reference text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
  v_out jsonb;
begin
  select public.appeal__student_json(a.id, v_student, true) into v_out
    from public.appeals a where a.reference = upper(btrim(coalesce(p_reference, '')));
  if v_out is null then raise exception '[NOT_FOUND] That appeal is not on your account.'; end if;
  return v_out;
end;
$$;

-- "Yes, this affected me" / "No". Can be changed while the appeal is open.
create or replace function public.student_respond_appeal_invitation(p_reference text, p_affected boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
  v_a public.appeals;
  v_state text;
  v_new text := case when p_affected then 'confirmed' else 'declined' end;
begin
  if p_affected is null then raise exception '[VALIDATION] Choose whether this affected you.'; end if;
  select * into v_a from public.appeals a
   where a.reference = upper(btrim(coalesce(p_reference, ''))) and a.kind in ('group', 'section') for update;
  if found then select q.state into v_state from public.appeal_participants q where q.appeal_id = v_a.id and q.student_id = v_student; end if;
  if v_a.id is null or not exists (select 1 from public.academic_enrollments e
        where e.class_id = v_a.class_id and e.student_id = v_student and e.status = 'active')
     or (v_a.kind = 'group' and v_state is null) then
    raise exception '[NOT_FOUND] That appeal is not waiting for your answer.';
  end if;
  if v_a.student_id = v_student then raise exception '[VALIDATION] You submitted this appeal, so you are already included.'; end if;
  if public.appeal__is_closed(v_a.status) then raise exception '[CLOSED] This appeal is already closed.'; end if;
  if v_state is distinct from v_new then
    insert into public.appeal_participants as q (appeal_id, student_id, state, responded_at)
    values (v_a.id, v_student, v_new, clock_timestamp())
    on conflict (appeal_id, student_id) do update set state = excluded.state, responded_at = excluded.responded_at;
    perform public.admin__log('student:' || v_student, 'appeal.participation', v_a.reference || ' · ' || v_new);
  end if;
  return jsonb_build_object('reference', v_a.reference, 'state', v_new);
end;
$$;

-- p_private: to the Super Admin only (the teacher and other students cannot see it).
create or replace function public.student_reply_appeal(p_reference text, p_message text, p_private boolean, p_idempotency_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
  v_ref text := upper(btrim(coalesce(p_reference, '')));
  v_body text := btrim(coalesce(p_message, ''));
  v_private boolean := coalesce(p_private, false);
  v_request jsonb := jsonb_build_object('reference', v_ref, 'message', v_body, 'private', v_private);
  v_prior jsonb;
  v_a public.appeals;
  v_msg uuid;
begin
  v_prior := public.academic_exam__idempotency_get('student', v_student, p_idempotency_key, 'replyAppeal', v_request);
  if v_prior is not null then return v_prior; end if;
  select * into v_a from public.appeals a where a.reference = v_ref and a.student_id = v_student for update;
  if not found then raise exception '[NOT_FOUND] That appeal is not on your account.'; end if;
  if public.appeal__is_closed(v_a.status) then raise exception '[CLOSED] This appeal is closed. You can ask for it to be reopened.'; end if;
  if length(v_body) < 1 or length(v_body) > 4000 then raise exception '[VALIDATION] Write a message of at most 4000 characters.'; end if;
  if v_private and not v_a.needs_admin then raise exception '[VALIDATION] A private message is possible once the Super Admin handles this appeal.'; end if;

  insert into public.appeal_messages(appeal_id, channel, author_role, author_id, body)
  values (v_a.id, case when v_private then 'student_admin' else 'shared' end, 'student', v_student, v_body) returning id into v_msg;
  if v_a.status = 'awaiting-student' then
    perform public.appeal__set_status(v_a.id, case when v_a.needs_admin then 'under-investigation' else 'under-teacher-review' end,
      'student', v_student, 'The requested information was sent.', null);
  elsif v_a.status = 'under-investigation' then
    perform public.appeal__set_status(v_a.id, 'awaiting-admin', 'student', v_student, 'A follow-up was sent.', null);
  else
    update public.appeals set updated_at = clock_timestamp(), version = version + 1 where id = v_a.id;
  end if;
  if not v_private then
    perform public.appeal__notify_teacher(v_a.assigned_teacher_id, v_a.id, 'normal', 'Student replied · ' || v_ref, left(v_body, 200));
  end if;
  perform public.admin__log('student:' || v_student, 'appeal.reply', v_ref);
  v_prior := jsonb_build_object('reference', v_ref, 'messageId', v_msg);
  perform public.academic_exam__idempotency_save('student', v_student, p_idempotency_key, 'replyAppeal', v_request, v_prior);
  return v_prior;
end;
$$;

-- A student asks; only the Super Admin reopens.
create or replace function public.student_request_appeal_reopen(p_reference text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
  v_ref text := upper(btrim(coalesce(p_reference, '')));
  v_reason text := btrim(coalesce(p_reason, ''));
  v_a public.appeals;
begin
  select * into v_a from public.appeals a where a.reference = v_ref and a.student_id = v_student for update;
  if not found then raise exception '[NOT_FOUND] That appeal is not on your account.'; end if;
  if not public.appeal__is_closed(v_a.status) then raise exception '[VALIDATION] This appeal is still open. Send a reply instead.'; end if;
  if v_a.reopen_requested_at is not null then raise exception '[VALIDATION] You already asked for this appeal to be reopened.'; end if;
  if length(v_reason) < 20 or length(v_reason) > 2000 then raise exception '[VALIDATION] Explain why in 20 to 2000 characters.'; end if;
  insert into public.appeal_messages(appeal_id, channel, author_role, author_id, response_type, body)
  values (v_a.id, 'shared', 'student', v_student, 'reopen-request', v_reason);
  update public.appeals set reopen_requested_at = clock_timestamp(), updated_at = clock_timestamp(), version = version + 1 where id = v_a.id;
  perform public.appeal__notify_teacher(v_a.assigned_teacher_id, v_a.id, 'normal', 'Reopening requested · ' || v_ref, left(v_reason, 200));
  perform public.admin__log('student:' || v_student, 'appeal.reopen-request', v_ref);
  return public.appeal__student_json(v_a.id, v_student, true);
end;
$$;

-- Registers one uploaded file. p_message_id null = sent with the appeal itself.
create or replace function public.student_register_appeal_file(p_appeal_id uuid, p_message_id uuid, p_path text, p_name text, p_idempotency_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
  v_request jsonb := jsonb_build_object('appeal', p_appeal_id, 'message', p_message_id, 'path', p_path, 'name', p_name);
  v_prior jsonb;
  v_a public.appeals;
  v_channel text := 'shared';
  v_file jsonb;
  v_id uuid;
begin
  v_prior := public.academic_exam__idempotency_get('student', v_student, p_idempotency_key, 'registerAppealFile', v_request);
  if v_prior is not null then return v_prior; end if;
  select * into v_a from public.appeals a where a.id = p_appeal_id and a.student_id = v_student for update;
  if not found then raise exception '[NOT_FOUND] That appeal is not on your account.'; end if;
  if public.appeal__is_closed(v_a.status) then raise exception '[CLOSED] Files cannot be added to a closed appeal.'; end if;
  if p_message_id is not null then
    select m.channel into v_channel from public.appeal_messages m
     where m.id = p_message_id and m.appeal_id = v_a.id and m.author_role = 'student' and m.author_id = v_student;
    if not found then raise exception '[NOT_FOUND] That message is not yours.'; end if;
  end if;
  if (select count(*) from public.appeal_attachments f where f.appeal_id = v_a.id and f.message_id is not distinct from p_message_id) >= 5 then
    raise exception '[LIMIT] You can attach up to 5 files at a time.';
  end if;
  if (select count(*) from public.appeal_attachments f where f.appeal_id = v_a.id and f.uploaded_role = 'student') >= 25 then
    raise exception '[LIMIT] This appeal already has the maximum of 25 files.';
  end if;
  v_file := public.appeal__file_check(v_a.id, p_path, p_name);
  insert into public.appeal_attachments(appeal_id, message_id, channel, object_path, file_name, mime_type, size_bytes, uploaded_role, uploaded_by)
  values (v_a.id, p_message_id, v_channel, p_path, v_file->>'name', v_file->>'type', (v_file->>'size')::bigint, 'student', v_student)
  returning id into v_id;
  perform public.admin__log('student:' || v_student, 'appeal.file.upload', v_a.reference || ' · ' || (v_file->>'name'));
  v_prior := v_file || jsonb_build_object('id', v_id, 'path', p_path);
  perform public.academic_exam__idempotency_save('student', v_student, p_idempotency_key, 'registerAppealFile', v_request, v_prior);
  return v_prior;
end;
$$;

-- ---- Student notifications --------------------------------------------
create or replace function public.student_list_notifications()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'type', n.type, 'priority', n.priority, 'title', n.title, 'body', n.body,
             'at', n.created_at, 'read', n.read_at is not null, 'appealRef', a.reference,
             -- an invitation the student has not accepted opens the list, not the appeal
             'appealOpen', a.student_id = v_student or exists (select 1 from public.appeal_participants p
                              where p.appeal_id = a.id and p.student_id = v_student and p.state = 'confirmed'),
             'classId', n.class_id) order by n.created_at desc)
           from (select * from public.student_notifications x where x.student_id = v_student order by x.created_at desc limit 200) n
           left join public.appeals a on a.id = n.appeal_id), '[]'::jsonb);
end;
$$;

-- p_ids: an array of ids, or null for all. Returns { unread }.
create or replace function public.student_mark_notifications_read(p_ids jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
begin
  if p_ids is not null and (jsonb_typeof(p_ids) <> 'array' or jsonb_array_length(p_ids) > 200) then
    raise exception '[VALIDATION] Choose up to 200 notifications.';
  end if;
  update public.student_notifications n set read_at = clock_timestamp()
   where n.student_id = v_student and n.read_at is null
     and (p_ids is null or n.id in (select public.academic__portal_uuid(k.value) from jsonb_array_elements_text(p_ids) as k(value)));
  return jsonb_build_object('unread', (select count(*) from public.student_notifications n where n.student_id = v_student and n.read_at is null));
end;
$$;

-- ---------------------------------------------------------------------
-- Rate limits (per account). Reads are never counted.
-- ---------------------------------------------------------------------
insert into app_private.api_rate_rules(rule, path_like, user_max, anon_max, window_seconds) values
  ('appeal-submit',  '/rpc/student_submit_appeal', 10, 5, 3600),
  ('appeal-actions', '/rpc/student_%appeal%',      60, 5, 600)
on conflict (rule) do update
  set path_like = excluded.path_like, user_max = excluded.user_max, anon_max = excluded.anon_max, window_seconds = excluded.window_seconds;

-- ---------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------
revoke all on function public.appeal__append_only() from public, anon, authenticated;
revoke all on function public.appeal__next_reference(text) from public, anon, authenticated;
revoke all on function public.appeal__is_closed(text) from public, anon, authenticated;
revoke all on function public.appeal__notify_student(text, uuid, text, text, text, boolean) from public, anon, authenticated;
revoke all on function public.appeal__notify_teacher(text, uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.appeal__set_status(uuid, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.appeal__can_read(uuid, text) from public, anon, authenticated;
revoke all on function public.appeal__object_readable(text) from public, anon, authenticated;
revoke all on function public.appeal__folder_uploadable(text) from public, anon, authenticated;
revoke all on function public.appeal__object_registered(text) from public, anon, authenticated;
revoke all on function public.appeal__file_check(uuid, text, text) from public, anon, authenticated;
revoke all on function public.appeal__teacher_name(text) from public, anon, authenticated;
revoke all on function public.appeal__student_json(uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.student_appeal_options() from public, anon, authenticated;
revoke all on function public.student_appeal_classmates(uuid) from public, anon, authenticated;
revoke all on function public.student_submit_appeal(jsonb) from public, anon, authenticated;
revoke all on function public.student_list_appeals() from public, anon, authenticated;
revoke all on function public.student_get_appeal(text) from public, anon, authenticated;
revoke all on function public.student_respond_appeal_invitation(text, boolean) from public, anon, authenticated;
revoke all on function public.student_reply_appeal(text, text, boolean, text) from public, anon, authenticated;
revoke all on function public.student_request_appeal_reopen(text, text) from public, anon, authenticated;
revoke all on function public.student_register_appeal_file(uuid, uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.student_list_notifications() from public, anon, authenticated;
revoke all on function public.student_mark_notifications_read(jsonb) from public, anon, authenticated;

-- Storage RLS runs these as the signed-in user; they only answer yes or no.
grant execute on function public.appeal__object_readable(text) to authenticated;
grant execute on function public.appeal__folder_uploadable(text) to authenticated;
grant execute on function public.appeal__object_registered(text) to authenticated;

grant execute on function public.student_appeal_options() to authenticated, service_role;
grant execute on function public.student_appeal_classmates(uuid) to authenticated, service_role;
grant execute on function public.student_submit_appeal(jsonb) to authenticated, service_role;
grant execute on function public.student_list_appeals() to authenticated, service_role;
grant execute on function public.student_get_appeal(text) to authenticated, service_role;
grant execute on function public.student_respond_appeal_invitation(text, boolean) to authenticated, service_role;
grant execute on function public.student_reply_appeal(text, text, boolean, text) to authenticated, service_role;
grant execute on function public.student_request_appeal_reopen(text, text) to authenticated, service_role;
grant execute on function public.student_register_appeal_file(uuid, uuid, text, text, text) to authenticated, service_role;
grant execute on function public.student_list_notifications() to authenticated, service_role;
grant execute on function public.student_mark_notifications_read(jsonb) to authenticated, service_role;
