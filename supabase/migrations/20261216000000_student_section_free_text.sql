-- Student masterlist: the section is free text.
-- Removes the "BSCE - 3A" format rule (table constraint + save/import check).
-- A section is now saved exactly as typed (trimmed): required, at most 40
-- characters. The only other rule kept is the spreadsheet-formula guard that
-- Program and Department already have (no leading = + - @), so CSV exports
-- cannot run formulas in Excel/Sheets.
-- Safe to re-run.

alter table public.student_masterlist
  drop constraint if exists student_masterlist_section_check;
alter table public.student_masterlist
  add constraint student_masterlist_section_check
  check (btrim(section) <> '' and length(section) <= 40);

-- Same as 20261210000000_masterlist_imports.sql except the section lines.
create or replace function public.admin__check_student(r jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_id   text := upper(regexp_replace(coalesce(r->>'studentId', ''), '\s', '', 'g'));
  v_ln   text := public.admin__clean(r->>'lastName', 60);
  v_fn   text := public.admin__clean(r->>'firstName', 60);
  v_mn   text := public.admin__clean(r->>'middleName', 60);
  v_prog text := public.admin__clean(r->>'program', 80);
  v_dep  text := public.admin__clean(r->>'department', 100);
  v_yl_t text := btrim(coalesce(r->>'yearLevel', ''));
  v_yl   integer;
  v_sec  text := btrim(coalesce(r->>'section', ''));
  v_st   text := lower(coalesce(nullif(btrim(r->>'status'), ''), 'enrolled'));
  v_em   text := lower(btrim(coalesce(nullif(r->>'email', ''), r->>'gclassEmail', '')));
  v_ay   text := public.admin__norm_ay(r->>'academicYear');
  v_sem  text := public.admin__norm_sem(r->>'semester');
  p      text[] := '{}';
  v_rec  jsonb;
begin
  if v_id !~ '^[A-Z0-9][A-Z0-9-]{3,19}$' then p := array_append(p, 'Student ID must be 4–20 letters, digits or hyphens.'); end if;
  if v_ln = '' or v_ln !~ '^[[:alpha:]][[:alpha:] .''-]*$' then p := array_append(p, 'Last name is required (letters, spaces, . '' - only).'); end if;
  if v_fn = '' or v_fn !~ '^[[:alpha:]][[:alpha:] .''-]*$' then p := array_append(p, 'First name is required (letters, spaces, . '' - only).'); end if;
  if v_mn <> '' and v_mn !~ '^[[:alpha:]][[:alpha:] .''-]*$' then p := array_append(p, 'Middle name: letters, spaces, . '' - only.'); end if;
  if v_prog = '' then p := array_append(p, 'Program is required.'); end if;
  -- Spreadsheet formula injection: free-text values may not start like a formula.
  if v_prog ~ '^[=+@-]' then p := array_append(p, 'Program cannot start with =, +, - or @.'); end if;
  if v_dep  ~ '^[=+@-]' then p := array_append(p, 'Department cannot start with =, +, - or @.'); end if;
  -- '3', '3rd year', 'Year 3' -> 3
  if length(v_yl_t) <= 12 and v_yl_t ~ '^[^0-9]*[1-6][^0-9]*$' then v_yl := substring(v_yl_t from '[1-6]')::integer; end if;
  if v_yl is null then p := array_append(p, 'Year level must be 1 to 6.'); end if;
  if v_sec = '' then p := array_append(p, 'Section is required.'); end if;
  if length(v_sec) > 40 then p := array_append(p, 'Section can be at most 40 characters.'); end if;
  if v_sec ~ '^[=+@-]' then p := array_append(p, 'Section cannot start with =, +, - or @.'); end if;
  if v_st not in ('enrolled', 'inactive', 'on-leave', 'graduated') then p := array_append(p, 'Status must be one of: enrolled, inactive, on-leave, graduated.'); end if;
  if not public.admin__email_ok(v_em) then p := array_append(p, 'Email: enter a valid @gmail.com or @icct.edu.ph address.'); end if;
  if r ? 'academicYear' and v_ay is null then p := array_append(p, 'Academic year must look like 2026-2027.'); end if;
  if r ? 'semester' and v_sem is null then p := array_append(p, 'Semester must be 1st, 2nd or Summer.'); end if;

  v_rec := jsonb_build_object('student_id', v_id, 'last_name', v_ln, 'first_name', v_fn, 'program', v_prog,
                              'year_level', v_yl, 'section', v_sec, 'status', v_st, 'email', v_em);
  if r ? 'middleName'   then v_rec := v_rec || jsonb_build_object('middle_name', v_mn); end if;
  if r ? 'department'   then v_rec := v_rec || jsonb_build_object('department', v_dep); end if;
  if r ? 'academicYear' then v_rec := v_rec || jsonb_build_object('academic_year', coalesce(v_ay, '')); end if;
  if r ? 'semester'     then v_rec := v_rec || jsonb_build_object('semester', coalesce(v_sem, '')); end if;
  return jsonb_build_object('rec', v_rec, 'problems', to_jsonb(p));
end;
$$;
