-- Portal gaps: admin appeal review, student announcements (with read counts),
-- announcement attachments, and subject units.
--
-- * Appeal review: Super Admins list, open and decide teacher appeals
--   (admin_*_teacher_appeal*). A decision appends to the appeal history and
--   the existing trigger notifies the teacher.
-- * Student announcements: students see published announcements of their
--   own active classes (student_list_announcements) and mark them read;
--   teachers now see the real "read by N of M".
-- * Attachments: files live in the PRIVATE Storage bucket
--   `announcement-files` at <announcement-id>/<random-uuid>.<ext>. Teachers
--   upload to their own announcements; a student can download a file only
--   when it is registered, the announcement is visible, and the student is
--   enrolled in its class.
-- * Units: a teacher's units per subject (academic_subject_units), set in
--   My Subjects or from the UNITS column of a load out.
-- * Additive: new tables, new functions; six existing functions are
--   redefined (announcement JSON, save/delete announcement, subject list and
--   detail with units).

do $$
begin
  if to_regclass('public.academic_announcements') is null
     or to_regclass('public.academic_teacher_appeals') is null
     or to_regprocedure('public.academic__portal_ann_json(uuid)') is null
     or to_regprocedure('public.academic__portal_appeal_json(text)') is null
     or to_regprocedure('public.admin__me()') is null
     or to_regprocedure('public.admin__log(text,text,text,text)') is null then
    raise exception 'Apply 20261223000000_teacher_portal_live.sql first. Nothing was changed.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
create table if not exists public.academic_announcement_reads (
  announcement_id uuid not null references public.academic_announcements(id) on update cascade on delete cascade,
  student_id text not null references public.student_masterlist(student_id) on update cascade on delete cascade,
  read_at timestamptz not null default now(),
  primary key (announcement_id, student_id)
);
create index if not exists academic_announcement_reads_student_idx on public.academic_announcement_reads(student_id);

create table if not exists public.academic_announcement_files (
  id uuid primary key default gen_random_uuid(),
  announcement_id uuid not null references public.academic_announcements(id) on update cascade on delete cascade,
  teacher_id text not null references public.teacher_masterlist(employee_id) on update cascade on delete restrict,
  object_path text not null unique,
  file_name text not null check (length(file_name) between 1 and 200),
  mime_type text not null,
  size_bytes bigint not null check (size_bytes between 1 and 10485760),
  status text not null default 'active' check (status in ('active', 'removed')),
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  check ((status = 'active') = (removed_at is null))
);
create index if not exists academic_announcement_files_ann_idx on public.academic_announcement_files(announcement_id, status);

create table if not exists public.academic_subject_units (
  teacher_id text not null references public.teacher_masterlist(employee_id) on update cascade on delete cascade,
  subject_code text not null check (subject_code = upper(btrim(subject_code)) and length(subject_code) between 1 and 20),
  units numeric(3,1) not null check (units >= 0.5 and units <= 10 and units * 2 = trunc(units * 2)),
  updated_at timestamptz not null default now(),
  primary key (teacher_id, subject_code)
);

