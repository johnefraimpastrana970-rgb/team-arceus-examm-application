-- Central Management: the remaining modules, on live data.
--
--   Administrative Roles      admin_list_admins, admin_add_admin, admin_set_admin_active
--   Class Management          admin_list_classes
--   Examination Control       admin_list_exams
--   Live Monitoring           admin_live_monitoring
--   Security Center           admin_security_overview
--   Error & Incident Center   admin_list_incidents
--   System Health             admin_system_health
--   Reports & Analytics       admin_reports
--   (Backup & Recovery and System Configuration use these lists and the
--    existing exports; they need no new database function.)
--
-- Every function: Super Admin only (admin__me), security definer,
-- search_path ''. Reads are read-only; the two role changes are guarded
-- (never yourself, never the last active Super Admin) and logged.
-- No new tables. Safe to re-run.

-- ---- Administrative Roles ------------------------------------------------------

create or replace function public.admin_list_admins()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
begin
  -- Same fields as 20261207120000 (the header's Super Admins dialog uses
  -- them), plus when the account was added and last signed in.
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'adminId', a.email,
      'email', a.email,
      'active', a.active,
      'passwordSet', coalesce(length(u.encrypted_password) > 0, false),
      'passwordSetAt', u.updated_at,
      'isMe', a.email = v_me,
      'createdAt', a.created_at,
      'lastSignInAt', (select max(x.at) from public.admin_activity x where x.actor = a.email and x.action = 'auth.sign-in')
    ) order by a.active desc, a.email)
      from public.super_admins a
      left join auth.users u on lower(u.email) = a.email), '[]'::jsonb);
end;
$$;

