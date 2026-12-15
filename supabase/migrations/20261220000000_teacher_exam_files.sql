-- Exam files: teachers attach reviewers, reference sheets and answer sheets
-- (PDF, PNG, JPEG, Word .docx; up to 20 MB) to their own examinations.
--
-- * Bytes live in the PRIVATE Storage bucket `exam-files` at
--   <exam-id>/<random-uuid>.<ext>. Storage RLS lets a signed-in teacher
--   read, upload and delete objects only under folders of examinations
--   they own; uploads only while the examination is not archived.
-- * Records live in public.academic_exam_files and are reached only through
--   the teacher_* functions below, which re-check the stored object's owner,
--   type and size before a file is listed (a failed upload leaves no record).
-- * Additive: nothing existing is changed or deleted.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('exam-files', 'exam-files', false, 20971520, array[
  'application/pdf', 'image/png', 'image/jpeg',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do update
set public = false,
    file_size_limit = 20971520,
    allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.academic_exam_files (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.academic_exams(id) on update cascade on delete restrict,
  teacher_id text not null references public.teacher_masterlist(employee_id) on update cascade on delete restrict,
  object_path text not null unique,
  file_name text not null check (length(file_name) between 1 and 200),
  mime_type text not null,
  size_bytes bigint not null check (size_bytes between 1 and 20971520),
  version integer not null default 1 check (version > 0),
  status text not null default 'active' check (status in ('active', 'removed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  removed_at timestamptz,
  check ((status = 'active') = (removed_at is null))
);
create index if not exists academic_exam_files_teacher_idx on public.academic_exam_files(teacher_id, status, updated_at desc);
create index if not exists academic_exam_files_exam_idx on public.academic_exam_files(exam_id, status);
alter table public.academic_exam_files enable row level security;
revoke all on public.academic_exam_files from public, anon, authenticated;

-- Storage RLS helper: does the signed-in teacher own the examination named by
-- this folder? Never raises (policies must simply deny).
create or replace function public.academic__exam_folder_owned(p_folder text, p_for_upload boolean)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.academic_exams e
      join public.portal_identities i
        on i.portal = 'teacher' and i.external_id = e.teacher_id and i.active and i.auth_user_id = auth.uid()
      join public.teacher_masterlist t on t.employee_id = e.teacher_id and t.status = 'active'
     where e.id::text = p_folder
       and (not p_for_upload or e.status <> 'archived'));
$$;

drop policy if exists "Teachers read their own exam files" on storage.objects;
create policy "Teachers read their own exam files"
on storage.objects for select to authenticated
using (bucket_id = 'exam-files' and public.academic__exam_folder_owned((storage.foldername(name))[1], false));

drop policy if exists "Teachers upload files to their own exams" on storage.objects;
create policy "Teachers upload files to their own exams"
on storage.objects for insert to authenticated
with check (bucket_id = 'exam-files' and public.academic__exam_folder_owned((storage.foldername(name))[1], true));

drop policy if exists "Teachers delete their own exam files" on storage.objects;
create policy "Teachers delete their own exam files"
on storage.objects for delete to authenticated
using (bucket_id = 'exam-files' and public.academic__exam_folder_owned((storage.foldername(name))[1], false));

-- Validates a just-uploaded object against the file name the teacher gave.
-- Returns { name, type, size } or raises a coded error.
create or replace function public.academic__exam_file_check(p_exam_id uuid, p_path text, p_name text)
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
  v_path_ext text;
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
  end;
  if v_type is null then
    raise exception '[FILE_TYPE] This file type is not allowed. Allowed: PDF, PNG, JPEG, Word (.docx).';
  end if;
  v_path_ext := case v_ext when 'jpeg' then 'jpg' else v_ext end;
  if p_path is null or p_path !~ ('^' || p_exam_id::text
       || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.' || v_path_ext || '$') then
    raise exception '[VALIDATION] The storage path does not belong to this examination.';
  end if;
  select o.metadata into v_meta
    from storage.objects o
   where o.bucket_id = 'exam-files' and o.name = p_path
     and (o.owner_id = auth.uid()::text or o.owner = auth.uid());
  if not found then
    raise exception '[UPLOAD_FAILED] The file did not reach storage. Nothing was saved.';
  end if;
  if coalesce(v_meta->>'mimetype', '') <> v_type then
    raise exception '[FILE_TYPE] The stored file type does not match its name.';
  end if;
  v_size := nullif(v_meta->>'size', '')::bigint;
  if v_size is null or v_size < 1 or v_size > 20971520 then
    raise exception '[FILE_TOO_LARGE] Files must be between 1 byte and 20 MB.';
  end if;
  if exists (select 1 from public.academic_exam_files f where f.object_path = p_path) then
    raise exception '[VALIDATION] This stored file is already registered.';
  end if;
  return jsonb_build_object('name', v_name, 'type', v_type, 'size', v_size);
end;
$$;

create or replace function public.academic__exam_file_json(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', f.id, 'examId', f.exam_id,
    'examTitle', coalesce(e.document->>'title', 'Untitled examination'),
    'classLabel', a.subject_code || ' · ' || a.section,
    'examStatus', e.status,
    'name', f.file_name, 'type', f.mime_type, 'size', f.size_bytes,
    'uploadedAt', f.updated_at, 'createdAt', f.created_at, 'version', f.version,
    'path', f.object_path,
    'scan', 'Not scanned',
    'previewable', f.mime_type in ('application/pdf', 'image/png', 'image/jpeg'))
    from public.academic_exam_files f
    join public.academic_exams e on e.id = f.exam_id
    join public.academic_classes c on c.id = e.class_id
    join public.academic_assignments a on a.id = c.assignment_id
   where f.id = p_id;
$$;

create or replace function public.teacher_list_exam_files(p_exam_id uuid default null)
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
    select jsonb_agg(public.academic__exam_file_json(f.id) order by f.updated_at desc, f.id)
      from public.academic_exam_files f
     where f.teacher_id = v_teacher and f.status = 'active'
       and (p_exam_id is null or f.exam_id = p_exam_id)), '[]'::jsonb);
end;
$$;

create or replace function public.teacher_register_exam_file(
  p_exam_id uuid, p_path text, p_name text, p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_request jsonb := jsonb_build_object('examId', p_exam_id, 'path', p_path, 'name', p_name);
  v_prior jsonb;
  v_status text;
  v_file jsonb;
  v_id uuid;
  v_out jsonb;
begin
  v_prior := public.academic_exam__idempotency_get('teacher', v_teacher, p_idempotency_key, 'exam_file.register', v_request);
  if v_prior is not null then return v_prior; end if;

  select e.status into v_status from public.academic_exams e
   where e.id = p_exam_id and e.teacher_id = v_teacher for update;
  if not found then raise exception '[NOT_FOUND] Examination not found.'; end if;
  if v_status = 'archived' then
    raise exception '[EXAM_ARCHIVED] Files cannot be added to an archived examination.';
  end if;
  if (select count(*) from public.academic_exam_files f where f.exam_id = p_exam_id and f.status = 'active') >= 30 then
    raise exception '[LIMIT] An examination can hold up to 30 files. Remove one first.';
  end if;

  v_file := public.academic__exam_file_check(p_exam_id, p_path, p_name);
  insert into public.academic_exam_files(exam_id, teacher_id, object_path, file_name, mime_type, size_bytes)
  values (p_exam_id, v_teacher, p_path, v_file->>'name', v_file->>'type', (v_file->>'size')::bigint)
  returning id into v_id;

  perform public.admin__log('teacher:' || v_teacher, 'exam.file.upload', p_exam_id::text || ' · ' || (v_file->>'name'));
  v_out := public.academic__exam_file_json(v_id);
  perform public.academic_exam__idempotency_save('teacher', v_teacher, p_idempotency_key, 'exam_file.register', v_request, v_out);
  return v_out;
end;
$$;

-- Points the record at a newly uploaded object. Returns { file, oldPath };
-- the caller then deletes oldPath from Storage.
create or replace function public.teacher_replace_exam_file(
  p_file_id uuid, p_path text, p_name text, p_base_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_row public.academic_exam_files;
  v_status text;
  v_file jsonb;
begin
  select * into v_row from public.academic_exam_files f
   where f.id = p_file_id and f.teacher_id = v_teacher and f.status = 'active' for update;
  if not found then raise exception '[NOT_FOUND] File not found.'; end if;
  if p_base_version is distinct from v_row.version then
    raise exception '[VERSION_CONFLICT] This file changed since you opened it. Reload and try again.';
  end if;
  select e.status into v_status from public.academic_exams e where e.id = v_row.exam_id;
  if v_status = 'archived' then
    raise exception '[EXAM_ARCHIVED] Files of an archived examination cannot be replaced.';
  end if;

  v_file := public.academic__exam_file_check(v_row.exam_id, p_path, p_name);
  update public.academic_exam_files
     set object_path = p_path, file_name = v_file->>'name', mime_type = v_file->>'type',
         size_bytes = (v_file->>'size')::bigint, version = version + 1, updated_at = now()
   where id = v_row.id;

  perform public.admin__log('teacher:' || v_teacher, 'exam.file.replace', v_row.exam_id::text || ' · ' || (v_file->>'name'));
  return jsonb_build_object('file', public.academic__exam_file_json(v_row.id), 'oldPath', v_row.object_path);
end;
$$;

-- Marks the file removed. Returns { removed, path }; the caller then deletes
-- the object from Storage. Repeating the call is harmless.
create or replace function public.teacher_remove_exam_file(p_file_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher text := public.academic__teacher_id();
  v_row public.academic_exam_files;
begin
  select * into v_row from public.academic_exam_files f
   where f.id = p_file_id and f.teacher_id = v_teacher for update;
  if not found then raise exception '[NOT_FOUND] File not found.'; end if;
  if v_row.status = 'active' then
    update public.academic_exam_files
       set status = 'removed', removed_at = now(), updated_at = now()
     where id = v_row.id;
    perform public.admin__log('teacher:' || v_teacher, 'exam.file.remove', v_row.exam_id::text || ' · ' || v_row.file_name);
  end if;
  return jsonb_build_object('removed', true, 'path', v_row.object_path);
end;
$$;

revoke all on function public.academic__exam_folder_owned(text, boolean) from public, anon;
grant execute on function public.academic__exam_folder_owned(text, boolean) to authenticated;   -- used by Storage RLS
revoke all on function public.academic__exam_file_check(uuid, text, text) from public, anon, authenticated;
revoke all on function public.academic__exam_file_json(uuid) from public, anon, authenticated;
revoke all on function public.teacher_list_exam_files(uuid) from public, anon, authenticated;
revoke all on function public.teacher_register_exam_file(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.teacher_replace_exam_file(uuid, text, text, integer) from public, anon, authenticated;
revoke all on function public.teacher_remove_exam_file(uuid) from public, anon, authenticated;
grant execute on function public.teacher_list_exam_files(uuid) to authenticated, service_role;
grant execute on function public.teacher_register_exam_file(uuid, text, text, text) to authenticated, service_role;
grant execute on function public.teacher_replace_exam_file(uuid, text, text, integer) to authenticated, service_role;
grant execute on function public.teacher_remove_exam_file(uuid) to authenticated, service_role;
