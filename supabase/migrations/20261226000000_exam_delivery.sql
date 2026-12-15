-- Examination delivery to students: finish what the exam editor promises.
--
-- 1. "Shuffle question order" / "Shuffle answer choices" (exam settings) are
--    applied, per attempt: each student gets their own stable order (seeded
--    by the attempt id, so a reload never reshuffles). Questions are shuffled
--    inside their part; parts keep the teacher's order. Grading uses
--    question / choice ids, so it is unaffected.
-- 2. The question's picture (PNG / JPEG added in the editor) reaches the
--    student as an image block, with its description. Anything else
--    (SVG, remote URLs, oversized data) is never sent.
-- 3. Each question carries its part title ("Part I") for the student.
-- 4. The expected unit of a Math solution question is part of the answer
--    key: it is sent only when the teacher ticked "Tell students the
--    expected unit".
-- Same conventions as before; helpers stay private. Safe to re-run.

create or replace function public.academic_exam__student_questions(p_document jsonb, p_seed text)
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
  v_options jsonb;
  v_img text;
  v_shuffle_q boolean := p_seed is not null and (p_document #> '{settings,shuffleQuestions}') = 'true'::jsonb;
  v_shuffle_c boolean := p_seed is not null and (p_document #> '{settings,shuffleChoices}') = 'true'::jsonb;
begin
  for v_question in
    select q.question || jsonb_build_object('sectionTitle', coalesce(s.section->>'title', ''))
      from jsonb_array_elements(case when jsonb_typeof(p_document->'sections') = 'array'
                                     then p_document->'sections' else '[]'::jsonb end)
           with ordinality as s(section, section_index)
     cross join lateral jsonb_array_elements(case when jsonb_typeof(s.section->'questions') = 'array'
                                                  then s.section->'questions' else '[]'::jsonb end)
           with ordinality as q(question, question_index)
     where jsonb_typeof(q.question) = 'object'
     order by s.section_index,
              case when v_shuffle_q then md5(p_seed || ':q:' || coalesce(q.question->>'id', '')) end,
              q.question_index
  loop
    v_type := case when v_question->>'type' = 'math' then 'equation' else v_question->>'type' end;
    v_prompt := jsonb_build_array(jsonb_build_object('t', 'text', 'v', coalesce(v_question->>'prompt', '')));
    v_img := v_question #>> '{image,dataUrl}';
    if v_img is not null and length(v_img) <= 700000
       and v_img ~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$' then
      v_prompt := v_prompt || jsonb_build_array(jsonb_build_object(
        't', 'image', 'src', v_img, 'alt', left(coalesce(v_question #>> '{image,alt}', ''), 200)));
    end if;
    v_safe := jsonb_build_object(
      'id', v_question->'id',
      'type', v_type,
      'points', v_question->'points',
      'prompt', v_prompt,
      'section', v_question->>'sectionTitle'
    );
    if jsonb_typeof(v_question->'options') = 'array' then
      select coalesce(jsonb_agg(jsonb_build_object('id', o.value->'id', 'label', o.value->'label')
                                order by case when v_shuffle_c then md5(p_seed || ':o:' || coalesce(v_question->>'id', '') || ':' || coalesce(o.value->>'id', '')) end,
                                         o.ordinality), '[]'::jsonb)
        into v_options
        from jsonb_array_elements(v_question->'options') with ordinality as o(value, ordinality)
       where jsonb_typeof(o.value) = 'object';
      v_safe := v_safe || jsonb_build_object('options', v_options);
    end if;
    if v_question->>'type' = 'enumeration' then
      v_safe := v_safe || jsonb_build_object('count', coalesce(v_question#>'{answer,count}', '1'::jsonb));
    end if;
    if v_question->>'type' = 'math' and (v_question #> '{answer,showUnit}') = 'true'::jsonb then
      v_safe := v_safe || jsonb_build_object('answerUnit', coalesce(v_question#>>'{answer,unit}', ''));
    end if;
    v_result := v_result || jsonb_build_array(v_safe);
  end loop;
  return v_result;
end;
$$;

-- The one-argument form (exam overview: counts, points, question types)
-- keeps the teacher's order.
create or replace function public.academic_exam__student_questions(p_document jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select public.academic_exam__student_questions(p_document, null::text);
$$;

-- Same as 20261215000000 except the questions are delivered for THIS attempt.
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
    'questions', public.academic_exam__student_questions(v_exam.document, v_attempt.id::text),
    'answers', v_attempt.answers, 'flags', v_attempt.flags, 'versions', v_attempt.versions,
    'revision', v_attempt.revision,
    'savedAt', (select max(value::timestamptz) from jsonb_each_text(v_attempt.saved_at_by_question)),
    'demo', false
  );
end;
$$;

revoke all on function public.academic_exam__student_questions(jsonb, text) from public, anon, authenticated;
revoke all on function public.academic_exam__student_questions(jsonb) from public, anon, authenticated;
revoke all on function public.academic_exam__attempt_view(uuid, text) from public, anon, authenticated;
