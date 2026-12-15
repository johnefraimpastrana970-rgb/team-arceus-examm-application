-- Accept institutional Employee IDs assigned by Super Admin while keeping
-- existing T-YYYY-NNNN identifiers valid. Apply after the masterlist imports.
do $$
begin
  if to_regclass('public.teacher_masterlist') is null
     or to_regprocedure('public.admin__check_teacher(jsonb)') is null then
    raise exception 'Apply the Central Management and masterlist-import migrations first.';
  end if;
end;
$$;

alter table public.teacher_masterlist
  drop constraint if exists teacher_masterlist_employee_id_check;
alter table public.teacher_masterlist
  drop constraint if exists teacher_masterlist_employee_id_format;
alter table public.teacher_masterlist
  add constraint teacher_masterlist_employee_id_format
  check (employee_id ~ '^[A-Z0-9][A-Z0-9-]{3,19}$');

create or replace function public.admin__check_teacher(r jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_id   text := upper(regexp_replace(coalesce(r->>'employeeId', ''), '\s', '', 'g'));
  v_hon  text := btrim(coalesce(r->>'honorific', ''));
  v_ln   text := public.admin__clean(r->>'lastName', 60);
  v_fn   text := public.admin__clean(r->>'firstName', 60);
  v_mn   text := public.admin__clean(r->>'middleName', 60);
  v_ti   text := public.admin__clean(r->>'title', 60);
  v_dep  text := public.admin__clean(r->>'department', 100);
  v_st   text := lower(coalesce(nullif(btrim(coalesce(r->>'status', '')), ''), 'active'));
  v_em   text := lower(btrim(coalesce(r->>'email', '')));
  p      text[] := '{}';
  v_rec  jsonb;
begin
  if v_id !~ '^[A-Z0-9][A-Z0-9-]{3,19}$' then p := array_append(p, 'Employee ID must be 4-20 letters, numbers or hyphens.'); end if;
  if not (v_hon = any (array['', 'Engr.', 'Dr.', 'Prof.', 'Mr.', 'Ms.', 'Mrs.', 'Arch.'])) then
    p := array_append(p, 'Honorific must be blank or one of: Engr., Dr., Prof., Mr., Ms., Mrs., Arch.');
  end if;
  if v_ln = '' or v_ln !~ '^[[:alpha:]][[:alpha:] .''-]*$' then p := array_append(p, 'Last name is required (letters, spaces, . '' - only).'); end if;
  if v_fn = '' or v_fn !~ '^[[:alpha:]][[:alpha:] .''-]*$' then p := array_append(p, 'First name is required (letters, spaces, . '' - only).'); end if;
  if v_mn <> '' and v_mn !~ '^[[:alpha:]][[:alpha:] .''-]*$' then p := array_append(p, 'Middle name: letters, spaces, . '' - only.'); end if;
  if v_ti = '' then p := array_append(p, 'Title / position is required.'); end if;
  if v_dep = '' then p := array_append(p, 'Department is required.'); end if;
  if v_ti  ~ '^[=+@-]' then p := array_append(p, 'Title cannot start with =, +, - or @.'); end if;
  if v_dep ~ '^[=+@-]' then p := array_append(p, 'Department cannot start with =, +, - or @.'); end if;
  if v_st not in ('active', 'inactive', 'on-leave', 'separated') then p := array_append(p, 'Status must be one of: active, inactive, on-leave, separated.'); end if;
  if not public.admin__email_ok(v_em) then p := array_append(p, 'Email: enter a valid @gmail.com or @icct.edu.ph address.'); end if;
  v_rec := jsonb_build_object('employee_id', v_id, 'honorific', v_hon, 'last_name', v_ln, 'first_name', v_fn,
                              'title', v_ti, 'department', v_dep, 'status', v_st, 'email', v_em);
  if r ? 'middleName' then v_rec := v_rec || jsonb_build_object('middle_name', v_mn); end if;
  return jsonb_build_object('rec', v_rec, 'problems', to_jsonb(p));
end;
$$;
