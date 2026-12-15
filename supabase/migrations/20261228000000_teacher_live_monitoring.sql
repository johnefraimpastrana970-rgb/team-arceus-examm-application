-- Teacher Portal: Live Monitoring of the teacher's OWN examinations.
-- Open examinations (published, inside their window, or with attempts still
-- running), every attempt in progress, and the latest secure-mode warnings.
-- Same conventions as before; the teacher sees only their own classes.
-- Safe to re-run.

create or replace function public.teacher_live_monitoring()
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
  return jsonb_build_object(
    'serverNow', v_now,
    'exams', coalesce((
      select jsonb_agg(z.row order by z.closes nulls last) from (
        select (case when x.document->>'deadline' ~ '^\d{4}-\d{2}-\d{2}' then (x.document->>'deadline')::timestamptz end) as closes,
               jsonb_build_object(
                 'id', x.id, 'title', x.document->>'title', 'type', x.document->>'type',
                 'classId', x.class_id, 'classLabel', a.subject_code || ' · ' || a.section,
                 'availableAt', x.document->>'availableAt', 'deadline', x.document->>'deadline',
                 'durationMinutes', x.document->'durationMinutes',
                 'enrolled', (select count(*) from public.academic_enrollments e where e.class_id = x.class_id and e.status = 'active'),
                 'started', (select count(distinct r.student_id) from public.academic_exam_attempts r where r.exam_id = x.id),
                 'inProgress', (select count(*) from public.academic_exam_attempts r where r.exam_id = x.id and r.status = 'in-progress'),
                 'submitted', (select count(distinct r.student_id) from public.academic_exam_attempts r where r.exam_id = x.id and r.status = 'submitted'),
                 'warnings', (select count(*) from public.academic_exam_integrity_events w where w.exam_id = x.id),
                 'warnings15m', (select count(*) from public.academic_exam_integrity_events w where w.exam_id = x.id and w.at > v_now - interval '15 minutes')
               ) as row
          from public.academic_exams x
          join public.academic_classes c on c.id = x.class_id
          join public.academic_assignments a on a.id = c.assignment_id
         where x.teacher_id = v_teacher and x.status = 'published'
           and (exists (select 1 from public.academic_exam_attempts r where r.exam_id = x.id and r.status = 'in-progress')
                or (x.document->>'availableAt' ~ '^\d{4}-\d{2}-\d{2}' and x.document->>'deadline' ~ '^\d{4}-\d{2}-\d{2}'
                    and (x.document->>'availableAt')::timestamptz <= v_now and (x.document->>'deadline')::timestamptz > v_now))
      ) z), '[]'::jsonb),
    'attempts', coalesce((
      select jsonb_agg(jsonb_build_object(
               'attemptId', r.id, 'examId', x.id, 'examTitle', x.document->>'title', 'classLabel', a.subject_code || ' · ' || a.section,
               'studentId', r.student_id, 'studentName', s.last_name || ', ' || s.first_name,
               'startedAt', r.started_at, 'endsAt', r.ends_at, 'overdue', r.ends_at < v_now,
               'lastSavedAt', (select max(value::timestamptz) from jsonb_each_text(r.saved_at_by_question)),
               'answered', (select count(*) from jsonb_object_keys(r.answers)),
               'questions', jsonb_array_length(public.academic_exam__questions(x.document)),
               'warnings', (select count(*) from public.academic_exam_integrity_events w where w.attempt_id = r.id),
               'lastWarning', (select w.kind from public.academic_exam_integrity_events w where w.attempt_id = r.id order by w.at desc limit 1)
             ) order by r.ends_at)
        from public.academic_exam_attempts r
        join public.academic_exams x on x.id = r.exam_id and x.teacher_id = v_teacher
        join public.academic_classes c on c.id = x.class_id
        join public.academic_assignments a on a.id = c.assignment_id
        join public.student_masterlist s on s.student_id = r.student_id
       where r.status = 'in-progress'), '[]'::jsonb),
    'recentWarnings', coalesce((
      select jsonb_agg(jsonb_build_object(
               'at', w.at, 'kind', w.kind, 'examTitle', x.document->>'title',
               'studentId', w.student_id, 'studentName', s.last_name || ', ' || s.first_name
             ) order by w.at desc)
        from (select * from public.academic_exam_integrity_events w0
               where w0.at > v_now - interval '30 minutes'
                 and exists (select 1 from public.academic_exams x0 where x0.id = w0.exam_id and x0.teacher_id = v_teacher)
               order by w0.at desc limit 50) w
        join public.academic_exams x on x.id = w.exam_id
        join public.student_masterlist s on s.student_id = w.student_id), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.teacher_live_monitoring() from public, anon, authenticated;
grant execute on function public.teacher_live_monitoring() to authenticated, service_role;