create or replace function public.admin_add_admin(p_email text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_row public.super_admins;
begin
  if v_email !~ '^[a-z0-9]([a-z0-9._+-]*[a-z0-9])?@(gmail\.com|icct\.edu\.ph)$' then
    raise exception '[VALIDATION] Enter a valid @gmail.com or @icct.edu.ph address.';
  end if;
  select * into v_row from public.super_admins where email = v_email;
  if found and v_row.active then raise exception '[VALIDATION] This address is already an active Super Admin.'; end if;
  if found then raise exception '[VALIDATION] This address is already listed but turned off. Turn it on instead.'; end if;
  insert into public.super_admins(email, active) values (v_email, true);
  perform public.admin__log(v_me, 'admin.added', v_email);
  return jsonb_build_object('email', v_email, 'active', true);
end;
$$;

create or replace function public.admin_set_admin_active(p_email text, p_active boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_row public.super_admins;
begin
  if p_active is null then raise exception '[VALIDATION] Choose on or off.'; end if;
  perform pg_advisory_xact_lock(hashtext('super_admins'));
  select * into v_row from public.super_admins where email = v_email for update;
  if not found then raise exception '[NOT_FOUND] This Super Admin was not found.'; end if;
  if v_row.active = p_active then raise exception '[VALIDATION] Nothing to change.'; end if;
  if not p_active then
    if v_email = v_me then raise exception '[VALIDATION] You cannot turn off your own access.'; end if;
    if (select count(*) from public.super_admins where active and email <> v_email) < 1 then
      raise exception '[VALIDATION] At least one Super Admin must stay active.';
    end if;
  end if;
  update public.super_admins set active = p_active where email = v_email;
  perform public.admin__log(v_me, case when p_active then 'admin.enabled' else 'admin.disabled' end, v_email);
  return jsonb_build_object('email', v_email, 'active', p_active);
end;
$$;

-- ---- Class Management (read-only) ---------------------------------------------------

create or replace function public.admin_list_classes(p_q text, p_status text, p_page integer, p_page_size integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_q text := lower(btrim(coalesce(p_q, '')));
  v_status text := coalesce(nullif(btrim(p_status), ''), '');
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_size integer := least(greatest(coalesce(p_page_size, 25), 1), 100);
  v_total integer;
  v_items jsonb;
begin
  if v_status not in ('', 'active', 'closed') then raise exception '[VALIDATION] Unknown class status.'; end if;
  if length(v_q) > 100 then raise exception '[VALIDATION] The search can be at most 100 characters.'; end if;
  with f as (
    select c.id, c.status, c.created_at, a.subject_code, a.subject_name, a.section, a.program, a.year_level,
           a.academic_year, a.semester, a.teacher_id, concat_ws(' ', nullif(t.honorific, ''), t.first_name, t.last_name) as teacher_name
      from public.academic_classes c
      join public.academic_assignments a on a.id = c.assignment_id
      join public.teacher_masterlist t on t.employee_id = a.teacher_id
     where (v_status = '' or c.status = v_status)
       and (v_q = '' or position(v_q in lower(concat_ws(' ', a.subject_code, a.subject_name, a.section, a.program,
                                                      a.teacher_id, t.first_name, t.last_name))) > 0)
  )
  select count(*)::integer,
         coalesce((select jsonb_agg(jsonb_build_object(
             'classId', p.id, 'status', p.status, 'createdAt', p.created_at,
             'subjectCode', p.subject_code, 'subjectName', p.subject_name, 'section', p.section,
             'program', p.program, 'yearLevel', p.year_level, 'academicYear', p.academic_year, 'semester', p.semester,
             'teacherId', p.teacher_id, 'teacherName', p.teacher_name,
             'students', (select count(*) from public.academic_enrollments e where e.class_id = p.id and e.status = 'active'),
             'exams', (select count(*) from public.academic_exams x where x.class_id = p.id and x.status <> 'archived'),
             'codeActive', exists (select 1 from public.academic_class_codes k where k.class_id = p.id and k.active)
           ) order by p.subject_code, p.section)
           from (select * from f order by f.subject_code, f.section offset (v_page - 1) * v_size limit v_size) p), '[]'::jsonb)
    into v_total, v_items
    from f;
  return jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page,
                            'pages', greatest(1, ceil(v_total::numeric / v_size)::integer));
end;
$$;

-- ---- Examination Control (read-only) -------------------------------------------------

create or replace function public.admin_list_exams(p_q text, p_status text, p_page integer, p_page_size integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_q text := lower(btrim(coalesce(p_q, '')));
  v_status text := coalesce(nullif(btrim(p_status), ''), '');
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_size integer := least(greatest(coalesce(p_page_size, 25), 1), 100);
  v_now timestamptz := clock_timestamp();
  v_total integer;
  v_items jsonb;
begin
  if v_status not in ('', 'open', 'draft', 'approved', 'published', 'archived') then raise exception '[VALIDATION] Unknown examination status.'; end if;
  if length(v_q) > 100 then raise exception '[VALIDATION] The search can be at most 100 characters.'; end if;
  with f as (
    select x.id, x.status, x.document, x.updated_at, x.results_released_at,
           a.subject_code, a.section, x.teacher_id, concat_ws(' ', nullif(t.honorific, ''), t.first_name, t.last_name) as teacher_name,
           case when x.document->>'availableAt' ~ '^\d{4}-\d{2}-\d{2}' then (x.document->>'availableAt')::timestamptz end as opens,
           case when x.document->>'deadline' ~ '^\d{4}-\d{2}-\d{2}' then (x.document->>'deadline')::timestamptz end as closes
      from public.academic_exams x
      join public.academic_classes c on c.id = x.class_id
      join public.academic_assignments a on a.id = c.assignment_id
      join public.teacher_masterlist t on t.employee_id = x.teacher_id
     where (v_q = '' or position(v_q in lower(concat_ws(' ', x.document->>'title', x.document->>'type', a.subject_code,
                                                      a.section, x.teacher_id, t.first_name, t.last_name))) > 0)
  ), g as (
    select f.* from f
     where v_status = '' or (v_status = 'open' and f.status = 'published' and f.opens <= v_now and f.closes > v_now)
        or (v_status = 'draft' and f.status in ('draft', 'returned', 'pending')) or f.status = v_status
  )
  select count(*)::integer,
         coalesce((select jsonb_agg(jsonb_build_object(
             'id', p.id, 'title', p.document->>'title', 'type', p.document->>'type', 'status', p.status,
             'classLabel', p.subject_code || ' · ' || p.section, 'teacherId', p.teacher_id, 'teacherName', p.teacher_name,
             'availableAt', p.opens, 'deadline', p.closes, 'durationMinutes', p.document->'durationMinutes',
             'questionCount', jsonb_array_length(public.academic_exam__questions(p.document)),
             'open', p.status = 'published' and p.opens <= v_now and p.closes > v_now,
             'inProgress', (select count(*) from public.academic_exam_attempts r where r.exam_id = p.id and r.status = 'in-progress'),
             'submitted', (select count(*) from public.academic_exam_attempts r where r.exam_id = p.id and r.status = 'submitted'),
             'warnings', (select count(*) from public.academic_exam_integrity_events w where w.exam_id = p.id),
             'resultsReleased', p.results_released_at is not null, 'updatedAt', p.updated_at
           ) order by p.opens desc nulls last, p.updated_at desc)
           from (select * from g order by g.opens desc nulls last, g.updated_at desc offset (v_page - 1) * v_size limit v_size) p), '[]'::jsonb)
    into v_total, v_items
    from g;
  return jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page,
                            'pages', greatest(1, ceil(v_total::numeric / v_size)::integer));
end;
$$;

-- ---- Live Monitoring ------------------------------------------------------------------

create or replace function public.admin_live_monitoring()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_now timestamptz := clock_timestamp();
begin
  return jsonb_build_object(
    'serverNow', v_now,
    'exams', coalesce((
      select jsonb_agg(z.row order by z.closes) from (
        select (case when x.document->>'deadline' ~ '^\d{4}-\d{2}-\d{2}' then (x.document->>'deadline')::timestamptz end) as closes,
               jsonb_build_object(
                 'id', x.id, 'title', x.document->>'title', 'type', x.document->>'type',
                 'classLabel', a.subject_code || ' · ' || a.section,
                 'teacherName', concat_ws(' ', nullif(t.honorific, ''), t.first_name, t.last_name),
                 'availableAt', x.document->>'availableAt', 'deadline', x.document->>'deadline',
                 'enrolled', (select count(*) from public.academic_enrollments e where e.class_id = x.class_id and e.status = 'active'),
                 'inProgress', (select count(*) from public.academic_exam_attempts r where r.exam_id = x.id and r.status = 'in-progress'),
                 'submitted', (select count(*) from public.academic_exam_attempts r where r.exam_id = x.id and r.status = 'submitted'),
                 'warnings', (select count(*) from public.academic_exam_integrity_events w where w.exam_id = x.id),
                 'warnings15m', (select count(*) from public.academic_exam_integrity_events w where w.exam_id = x.id and w.at > v_now - interval '15 minutes')
               ) as row
          from public.academic_exams x
          join public.academic_classes c on c.id = x.class_id
          join public.academic_assignments a on a.id = c.assignment_id
          join public.teacher_masterlist t on t.employee_id = x.teacher_id
         where x.status = 'published'
           and (exists (select 1 from public.academic_exam_attempts r where r.exam_id = x.id and r.status = 'in-progress')
                or (x.document->>'availableAt' ~ '^\d{4}-\d{2}-\d{2}' and x.document->>'deadline' ~ '^\d{4}-\d{2}-\d{2}'
                    and (x.document->>'availableAt')::timestamptz <= v_now and (x.document->>'deadline')::timestamptz > v_now))
      ) z), '[]'::jsonb),
    'attempts', coalesce((
      select jsonb_agg(jsonb_build_object(
               'attemptId', r.id, 'examTitle', x.document->>'title', 'classLabel', a.subject_code || ' · ' || a.section,
               'studentId', r.student_id, 'studentName', s.last_name || ', ' || s.first_name,
               'startedAt', r.started_at, 'endsAt', r.ends_at, 'overdue', r.ends_at < v_now,
               'lastSavedAt', (select max(value::timestamptz) from jsonb_each_text(r.saved_at_by_question)),
               'answered', (select count(*) from jsonb_object_keys(r.answers)),
               'warnings', (select count(*) from public.academic_exam_integrity_events w where w.attempt_id = r.id)
             ) order by r.ends_at)
        from (select * from public.academic_exam_attempts where status = 'in-progress' order by ends_at limit 300) r
        join public.academic_exams x on x.id = r.exam_id
        join public.academic_classes c on c.id = x.class_id
        join public.academic_assignments a on a.id = c.assignment_id
        join public.student_masterlist s on s.student_id = r.student_id), '[]'::jsonb)
  );
end;
$$;

-- ---- Security Center ----------------------------------------------------------------

create or replace function public.admin_security_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_now timestamptz := clock_timestamp();
begin
  return jsonb_build_object(
    'serverNow', v_now,
    'signIns24h', (select coalesce(jsonb_object_agg(z.portal, z.row), '{}'::jsonb) from (
        select ch.portal, jsonb_build_object(
                 'started', count(*),
                 'completed', count(*) filter (where ch.status = 'completed'),
                 'wrongCodes', coalesce(sum(ch.attempts) filter (where ch.status <> 'completed'), 0),
                 'unknownIds', count(*) filter (where ch.identity_id is null)) as row
          from public.auth_challenges ch
         where ch.created_at > v_now - interval '24 hours'
         group by ch.portal) z),
    'rateLimitedNow', (select count(*) from public.auth_start_limits l
                        where l.request_count > 5 and l.window_started_at > v_now - interval '15 minutes'),
    'adminSignIns7d', (select count(*) from public.admin_activity x where x.action = 'auth.sign-in' and x.at > v_now - interval '7 days'),
    'adminFailures7d', (select count(*) from public.admin_activity x where x.result <> 'success' and x.at > v_now - interval '7 days'),
    'warnings7d', (select coalesce(jsonb_object_agg(z.kind, z.n), '{}'::jsonb) from (
        select w.kind, count(*) as n from public.academic_exam_integrity_events w
         where w.at > v_now - interval '7 days' group by w.kind) z),
    'topWarnings', coalesce((select jsonb_agg(z.row order by z.n desc) from (
        select count(*) as n, jsonb_build_object(
                 'studentId', w.student_id, 'studentName', s.last_name || ', ' || s.first_name,
                 'examTitle', x.document->>'title', 'warnings', count(*), 'lastAt', max(w.at)) as row
          from public.academic_exam_integrity_events w
          join public.student_masterlist s on s.student_id = w.student_id
          join public.academic_exams x on x.id = w.exam_id
         where w.at > v_now - interval '30 days'
         group by w.student_id, s.last_name, s.first_name, x.id, x.document
         order by count(*) desc
         limit 15) z), '[]'::jsonb),
    'accounts', jsonb_build_object(
      'superAdminsActive', (select count(*) from public.super_admins where active),
      'teachersNotActive', (select count(*) from public.teacher_masterlist where status <> 'active'),
      'studentsNotEnrolled', (select count(*) from public.student_masterlist where status <> 'enrolled'),
      'identitiesOff', (select count(*) from public.portal_identities where not active),
      'identitiesNeverSignedIn', (select count(*) from public.portal_identities where active and auth_user_id is null))
  );
end;
$$;

-- ---- Error & Incident Center ----------------------------------------------------------

create or replace function public.admin_list_incidents(p_days integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_days integer := least(greatest(coalesce(p_days, 30), 1), 365);
  v_since timestamptz := clock_timestamp() - make_interval(days => v_days);
begin
  return jsonb_build_object('days', v_days, 'items', coalesce((
    select jsonb_agg(i.row order by i.at desc) from (
      select r.attempted_at as at, jsonb_build_object('at', r.attempted_at, 'source', 'Class provisioning', 'severity', 'high',
               'title', 'A class could not be created', 'detail', a.subject_code || ' · ' || a.section || ' (' || coalesce(r.error_code, 'error') || ')') as row
        from public.class_provisioning_runs r join public.academic_assignments a on a.id = r.assignment_id
       where r.status = 'failed' and r.attempted_at > v_since
      union all
      select b.created_at, jsonb_build_object('at', b.created_at, 'source', 'Masterlist import', 'severity', case when b.status = 'failed' then 'high' else 'medium' end,
               'title', case when b.status = 'failed' then 'Import failed' else 'Import only partly completed' end,
               'detail', b.kind || ' · ' || b.file_name)
        from public.masterlist_import_batches b
       where b.status in ('failed', 'partially_completed') and b.created_at > v_since
      union all
      select u.uploaded_at, jsonb_build_object('at', u.uploaded_at, 'source', 'Teacher load out upload', 'severity', 'low',
               'title', u.rejected || ' row(s) rejected', 'detail', u.teacher_id || ' · ' || u.file_name)
        from public.academic_load_uploads u where u.rejected > 0 and u.uploaded_at > v_since
      union all
      select u.uploaded_at, jsonb_build_object('at', u.uploaded_at, 'source', 'Teacher class access upload', 'severity', 'low',
               'title', u.rejected || ' row(s) rejected', 'detail', u.teacher_id || ' · ' || u.file_name)
        from public.academic_access_uploads u where u.rejected > 0 and u.uploaded_at > v_since
      union all
      select x.at, jsonb_build_object('at', x.at, 'source', 'Central Management', 'severity', 'medium',
               'title', 'Action not completed: ' || x.action, 'detail', x.result || case when x.target <> '' then ' · ' || x.target else '' end)
        from public.admin_activity x where x.result <> 'success' and x.at > v_since
      union all
      select r.ends_at, jsonb_build_object('at', r.ends_at, 'source', 'Examinations', 'severity', 'high',
               'title', 'An attempt was not closed after its time ended', 'detail', (select e.document->>'title' from public.academic_exams e where e.id = r.exam_id) || ' · ' || r.student_id)
        from public.academic_exam_attempts r
       where r.status = 'in-progress' and r.ends_at < clock_timestamp() - interval '10 minutes'
      order by 1 desc
      limit 300
    ) i), '[]'::jsonb));
end;
$$;

-- ---- System Health ---------------------------------------------------------------------

create or replace function public.admin_system_health()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_migration text;
  v_buckets jsonb := '[]'::jsonb;
begin
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute 'select max(version)::text from supabase_migrations.schema_migrations' into v_migration;
  end if;
  if to_regclass('storage.buckets') is not null then
    execute $q$
      select coalesce(jsonb_agg(jsonb_build_object(
               'name', b.id, 'public', b.public, 'limitBytes', b.file_size_limit,
               'files', (select count(*) from storage.objects o where o.bucket_id = b.id),
               'bytes', (select coalesce(sum(case when (o.metadata->>'size') ~ '^[0-9]{1,15}$' then (o.metadata->>'size')::bigint else 0 end), 0)
                           from storage.objects o where o.bucket_id = b.id)
             ) order by b.id), '[]'::jsonb)
        from storage.buckets b$q$ into v_buckets;
  end if;
  return jsonb_build_object(
    'serverNow', clock_timestamp(),
    'postgres', current_setting('server_version'),
    'latestMigration', v_migration,
    'counts', jsonb_build_object(
      'students', (select count(*) from public.student_masterlist),
      'teachers', (select count(*) from public.teacher_masterlist),
      'classes', (select count(*) from public.academic_classes where status = 'active'),
      'enrollments', (select count(*) from public.academic_enrollments where status = 'active'),
      'exams', (select count(*) from public.academic_exams where status <> 'archived'),
      'attemptsInProgress', (select count(*) from public.academic_exam_attempts where status = 'in-progress'),
      'announcements', (select count(*) from public.academic_announcements where status in ('published', 'scheduled'))),
    'buckets', v_buckets,
    'checks', jsonb_build_array(
      jsonb_build_object('name', 'Attempts closed on time', 'problems',
        (select count(*) from public.academic_exam_attempts where status = 'in-progress' and ends_at < clock_timestamp() - interval '10 minutes')),
      jsonb_build_object('name', 'Class provisioning (last 7 days)', 'problems',
        (select count(*) from public.class_provisioning_runs where status = 'failed' and attempted_at > clock_timestamp() - interval '7 days')),
      jsonb_build_object('name', 'Active assignments without a class', 'problems',
        (select count(*) from public.academic_assignments a where a.status = 'active'
            and not exists (select 1 from public.academic_classes c where c.assignment_id = a.id))),
      jsonb_build_object('name', 'Active Super Admins', 'problems',
        case when (select count(*) from public.super_admins where active) = 0 then 1 else 0 end))
  );
end;
$$;

-- ---- Reports & Analytics -----------------------------------------------------------------

create or replace function public.admin_reports()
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
    'totals', jsonb_build_object(
      'studentsEnrolled', (select count(*) from public.student_masterlist where status = 'enrolled'),
      'teachersActive', (select count(*) from public.teacher_masterlist where status = 'active'),
      'classesActive', (select count(*) from public.academic_classes where status = 'active'),
      'examsPosted', (select count(*) from public.academic_exams where status = 'published'),
      'submissions', (select count(*) from public.academic_exam_attempts where status = 'submitted'),
      'warnings', (select count(*) from public.academic_exam_integrity_events)),
    'byProgram', coalesce((select jsonb_agg(jsonb_build_object('program', z.program, 'students', z.n) order by z.n desc, z.program)
        from (select program, count(*) as n from public.student_masterlist where status = 'enrolled' group by program) z), '[]'::jsonb),
    'examStatus', coalesce((select jsonb_object_agg(z.status, z.n)
        from (select status, count(*) as n from public.academic_exams group by status) z), '{}'::jsonb),
    'bySubject', coalesce((select jsonb_agg(z.row order by z.code) from (
        select a.subject_code as code, jsonb_build_object(
                 'subjectCode', a.subject_code, 'subjectName', max(a.subject_name),
                 'classes', count(distinct c.id),
                 'exams', (select count(*) from public.academic_exams x join public.academic_classes c2 on c2.id = x.class_id
                             join public.academic_assignments a2 on a2.id = c2.assignment_id
                            where a2.subject_code = a.subject_code and x.status in ('published', 'archived')),
                 'submissions', (select count(*) from public.academic_exam_attempts r join public.academic_exams x on x.id = r.exam_id
                                   join public.academic_classes c2 on c2.id = x.class_id join public.academic_assignments a2 on a2.id = c2.assignment_id
                                  where a2.subject_code = a.subject_code and r.status = 'submitted'),
                 'averagePercent', (select round(avg(s.pct), 1) from (
                     select 100 * ((public.academic_exam__score(x.document, r.auto_scores, r.manual_scores))->>'score')::numeric
                              / nullif((select sum(case when coalesce(q.value->>'points', '') ~ '^[0-9]{1,4}([.][0-9]{1,2})?$'
                                                        then (q.value->>'points')::numeric else 0 end)
                                          from jsonb_array_elements(public.academic_exam__questions(x.document)) q(value)), 0) as pct
                       from public.academic_exam_attempts r join public.academic_exams x on x.id = r.exam_id
                       join public.academic_classes c2 on c2.id = x.class_id join public.academic_assignments a2 on a2.id = c2.assignment_id
                      where a2.subject_code = a.subject_code and r.status = 'submitted' and r.grade_status = 'final') s)
               ) as row
          from public.academic_classes c join public.academic_assignments a on a.id = c.assignment_id
         where c.status = 'active'
         group by a.subject_code) z), '[]'::jsonb),
    'submissionsByMonth', coalesce((select jsonb_agg(jsonb_build_object('month', z.m, 'submissions', z.n) order by z.m)
        from (select to_char(date_trunc('month', submitted_at), 'YYYY-MM') as m, count(*) as n
                from public.academic_exam_attempts where status = 'submitted' and submitted_at > clock_timestamp() - interval '12 months'
               group by 1) z), '[]'::jsonb)
  );
end;
$$;

-- ---- grants ------------------------------------------------------------------------------

revoke all on function public.admin_list_admins() from public, anon, authenticated;
revoke all on function public.admin_add_admin(text) from public, anon, authenticated;
revoke all on function public.admin_set_admin_active(text, boolean) from public, anon, authenticated;
revoke all on function public.admin_list_classes(text, text, integer, integer) from public, anon, authenticated;
revoke all on function public.admin_list_exams(text, text, integer, integer) from public, anon, authenticated;
revoke all on function public.admin_live_monitoring() from public, anon, authenticated;
revoke all on function public.admin_security_overview() from public, anon, authenticated;
revoke all on function public.admin_list_incidents(integer) from public, anon, authenticated;
revoke all on function public.admin_system_health() from public, anon, authenticated;
revoke all on function public.admin_reports() from public, anon, authenticated;

grant execute on function public.admin_list_admins() to authenticated, service_role;
grant execute on function public.admin_add_admin(text) to authenticated, service_role;
grant execute on function public.admin_set_admin_active(text, boolean) to authenticated, service_role;
grant execute on function public.admin_list_classes(text, text, integer, integer) to authenticated, service_role;
grant execute on function public.admin_list_exams(text, text, integer, integer) to authenticated, service_role;
grant execute on function public.admin_live_monitoring() to authenticated, service_role;
grant execute on function public.admin_security_overview() to authenticated, service_role;
grant execute on function public.admin_list_incidents(integer) to authenticated, service_role;
grant execute on function public.admin_system_health() to authenticated, service_role;
grant execute on function public.admin_reports() to authenticated, service_role;
