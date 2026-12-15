-- Load out upload: overlapping meetings for the same teacher.
--
-- A teacher's official load out can place an ONLINE class (e.g. ZOOM) at the
-- same time as a class in a room. Such overlaps are now allowed. Still
-- refused: two meetings of the same class at once, two in-room classes of
-- the same teacher at once, and a room already used by another class.
-- Redefines academic__schedule_conflicts and teacher_import_load only;
-- no table or data changes.

create or replace function public.academic__schedule_conflicts(
  p_teacher text, p_class_id uuid, p_days smallint[], p_start time, p_end time,
  p_mode text, p_location text, p_exclude uuid[]
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'reason', case when a.teacher_id = p_teacher
                     then case when s.class_id = p_class_id then 'same class' else 'you teach another class in a room then' end
                     else 'room already in use' end,
      'classLabel', a.subject_code || ' · ' || a.section,
      'text', public.academic__schedule_text(s.days, s.start_time, s.end_time),
      'location', s.location
    ) order by a.subject_code, a.section), '[]'::jsonb)
    from public.academic_class_schedules s
    join public.academic_classes c on c.id = s.class_id and c.status = 'active'
    join public.academic_assignments a on a.id = c.assignment_id and a.status = 'active'
   where s.status = 'active'
     and not (s.id = any(coalesce(p_exclude, '{}'::uuid[])))
     and s.days && p_days
     and s.start_time < p_end and p_start < s.end_time
     and ((a.teacher_id = p_teacher
           and (s.class_id is not distinct from p_class_id or (p_mode = 'room' and s.mode = 'room')))
          or (p_mode = 'room' and s.mode = 'room'
              and btrim(coalesce(p_location, '')) <> ''
              and lower(btrim(p_location)) not in ('tba', 'tbd', 'to be announced', 'n/a', 'na', 'none', '-')
              and lower(btrim(s.location)) = lower(btrim(p_location))));
