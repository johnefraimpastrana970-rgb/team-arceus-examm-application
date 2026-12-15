-- No department approval for examinations (requested 2026-12-15).
--
-- Every examination type — Quiz, Practice Test, Prelim, Midterm, Final and
-- Special — is ready as soon as the teacher submits it, and the teacher
-- publishes it. A trigger keeps requires_approval false on every insert and
-- update, so teacher_save_exam / teacher_duplicate_exam / teacher_submit_exam
-- need no change (submit already moves a no-approval exam to 'approved').
-- Examinations already waiting for review become ready ('approved').
-- Nothing is deleted. Safe to re-run.

do $$
begin
  if to_regclass('public.academic_exams') is null then
    raise exception 'Apply the examination lifecycle migration first. Nothing was changed.';
  end if;
end;
$$;

create or replace function public.academic_exam__no_approval()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.requires_approval := false;
  return new;
end;
$$;

drop trigger if exists academic_exams_no_approval on public.academic_exams;
create trigger academic_exams_no_approval
  before insert or update of requires_approval on public.academic_exams
  for each row execute function public.academic_exam__no_approval();

update public.academic_exams set requires_approval = false where requires_approval;

-- Waiting for review -> ready to publish.
update public.academic_exams
   set status = 'approved', decided_at = clock_timestamp(), reviewed_by = 'system:no-approval',
       version = version + 1, updated_at = clock_timestamp()
 where status = 'pending';

revoke all on function public.academic_exam__no_approval() from public, anon, authenticated;