alter table public.academic_announcement_reads enable row level security;
alter table public.academic_announcement_files enable row level security;
alter table public.academic_subject_units enable row level security;
revoke all on public.academic_announcement_reads, public.academic_announcement_files, public.academic_subject_units
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- Storage: private bucket for announcement attachments (10 MB each)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('announcement-files', 'announcement-files', false, 10485760, array[
  'application/pdf', 'image/png', 'image/jpeg',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do update
set public = false,
    file_size_limit = 10485760,
    allowed_mime_types = excluded.allowed_mime_types;

-- Is this announcement visible to this student now? (published, or scheduled
-- and due; the student actively enrolled in its class)
create or replace function public.academic__ann_visible_to(p_ann uuid, p_student text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.academic_announcements n
      join public.academic_enrollments e
        on e.class_id = n.class_id and e.student_id = p_student and e.status = 'active'
     where n.id = p_ann
       and (n.status = 'published' or (n.status = 'scheduled' and n.publish_at <= clock_timestamp())));
$$;

-- Storage RLS: does the signed-in teacher own the announcement named by this
-- folder? Uploads only while it is not archived. Never raises.
create or replace function public.academic__ann_folder_owned(p_folder text, p_for_upload boolean)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.academic_announcements n
      join public.portal_identities i
        on i.portal = 'teacher' and i.external_id = n.teacher_id and i.active and i.auth_user_id = auth.uid()
      join public.teacher_masterlist t on t.employee_id = n.teacher_id and t.status = 'active'
     where n.id::text = p_folder
       and (not p_for_upload or n.status <> 'archived'));
$$;

-- Storage RLS: may the signed-in student download this object? Only a
-- registered, active file of an announcement visible to them. Never raises.
create or replace function public.academic__ann_object_readable(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.academic_announcement_files f
      join public.portal_identities i on i.portal = 'student' and i.active and i.auth_user_id = auth.uid()
      join public.student_masterlist s on s.student_id = i.external_id and s.status = 'enrolled'
     where f.object_path = p_name and f.status = 'active'
       and public.academic__ann_visible_to(f.announcement_id, i.external_id));
$$;

drop policy if exists "Announcement files readable by owner or class" on storage.objects;
create policy "Announcement files readable by owner or class"
on storage.objects for select to authenticated
using (bucket_id = 'announcement-files'
       and (public.academic__ann_folder_owned((storage.foldername(name))[1], false)
            or public.academic__ann_object_readable(name)));

drop policy if exists "Teachers upload files to their own announcements" on storage.objects;
create policy "Teachers upload files to their own announcements"
on storage.objects for insert to authenticated
with check (bucket_id = 'announcement-files' and public.academic__ann_folder_owned((storage.foldername(name))[1], true));

-- The uploader removes their own objects (also after a draft was deleted).
drop policy if exists "Teachers delete their own announcement files" on storage.objects;
create policy "Teachers delete their own announcement files"
on storage.objects for delete to authenticated
using (bucket_id = 'announcement-files' and (owner_id = auth.uid()::text or owner = auth.uid()));

-- Validates a just-uploaded object against the file name the teacher gave.
create or replace function public.academic__ann_file_check(p_ann uuid, p_path text, p_name text)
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
  v_type := case v_ext
    when 'pdf' then 'application/pdf'
    when 'png' then 'image/png'
    when 'jpg' then 'image/jpeg'
    when 'jpeg' then 'image/jpeg'
    when 'docx' then 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    when 'pptx' then 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    when 'xlsx' then 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  end;
  if v_type is null then
    raise exception '[FILE_TYPE] This file type is not allowed. Allowed: PDF, PNG, JPEG, Word, PowerPoint, Excel.';
  end if;
  if p_path is null or p_path !~ ('^' || p_ann::text
       || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.'
       || case v_ext when 'jpeg' then 'jpg' else v_ext end || '$') then
    raise exception '[VALIDATION] The storage path does not belong to this announcement.';
  end if;
  select o.metadata into v_meta
    from storage.objects o
   where o.bucket_id = 'announcement-files' and o.name = p_path
     and (o.owner_id = auth.uid()::text or o.owner = auth.uid());
  if not found then
    raise exception '[UPLOAD_FAILED] The file did not reach storage. Nothing was saved.';
  end if;
  if coalesce(v_meta->>'mimetype', '') <> v_type then
    raise exception '[FILE_TYPE] The stored file type does not match its name.';
  end if;
  v_size := nullif(v_meta->>'size', '')::bigint;
  if v_size is null or v_size < 1 or v_size > 10485760 then
    raise exception '[FILE_TOO_LARGE] Files must be between 1 byte and 10 MB.';
  end if;
  if exists (select 1 from public.academic_announcement_files f where f.object_path = p_path) then
    raise exception '[VALIDATION] This stored file is already registered.';
  end if;
  return jsonb_build_object('name', v_name, 'type', v_type, 'size', v_size);
end;
$$;

create or replace function public.academic__ann_files_json(p_ann uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.file_name, 'type', f.mime_type,
           'size', f.size_bytes, 'path', f.object_path) order by f.created_at, f.id), '[]'::jsonb)
    from public.academic_announcement_files f
   where f.announcement_id = p_ann and f.status = 'active';
$$;