$$;
create or replace function public.teacher_import_load(
  p_rows jsonb, p_apply boolean default false, p_idempotency_key text default null, p_file_name text default ''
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
  v_src jsonb;
  v_line integer;
  v_row jsonb;
  v_errs jsonb;
  v_has_sched boolean;
  v_sched jsonb;
  v_days smallint[];
  v_start time;
  v_end time;
  v_yl smallint;
  v_key text;
  v_a public.academic_assignments;
  v_found boolean;
  v_class_id uuid;
  v_class_status text;
  v_class_action text;
  v_sched_action text;
  v_planned jsonb := '[]'::jsonb;
  v_p jsonb;
  v_dup boolean;
  v_file_conf jsonb;
  v_conf jsonb;
  v_created_keys text[] := array[]::text[];
  v_restored_keys text[] := array[]::text[];
  v_new_ids uuid[] := array[]::uuid[];
  v_assignment_id uuid;
  v_sid uuid;
  v_out jsonb := '[]'::jsonb;
  v_n_created integer := 0;
  v_n_restored integer := 0;
  v_n_sched integer := 0;
  v_n_rejected integer := 0;
  v_result jsonb;
begin
  v_actor := 'teacher:' || v_teacher;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception '[VALIDATION] The load out has no rows.';
  end if;
  if jsonb_array_length(p_rows) > 500 then
    raise exception '[VALIDATION] Upload at most 500 rows at a time.';
  end if;
  v_request := jsonb_build_object('rows', p_rows, 'fileName', coalesce(p_file_name, ''));
  if p_apply then
    v_replay := public.academic_exam__idempotency_get('teacher', v_teacher, p_idempotency_key, 'importLoad', v_request);
    if v_replay is not null then return v_replay; end if;
  end if;
  -- Same lock as schedule saves: conflict checks see a stable picture.
  perform pg_advisory_xact_lock(hashtext('academic-schedules'), 0);

  for v_item in select value, ordinality from jsonb_array_elements(p_rows) with ordinality
  loop
    v_src := case when jsonb_typeof(v_item.value) = 'object' then v_item.value else '{}'::jsonb end;
    v_line := case when coalesce(v_src->>'line', '') ~ '^[0-9]{1,7}$' then (v_src->>'line')::integer
                   else v_item.ordinality::integer + 1 end;
    v_row := public.academic__validate_assignment(v_src || jsonb_build_object('teacherId', v_teacher), v_line);
    v_errs := v_row->'errors';
    v_has_sched := (jsonb_typeof(v_src->'days') = 'array' and jsonb_array_length(v_src->'days') > 0)
                   or btrim(coalesce(v_src->>'start', '')) <> '' or btrim(coalesce(v_src->>'end', '')) <> '';
    v_sched := null; v_days := null; v_start := null; v_end := null;
    v_class_id := null; v_class_status := null; v_class_action := null; v_key := null;
    v_sched_action := case when v_has_sched then null else 'none' end;

    if v_has_sched then
      v_sched := public.academic__check_schedule(v_src);
      select v_errs || coalesce(jsonb_agg(i->'message'), '[]'::jsonb) into v_errs
        from jsonb_array_elements(v_sched->'issues') as i;
      if jsonb_array_length(v_sched->'issues') = 0 then
        v_days := array(select x::smallint from jsonb_array_elements_text(v_sched->'days') as x);
        v_start := (v_sched->>'start')::time;
        v_end := (v_sched->>'end')::time;
      end if;
    end if;

    -- The class
    if jsonb_array_length(v_errs) = 0 then
      v_yl := (v_row->>'yearLevel')::smallint;
      v_key := concat_ws(chr(31), v_row->>'subjectCode', lower(v_row->>'program'), v_yl::text,
                         public.academic__section_key(v_row->>'section', v_yl), v_row->>'academicYear', v_row->>'semester');
      select a.* into v_a
        from public.academic_assignments a
       where a.teacher_id = v_teacher
         and upper(btrim(a.subject_code)) = v_row->>'subjectCode'
         and lower(btrim(a.program)) = lower(v_row->>'program')
         and a.year_level = v_yl
         and public.academic__section_key(a.section, a.year_level) = public.academic__section_key(v_row->>'section', v_yl)
         and a.academic_year = v_row->>'academicYear'
         and a.semester = v_row->>'semester';
      v_found := found;
      if v_found then
        select c.id, c.status into v_class_id, v_class_status from public.academic_classes c where c.assignment_id = v_a.id;
        if v_a.status = 'active' and v_class_status = 'active' then
          v_class_action := case when v_key = any(v_created_keys) or v_key = any(v_restored_keys) then 'added-earlier' else 'existing' end;
        elsif v_key = any(v_restored_keys) then
          v_class_action := 'added-earlier';
        elsif v_a.status = 'revoked' and v_a.source = 'teacher-load' and v_a.updated_by = v_actor and v_class_id is not null then
          v_class_action := 'restore';
        elsif v_a.status in ('pending', 'approved') then
          v_errs := v_errs || jsonb_build_array('The Super Admin already assigned you this class; it is waiting for activation.');
        else
          v_errs := v_errs || jsonb_build_array('This class was revoked by the Super Admin. Ask them to restore it.');
        end if;
      elsif v_key = any(v_created_keys) then
        v_class_action := 'added-earlier';
      else
        v_class_action := 'create';
      end if;
    end if;

    -- The meeting
    if v_has_sched and jsonb_array_length(v_errs) = 0 then
      if v_class_id is not null and exists (
        select 1 from public.academic_class_schedules s
         where s.class_id = v_class_id and s.status = 'active' and not (s.id = any(v_new_ids))
           and s.days = v_days and s.start_time = v_start and s.end_time = v_end) then
        v_sched_action := 'same';
      else
        v_dup := false;
        v_file_conf := '[]'::jsonb;
        for v_p in select value from jsonb_array_elements(v_planned)
        loop
          if (v_p->>'start')::time < v_end and v_start < (v_p->>'end')::time
             and array(select x::smallint from jsonb_array_elements_text(v_p->'days') as x) && v_days
             and (v_p->>'key' = v_key or (v_p->>'mode' = 'room' and v_sched->>'mode' = 'room')) then
            if v_p->>'key' = v_key and (v_p->>'start')::time = v_start and (v_p->>'end')::time = v_end
               and v_p->'days' = to_jsonb(v_days) then
              v_dup := true;
            else
              v_file_conf := v_file_conf || jsonb_build_array('Overlaps the meeting on line ' || (v_p->>'line') || ' of this file.');
            end if;
          end if;
        end loop;
        if v_dup and jsonb_array_length(v_file_conf) = 0 then
          v_sched_action := 'same';
        else
          v_conf := public.academic__schedule_conflicts(v_teacher, v_class_id, v_days, v_start, v_end,
                                                        v_sched->>'mode', v_sched->>'location', v_new_ids);
          select v_errs || v_file_conf || coalesce(jsonb_agg(to_jsonb(
                   'Conflicts with ' || (c->>'classLabel') || ' · ' || (c->>'text')
                   || case when coalesce(c->>'location', '') <> '' then ' · ' || (c->>'location') else '' end
                   || ' (' || (c->>'reason') || ').')), '[]'::jsonb)
            into v_errs
            from jsonb_array_elements(v_conf) as c;
          if jsonb_array_length(v_errs) = 0 then
            v_sched_action := 'add';
            v_planned := v_planned || jsonb_build_array(jsonb_build_object(
              'line', v_line, 'key', v_key, 'days', to_jsonb(v_days), 'start', v_sched->>'start', 'end', v_sched->>'end',
              'mode', v_sched->>'mode'));
          end if;
        end if;
      end if;
    end if;

    if jsonb_array_length(v_errs) > 0 then
      v_n_rejected := v_n_rejected + 1;
    else
      if v_class_action = 'create' then
        v_created_keys := array_append(v_created_keys, v_key);
        v_n_created := v_n_created + 1;
      elsif v_class_action = 'restore' then
        v_restored_keys := array_append(v_restored_keys, v_key);
        v_n_restored := v_n_restored + 1;
      end if;
      if v_sched_action = 'add' then v_n_sched := v_n_sched + 1; end if;

      if p_apply then
        if v_class_action = 'create' then
          insert into public.academic_assignments(
            teacher_id, subject_code, subject_name, program, year_level, section, academic_year, semester,
            status, source, created_by, updated_by
          ) values (
            v_teacher, v_row->>'subjectCode', v_row->>'subjectName', v_row->>'program', v_yl, v_row->>'section',
            v_row->>'academicYear', v_row->>'semester', 'active', 'teacher-load', v_actor, v_actor
          ) returning id into v_assignment_id;
          insert into public.academic_classes(assignment_id, status) values (v_assignment_id, 'active')
          returning id into v_class_id;
          perform public.academic__issue_class_code(v_class_id, v_teacher);
          insert into public.class_provisioning_runs(assignment_id, class_id, status, actor)
          values (v_assignment_id, v_class_id, 'completed', v_actor);
          insert into public.academic_audit_events(actor_portal, actor_id, action, assignment_id, class_id)
          values ('teacher', v_teacher, 'class.created-from-load', v_assignment_id, v_class_id);
        elsif v_class_action = 'restore' then
          update public.academic_assignments set status = 'active', updated_at = clock_timestamp(), updated_by = v_actor where id = v_a.id;
          update public.academic_classes set status = 'active', updated_at = now() where id = v_class_id;
          if not exists (select 1 from public.academic_class_codes cc
                          where cc.class_id = v_class_id and cc.active and (cc.expires_at is null or cc.expires_at > clock_timestamp())) then
            perform public.academic__issue_class_code(v_class_id, v_teacher);
          end if;
          insert into public.academic_audit_events(actor_portal, actor_id, action, assignment_id, class_id)
          values ('teacher', v_teacher, 'class.restored-from-load', v_a.id, v_class_id);
        end if;
        if v_sched_action = 'add' then
          insert into public.academic_class_schedules(class_id, days, start_time, end_time, mode, location, created_by, updated_by)
          values (v_class_id, v_days, v_start, v_end, v_sched->>'mode', v_sched->>'location', v_actor, v_actor)
          returning id into v_sid;
          v_new_ids := array_append(v_new_ids, v_sid);
          insert into public.academic_audit_events(actor_portal, actor_id, action, class_id, details)
          values ('teacher', v_teacher, 'schedule.created-from-load', v_class_id, jsonb_build_object('scheduleId', v_sid));
        end if;
      end if;
    end if;

    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'line', v_line, 'subjectCode', v_row->>'subjectCode', 'subjectName', v_row->>'subjectName',
      'program', v_row->>'program', 'yearLevel', v_row->'yearLevel', 'section', v_row->>'section',
      'academicYear', v_row->>'academicYear', 'semester', v_row->>'semester',
      'classAction', case when jsonb_array_length(v_errs) > 0 then null else v_class_action end,
      'scheduleAction', case when jsonb_array_length(v_errs) > 0 then null else v_sched_action end,
      'scheduleText', case when v_days is null then null
                           else public.academic__schedule_text(v_days, v_start, v_end)
                                || case when coalesce(v_sched->>'location', '') <> '' then ' · ' || (v_sched->>'location') else '' end end,
      'status', case when jsonb_array_length(v_errs) > 0 then 'rejected' else 'ok' end,
      'problems', v_errs));
  end loop;

  if p_apply then
    if v_n_rejected = jsonb_array_length(p_rows) then
      raise exception '[NO_VALID_ROWS] No row in this load out can be used, so nothing was changed.';
    end if;
    insert into public.academic_load_uploads(teacher_id, file_name, row_count, classes_created, classes_restored, schedules_added, rejected)
    values (v_teacher, left(coalesce(p_file_name, ''), 200), jsonb_array_length(p_rows), v_n_created, v_n_restored, v_n_sched, v_n_rejected);
    perform public.admin__log(v_actor, 'teacher.load.upload',
      left(coalesce(nullif(p_file_name, ''), 'load out'), 120) || ' · ' || v_n_created || ' classes created, '
      || v_n_restored || ' restored, ' || v_n_sched || ' meetings, ' || v_n_rejected || ' rejected');
  end if;

  v_result := jsonb_build_object('applied', p_apply,
    'counts', jsonb_build_object('total', jsonb_array_length(p_rows), 'classesNew', v_n_created,
                                 'classesRestored', v_n_restored, 'schedulesNew', v_n_sched, 'rejected', v_n_rejected),
    'rows', v_out);
  if p_apply then
    perform public.academic_exam__idempotency_save('teacher', v_teacher, p_idempotency_key, 'importLoad', v_request, v_result);
  end if;
  return v_result;
end;
$$;

revoke all on function public.academic__schedule_conflicts(text, uuid, smallint[], time, time, text, text, uuid[]) from public, anon, authenticated;
revoke all on function public.teacher_import_load(jsonb, boolean, text, text) from public, anon, authenticated;
grant execute on function public.teacher_import_load(jsonb, boolean, text, text) to authenticated, service_role;