-- Teacher view of one announcement: now with its files and real read count
-- (students currently enrolled who opened it).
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
    'pinned', n.pinned, 'publishAt', n.publish_at,
    'attachments', public.academic__ann_files_json(n.id),
    'reads', (select count(*) from public.academic_announcement_reads r
                join public.academic_enrollments e
                  on e.class_id = n.class_id and e.student_id = r.student_id and e.status = 'active'
               where r.announcement_id = n.id),
    'recipients', (select count(*) from public.academic_enrollments e where e.class_id = n.class_id and e.status = 'active'),
    'version', n.version, 'createdAt', n.created_at, 'updatedAt', n.updated_at)
    from public.academic_announcements n
    join public.academic_classes c on c.id = n.class_id
    join public.academic_assignments a on a.id = c.assignment_id
   where n.id = p_id;
$$;

-- ---------------------------------------------------------------------
-- Teacher: attachments
-- ---------------------------------------------------------------------
create or replace function public.teacher_portal_register_announcement_file(
  p_announcement_id uuid, p_path text, p_name text, p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_request jsonb := jsonb_build_object('announcementId', p_announcement_id, 'path', p_path, 'name', p_name);
  v_prior jsonb;
  v_status text;
  v_title text;
  v_file jsonb;
  v_id uuid;
  v_out jsonb;
begin
  v_prior := public.academic_exam__idempotency_get('teacher', v_teacher, p_idempotency_key, 'announcement_file.register', v_request);
  if v_prior is not null then return v_prior; end if;

  select n.status, n.title into v_status, v_title from public.academic_announcements n
   where n.id = p_announcement_id and n.teacher_id = v_teacher for update;
  if not found then raise exception '[NOT_FOUND] That announcement is not yours.'; end if;
  if v_status = 'archived' then raise exception '[VALIDATION] Files cannot be added to an archived announcement.'; end if;
  if (select count(*) from public.academic_announcement_files f
       where f.announcement_id = p_announcement_id and f.status = 'active') >= 5 then
    raise exception '[LIMIT] An announcement can have up to 5 files. Remove one first.';
  end if;

  v_file := public.academic__ann_file_check(p_announcement_id, p_path, p_name);
  insert into public.academic_announcement_files(announcement_id, teacher_id, object_path, file_name, mime_type, size_bytes)
  values (p_announcement_id, v_teacher, p_path, v_file->>'name', v_file->>'type', (v_file->>'size')::bigint)
  returning id into v_id;

  perform public.admin__log('teacher:' || v_teacher, 'announcement.file.upload', v_title || ' · ' || (v_file->>'name'));
  v_out := jsonb_build_object('id', v_id, 'name', v_file->>'name', 'type', v_file->>'type',
                              'size', (v_file->>'size')::bigint, 'path', p_path);
  perform public.academic_exam__idempotency_save('teacher', v_teacher, p_idempotency_key, 'announcement_file.register', v_request, v_out);
  return v_out;
end;
$$;

-- Marks the file removed. Returns { removed, path }; the caller then deletes
-- the object from Storage. Repeating the call is harmless.
create or replace function public.teacher_portal_remove_announcement_file(p_file_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_row public.academic_announcement_files;
  v_status text;
  v_title text;
begin
  select * into v_row from public.academic_announcement_files f
   where f.id = p_file_id and f.teacher_id = v_teacher for update;
  if not found then raise exception '[NOT_FOUND] File not found.'; end if;
  select n.status, n.title into v_status, v_title from public.academic_announcements n where n.id = v_row.announcement_id;
  if v_status = 'archived' then raise exception '[VALIDATION] Files of an archived announcement are kept with its record.'; end if;
  if v_row.status = 'active' then
    update public.academic_announcement_files set status = 'removed', removed_at = clock_timestamp() where id = v_row.id;
    perform public.admin__log('teacher:' || v_teacher, 'announcement.file.remove', v_title || ' · ' || v_row.file_name);
  end if;
  return jsonb_build_object('removed', true, 'path', v_row.object_path);
end;
$$;

-- Drafts only. Returns { deleted, paths }: the caller deletes the stored files.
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
  v_paths jsonb;
begin
  select n.status, n.title into v_status, v_title from public.academic_announcements n
   where n.id = p_id and n.teacher_id = v_teacher for update;
  if v_status is null then raise exception '[NOT_FOUND] That announcement is not yours.'; end if;
  if v_status <> 'draft' then
    raise exception '[VALIDATION] Only drafts can be deleted. Archive a published announcement instead.';
  end if;
  select coalesce(jsonb_agg(f.object_path), '[]'::jsonb) into v_paths
    from public.academic_announcement_files f where f.announcement_id = p_id;
  delete from public.academic_announcements where id = p_id;
  perform public.admin__log('teacher:' || v_teacher, 'announcement.delete', v_title);
  return jsonb_build_object('deleted', true, 'paths', v_paths);
end;
$$;

-- ---------------------------------------------------------------------
-- Student: announcements of their own classes
-- ---------------------------------------------------------------------
-- p_class_id null = all active classes (newest first); a class = that class
-- (pinned first). Never shows drafts, future scheduled or archived posts.
create or replace function public.student_list_announcements(p_class_id uuid, p_limit integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
begin
  if p_class_id is not null and not exists (
       select 1 from public.academic_enrollments e
        where e.class_id = p_class_id and e.student_id = v_student and e.status = 'active') then
    raise exception '[NOT_ENROLLED] This class is not on your account.';
  end if;
  return coalesce((
    select jsonb_agg(x.obj order by x.pin desc, x.at desc, x.id)
      from (
        select n.id, (p_class_id is not null and n.pinned) as pin, n.publish_at as at,
          jsonb_build_object(
            'id', n.id, 'classId', n.class_id, 'classTitle', a.subject_name, 'subjectCode', a.subject_code,
            'section', a.section, 'type', 'announcement', 'title', n.title, 'body', n.body,
            'author', concat_ws(' ', nullif(t.honorific, ''), t.first_name, t.last_name),
            'postedAt', n.publish_at, 'pinned', n.pinned,
            'read', exists (select 1 from public.academic_announcement_reads r
                             where r.announcement_id = n.id and r.student_id = v_student),
            'attachments', public.academic__ann_files_json(n.id)) as obj
          from public.academic_announcements n
          join public.academic_enrollments e
            on e.class_id = n.class_id and e.student_id = v_student and e.status = 'active'
          join public.academic_classes c on c.id = n.class_id
          join public.academic_assignments a on a.id = c.assignment_id
          join public.teacher_masterlist t on t.employee_id = n.teacher_id
         where (p_class_id is null or n.class_id = p_class_id)
           and (n.status = 'published' or (n.status = 'scheduled' and n.publish_at <= clock_timestamp()))
         order by (p_class_id is not null and n.pinned) desc, n.publish_at desc, n.id
         limit v_limit
      ) x), '[]'::jsonb);
end;
$$;

-- Marks announcements the student has seen. Ignores ids they cannot see.
create or replace function public.student_mark_announcements_read(p_ids jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student text := public.academic__student_id();
  v_count integer;
begin
  if jsonb_typeof(p_ids) is distinct from 'array' or jsonb_array_length(p_ids) > 200 then
    raise exception '[VALIDATION] Send up to 200 announcement ids.';
  end if;
  insert into public.academic_announcement_reads(announcement_id, student_id)
  select distinct x.id, v_student
    from (select public.academic__portal_uuid(v) as id from jsonb_array_elements_text(p_ids) as v) x
   where x.id is not null and public.academic__ann_visible_to(x.id, v_student)
  on conflict do nothing;
  get diagnostics v_count = row_count;
  return jsonb_build_object('marked', v_count);
end;
$$;

-- ---------------------------------------------------------------------
-- Teacher: subject units
-- ---------------------------------------------------------------------
-- p: [{ subjectId, units }]  units: 0.5 to 10 in half steps; empty clears.
-- Subjects not assigned to the teacher are skipped and listed.
create or replace function public.teacher_portal_set_subject_units(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_item jsonb;
  v_code text;
  v_raw text;
  v_units numeric;
  v_saved integer := 0;
  v_cleared integer := 0;
  v_skipped jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p) is distinct from 'array' or jsonb_array_length(p) = 0 or jsonb_array_length(p) > 200 then
    raise exception '[VALIDATION] Send 1 to 200 subjects.';
  end if;
  for v_item in select value from jsonb_array_elements(p) loop
    v_code := upper(btrim(coalesce(v_item->>'subjectId', v_item->>'subjectCode', '')));
    v_raw := btrim(coalesce(v_item->>'units', ''));
    if v_code = '' or length(v_code) > 20 or not exists (
         select 1 from public.academic_assignments a
          where a.teacher_id = v_teacher and a.status = 'active' and a.subject_code = v_code) then
      v_skipped := v_skipped || to_jsonb(v_code);
      continue;
    end if;
    if v_raw = '' then
      delete from public.academic_subject_units u where u.teacher_id = v_teacher and u.subject_code = v_code;
      if found then v_cleared := v_cleared + 1; end if;
      continue;
    end if;
    if v_raw !~ '^[0-9]{1,2}([.][05]0?)?$' then
      raise exception '[VALIDATION] Units for % must be a number from 0.5 to 10 (whole or half units).', v_code;
    end if;
    v_units := v_raw::numeric;
    if v_units < 0.5 or v_units > 10 then
      raise exception '[VALIDATION] Units for % must be a number from 0.5 to 10 (whole or half units).', v_code;
    end if;
    insert into public.academic_subject_units(teacher_id, subject_code, units, updated_at)
    values (v_teacher, v_code, v_units, clock_timestamp())
    on conflict (teacher_id, subject_code) do update set units = excluded.units, updated_at = excluded.updated_at;
    v_saved := v_saved + 1;
  end loop;
  if v_saved + v_cleared > 0 then
    perform public.admin__log('teacher:' || v_teacher, 'subject.units',
      v_saved || ' set' || case when v_cleared > 0 then ', ' || v_cleared || ' cleared' else '' end);
  end if;
  return jsonb_build_object('saved', v_saved, 'cleared', v_cleared, 'skipped', v_skipped);
end;
$$;

-- ---------------------------------------------------------------------
-- Super Admin: teacher appeals
-- ---------------------------------------------------------------------
create or replace function public.admin__appeal_json(p_reference text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select (public.academic__portal_appeal_json(x.reference) - 'canRespond') || jsonb_build_object(
    'teacherId', x.teacher_id,
    'teacherName', concat_ws(' ', nullif(t.honorific, ''), t.first_name, t.last_name),
    'teacherEmail', t.email, 'department', t.department,
    'categoryLabel', case x.category
      when 'subject-assignment' then 'Incorrect subject assignment'
      when 'enrollment' then 'Incorrect student enrollment'
      when 'exam-approval' then 'Examination approval issue'
      when 'schedule-conflict' then 'Schedule conflict'
      when 'permission' then 'Request for additional permissions'
      when 'technical' then 'Technical problem'
      when 'record-correction' then 'Academic record correction'
      when 'exam-irregularity' then 'Examination irregularity'
      else x.category end,
    'examTitle', (select e.document->>'title' from public.academic_exams e where e.id = x.exam_id),
    'history', coalesce((select jsonb_agg(case when h.value->>'by' = 'You' then jsonb_set(h.value, '{by}', '"Teacher"') else h.value end
                                          order by h.ord)
                           from jsonb_array_elements(x.history) with ordinality as h(value, ord)), '[]'::jsonb),
    'open', x.status in ('submitted', 'under-review', 'info-requested'))
    from public.academic_teacher_appeals x
    join public.teacher_masterlist t on t.employee_id = x.teacher_id
   where x.reference = p_reference;
$$;

-- p_status: '' = all, 'open' = submitted/under-review/info-requested, or one status.
create or replace function public.admin_list_teacher_appeals(p_status text, p_q text, p_page integer, p_page_size integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_admin text := public.admin__me();
  v_status text := coalesce(nullif(btrim(p_status), ''), '');
  v_q text := lower(btrim(coalesce(p_q, '')));
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_size integer := least(greatest(coalesce(p_page_size, 25), 1), 100);
  v_total integer;
  v_items jsonb;
begin
  if v_status not in ('', 'open', 'submitted', 'under-review', 'info-requested', 'approved', 'rejected', 'resolved') then
    raise exception '[VALIDATION] Unknown appeal status.';
  end if;
  if length(v_q) > 100 then raise exception '[VALIDATION] The search can be at most 100 characters.'; end if;
  with f as (
    select x.reference, x.status, x.updated_at
      from public.academic_teacher_appeals x
      join public.teacher_masterlist t on t.employee_id = x.teacher_id
     where (v_status = '' or (v_status = 'open' and x.status in ('submitted', 'under-review', 'info-requested'))
            or x.status = v_status)
       and (v_q = '' or position(v_q in lower(concat_ws(' ', x.reference, x.teacher_id, t.first_name, t.last_name,
                                                      x.subject_code, x.student_no, x.description))) > 0)
  )
  select count(*)::integer,
         coalesce((select jsonb_agg(public.admin__appeal_json(p.reference) order by p.ord)
                     from (select f2.reference, row_number() over (
                                    order by (f2.status in ('submitted', 'under-review', 'info-requested')) desc,
                                             f2.updated_at desc, f2.reference) as ord
                             from f f2) p
                    where p.ord > (v_page - 1) * v_size and p.ord <= v_page * v_size), '[]'::jsonb)
    into v_total, v_items
    from f;
  return jsonb_build_object(
    'items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size,
    'pages', greatest(ceil(v_total::numeric / v_size)::integer, 1),
    'counts', (select jsonb_build_object(
        'open', count(*) filter (where x.status in ('submitted', 'under-review', 'info-requested')),
        'submitted', count(*) filter (where x.status = 'submitted'),
        'under-review', count(*) filter (where x.status = 'under-review'),
        'info-requested', count(*) filter (where x.status = 'info-requested'),
        'approved', count(*) filter (where x.status = 'approved'),
        'rejected', count(*) filter (where x.status = 'rejected'),
        'resolved', count(*) filter (where x.status = 'resolved'),
        'all', count(*))
      from public.academic_teacher_appeals x));
end;
$$;

create or replace function public.admin_get_teacher_appeal(p_reference text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin text := public.admin__me();
  v_ref text := upper(btrim(coalesce(p_reference, '')));
  v_out jsonb;
begin
  v_out := public.admin__appeal_json(v_ref);
  if v_out is null then raise exception '[NOT_FOUND] Appeal not found.'; end if;
  perform public.admin__log(v_admin, 'appeal.view', v_ref);
  return v_out;
end;
$$;

-- Decide or move an appeal. p_updated_at is the updatedAt the admin saw
-- (VERSION_CONFLICT when the teacher or another admin changed it since).
create or replace function public.admin_review_teacher_appeal(
  p_reference text, p_status text, p_response text, p_updated_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin text := public.admin__me();
  v_ref text := upper(btrim(coalesce(p_reference, '')));
  v_new text := coalesce(btrim(p_status), '');
  v_resp text := nullif(btrim(coalesce(p_response, '')), '');
  v_cur text;
  v_at timestamptz;
  v_now timestamptz := clock_timestamp();
begin
  select x.status, x.updated_at into v_cur, v_at
    from public.academic_teacher_appeals x where x.reference = v_ref for update;
  if v_cur is null then raise exception '[NOT_FOUND] Appeal not found.'; end if;
  if p_updated_at is null or p_updated_at <> v_at then
    raise exception '[VERSION_CONFLICT] This appeal changed since you opened it. Reload and try again.';
  end if;
  if v_new not in ('under-review', 'info-requested', 'approved', 'rejected', 'resolved') then
    raise exception '[VALIDATION] Choose a new status.';
  end if;
  if v_cur in ('rejected', 'resolved') then
    raise exception '[VALIDATION] This appeal is closed.';
  end if;
  if v_new = v_cur then
    raise exception '[VALIDATION] The appeal already has this status. Choose a different one.';
  end if;
  if v_cur = 'approved' and v_new <> 'resolved' then
    raise exception '[VALIDATION] An approved appeal can only be marked resolved.';
  end if;
  if v_resp is not null and length(v_resp) > 2000 then
    raise exception '[VALIDATION] The response can be at most 2000 characters.';
  end if;
  if v_resp is null and v_new in ('info-requested', 'rejected') then
    raise exception '[VALIDATION] Write a response so the teacher knows %.',
      case v_new when 'info-requested' then 'what information you need' else 'why it was not approved' end;
  end if;

  update public.academic_teacher_appeals
     set status = v_new, admin_response = coalesce(v_resp, admin_response), updated_at = v_now,
         history = history || jsonb_build_array(jsonb_build_object('at', v_now, 'status', v_new, 'by', 'Administrator',
           'note', coalesce(v_resp, case v_new
             when 'under-review' then 'The administrator is reviewing this appeal.'
             when 'approved' then 'Approved.'
             when 'resolved' then 'Resolved.'
             else v_new end)))
   where reference = v_ref;
  perform public.admin__log(v_admin, 'appeal.review', v_ref || ' · ' || v_new);
  return public.admin__appeal_json(v_ref);
end;
$$;

-- ---------------------------------------------------------------------
-- Redefined from 20261223: units in My Subjects; attachments are uploaded
-- and registered separately (teacher_portal_register_announcement_file),
-- so saving an announcement no longer rejects them.
-- ---------------------------------------------------------------------
-- p: { id?, classIds, title, body, publish: draft|now|schedule, publishAt?, pinned, baseVersion?, idempotencyKey }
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
          'id', a.subject_code, 'code', a.subject_code, 'title', max(a.subject_name), 'units', (select u.units from public.academic_subject_units u
                     where u.teacher_id = v_teacher and u.subject_code = a.subject_code),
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
  select jsonb_build_object('id', a.subject_code, 'code', a.subject_code, 'title', max(a.subject_name), 'units', (select u.units from public.academic_subject_units u
                     where u.teacher_id = v_teacher and u.subject_code = a.subject_code),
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
-- Grants: helpers stay private; Storage RLS helpers callable by the
-- authenticated role only (policies run as the caller).
-- ---------------------------------------------------------------------
revoke all on function public.academic__ann_visible_to(uuid, text) from public, anon, authenticated;
revoke all on function public.academic__ann_folder_owned(text, boolean) from public, anon;
grant execute on function public.academic__ann_folder_owned(text, boolean) to authenticated;     -- Storage RLS
revoke all on function public.academic__ann_object_readable(text) from public, anon;
grant execute on function public.academic__ann_object_readable(text) to authenticated;           -- Storage RLS
revoke all on function public.academic__ann_file_check(uuid, text, text) from public, anon, authenticated;
revoke all on function public.academic__ann_files_json(uuid) from public, anon, authenticated;
revoke all on function public.academic__portal_ann_json(uuid) from public, anon, authenticated;
revoke all on function public.admin__appeal_json(text) from public, anon, authenticated;

revoke all on function public.teacher_portal_register_announcement_file(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.teacher_portal_remove_announcement_file(uuid) from public, anon, authenticated;
revoke all on function public.teacher_portal_delete_announcement(uuid) from public, anon, authenticated;
revoke all on function public.teacher_portal_save_announcement(jsonb) from public, anon, authenticated;
revoke all on function public.teacher_portal_set_subject_units(jsonb) from public, anon, authenticated;
revoke all on function public.teacher_portal_list_subjects() from public, anon, authenticated;
revoke all on function public.teacher_portal_get_subject(text) from public, anon, authenticated;
revoke all on function public.student_list_announcements(uuid, integer) from public, anon, authenticated;
revoke all on function public.student_mark_announcements_read(jsonb) from public, anon, authenticated;
revoke all on function public.admin_list_teacher_appeals(text, text, integer, integer) from public, anon, authenticated;
revoke all on function public.admin_get_teacher_appeal(text) from public, anon, authenticated;
revoke all on function public.admin_review_teacher_appeal(text, text, text, timestamptz) from public, anon, authenticated;

grant execute on function public.academic__ann_visible_to(uuid, text) to service_role;
grant execute on function public.teacher_portal_register_announcement_file(uuid, text, text, text) to authenticated, service_role;
grant execute on function public.teacher_portal_remove_announcement_file(uuid) to authenticated, service_role;
grant execute on function public.teacher_portal_delete_announcement(uuid) to authenticated, service_role;
grant execute on function public.teacher_portal_save_announcement(jsonb) to authenticated, service_role;
grant execute on function public.teacher_portal_set_subject_units(jsonb) to authenticated, service_role;
grant execute on function public.teacher_portal_list_subjects() to authenticated, service_role;
grant execute on function public.teacher_portal_get_subject(text) to authenticated, service_role;
grant execute on function public.student_list_announcements(uuid, integer) to authenticated, service_role;
grant execute on function public.student_mark_announcements_read(jsonb) to authenticated, service_role;
grant execute on function public.admin_list_teacher_appeals(text, text, integer, integer) to authenticated, service_role;
grant execute on function public.admin_get_teacher_appeal(text) to authenticated, service_role;
grant execute on function public.admin_review_teacher_appeal(text, text, text, timestamptz) to authenticated, service_role;
