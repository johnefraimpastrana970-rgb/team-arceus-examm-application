-- Appeal & Resolution Center, Phase 4: advanced monitoring (Super Admin).
-- Plan: docs/appeals/implementation-plan.md
--
-- * Suggests appeals that MAY be related: same category, and the same class,
--   section, subject or (for the whole school) period. A suggestion changes
--   nothing. It is not a statement about the cause.
-- * Incidents: a Super Admin checks the appeals, writes how the relation was
--   verified, and links them. Linking never edits, merges or closes an appeal.
-- * One message can be sent to every appeal of an incident. Each appeal gets
--   its own message and history, through admin_respond_appeal.
-- * Section monitoring and a report with figures only (no names).
-- * Redefined: admin_list_notices (an alert can open a page part).
--   New: one column on admin_notifications, the prefix INC on appeal_counters.
--
-- Every admin_* function below checks admin__me() first.

do $$
begin
  if to_regclass('public.admin_notifications') is null
     or to_regprocedure('public.admin_respond_appeal(jsonb)') is null
     or to_regprocedure('public.appeal__admin_json(uuid,text,boolean)') is null then
    raise exception 'Apply 20270102 (Appeal Center, Super Admin) first. Nothing was changed.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
alter table public.admin_notifications add column if not exists view text check (view is null or view ~ '^[a-z-]{1,30}$');

alter table public.appeal_counters drop constraint if exists appeal_counters_prefix_check;
alter table public.appeal_counters add constraint appeal_counters_prefix_check check (prefix in ('STU', 'GRP', 'TCH', 'INC'));

create table if not exists public.appeal_monitor_settings (
  id boolean primary key default true check (id),
  min_people integer not null default 3 check (min_people between 2 and 100),
  days integer not null default 14 check (days between 1 and 180),
  updated_by text,
  updated_at timestamptz not null default clock_timestamp()
);
insert into public.appeal_monitor_settings(id) values (true) on conflict do nothing;

-- What was already done about a suggestion. The suggestion itself is
-- calculated from the appeals each time.
create table if not exists public.appeal_suggestions (
  key text primary key check (length(key) <= 400),
  alerted_at timestamptz,
  dismissed_at timestamptz,
  dismissed_by text,
  dismiss_reason text check (dismiss_reason is null or length(dismiss_reason) <= 500)
);

create table if not exists public.appeal_incidents (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique check (reference ~ '^INC-[0-9]{4}-[0-9]{6,}$'),
  title text not null check (length(btrim(title)) between 5 and 120),
  description text not null default '' check (length(description) <= 4000),
  relation_reason text not null check (length(btrim(relation_reason)) between 20 and 2000),
  status text not null default 'investigating' check (status in ('investigating', 'cause-found', 'resolved')),
  findings text not null default '' check (length(findings) <= 4000),
  resolution text not null default '' check (length(resolution) <= 4000),
  created_by text not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  resolved_at timestamptz,
  version integer not null default 1 check (version > 0)
);
create index if not exists appeal_incidents_status_idx on public.appeal_incidents(status, updated_at desc);

create table if not exists public.appeal_incident_links (
  id bigint generated always as identity primary key,
  incident_id uuid not null references public.appeal_incidents(id) on delete restrict,
  appeal_id uuid not null references public.appeals(id) on delete restrict,
  linked_by text not null,
  linked_at timestamptz not null default clock_timestamp(),
  unlinked_by text,
  unlinked_at timestamptz
);
-- An appeal is in one incident at a time.
create unique index if not exists appeal_incident_links_active_idx on public.appeal_incident_links(appeal_id) where unlinked_at is null;
create index if not exists appeal_incident_links_incident_idx on public.appeal_incident_links(incident_id);

create table if not exists public.appeal_incident_events (
  id bigint generated always as identity primary key,
  incident_id uuid not null references public.appeal_incidents(id) on delete restrict,
  action text not null check (action in ('created', 'edited', 'status', 'linked', 'unlinked', 'message')),
  note text not null default '' check (length(note) <= 4000),
  details jsonb not null default '{}'::jsonb,
  by text not null,
  at timestamptz not null default clock_timestamp()
);
create index if not exists appeal_incident_events_incident_idx on public.appeal_incident_events(incident_id, id);

create index if not exists appeals_category_at_idx on public.appeals(category, submitted_at desc);
create index if not exists appeals_submitted_idx on public.appeals(submitted_at);

alter table public.appeal_monitor_settings enable row level security;
alter table public.appeal_suggestions enable row level security;
alter table public.appeal_incidents enable row level security;
alter table public.appeal_incident_links enable row level security;
alter table public.appeal_incident_events enable row level security;
revoke all on public.appeal_monitor_settings, public.appeal_suggestions, public.appeal_incidents, public.appeal_incident_links, public.appeal_incident_events
  from public, anon, authenticated, service_role;

drop trigger if exists appeal_incident_events_append_only on public.appeal_incident_events;
create trigger appeal_incident_events_append_only before update or delete on public.appeal_incident_events
  for each row execute function public.appeal__append_only();
drop trigger if exists appeal_incident_events_no_truncate on public.appeal_incident_events;
create trigger appeal_incident_events_no_truncate before truncate on public.appeal_incident_events
  for each statement execute function public.appeal__append_only();
drop trigger if exists appeal_incidents_no_delete on public.appeal_incidents;
create trigger appeal_incidents_no_delete before delete on public.appeal_incidents
  for each row execute function public.appeal__append_only();
drop trigger if exists appeal_incident_links_no_delete on public.appeal_incident_links;
create trigger appeal_incident_links_no_delete before delete on public.appeal_incident_links
  for each row execute function public.appeal__append_only();

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
-- The people an appeal speaks for: its sender, and everyone who confirmed.
create or replace function public.appeal__people(p_ids uuid[])
returns table (appeal_id uuid, person text)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, coalesce('s:' || a.student_id, 't:' || a.teacher_id) from public.appeals a where a.id = any(p_ids)
  union
  select p.appeal_id, 's:' || p.student_id from public.appeal_participants p where p.appeal_id = any(p_ids) and p.state = 'confirmed';
$$;

-- Groups of recent appeals in no incident yet that may be related.
--   class     same class
--   section   same section and term, different subjects
--   subject   same subject and term, different sections
--   school    same category only; needs twice as many people, and is not used
--             for categories that say nothing about the problem
-- A wider group is left out when a narrower one already covers 80% of it.
create or replace function public.appeal__suggest(p_category text)
returns table (key text, scope text, category text, label text, ids uuid[], people integer, last_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  with cfg as (select s.min_people, s.days from public.appeal_monitor_settings s),
  a as materialized (
    select x.id, x.category, x.class_id, x.section, x.subject_code, x.academic_year || ' ' || x.semester as term, x.submitted_at
      from public.appeals x, cfg
     where x.submitted_at > now() - make_interval(days => cfg.days) and x.status <> 'rejected' and x.legacy_reference is null
       and (p_category is null or x.category = p_category)
       and not exists (select 1 from public.appeal_incident_links l where l.appeal_id = x.id and l.unlinked_at is null)),
  w as materialized (select * from public.appeal__people((select array_agg(a.id) from a))),
  scoped as (
    select 1 as ord, 'class' as scope, a.category || '|class|' || a.class_id as key, a.category, a.subject_code || ' · ' || a.section as label, a.id, a.submitted_at
      from a where a.class_id is not null
    union all
    select 2, 'section', a.category || '|section|' || a.section || '|' || a.term, a.category, a.section, a.id, a.submitted_at from a where a.section <> ''
    union all
    select 3, 'subject', a.category || '|subject|' || a.subject_code || '|' || a.term, a.category, a.subject_code, a.id, a.submitted_at from a where a.subject_code <> ''
    union all
    select 4, 'school', a.category || '|school', a.category, 'Several classes', a.id, a.submitted_at from a
     where a.category not in ('other', 'teacher-other', 'teacher-related', 'academic', 'academic-administration')),
  g as materialized (
    select s.key, min(s.ord) as ord, min(s.scope) as scope, min(s.category) as category, min(s.label) as label,
           array_agg(distinct s.id) as ids, array_agg(distinct w.person) as persons, count(distinct w.person)::integer as people, max(s.submitted_at) as last_at
      from scoped s join w on w.appeal_id = s.id
     group by s.key
    having count(distinct s.id) >= 2
       and count(distinct w.person) >= (select cfg.min_people from cfg) * case when min(s.ord) = 4 then 2 else 1 end)
  select g.key, g.scope, g.category, g.label, g.ids, g.people, g.last_at
    from g
   where not exists (
     select 1 from g n
      where n.category = g.category and n.ord < g.ord
        and (select count(*) from (select unnest(n.persons) intersect select unnest(g.persons)) z) * 5 >= g.people * 4);
$$;

-- What a set of appeals has in common, for a suggestion or an incident.
create or replace function public.appeal__group_json(p_ids uuid[])
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'appeals', count(*),
    'people', (select count(distinct q.person) from public.appeal__people(p_ids) q),
    'open', count(*) filter (where not public.appeal__is_closed(a.status)),
    'withTeachers', count(*) filter (where not a.needs_admin and not public.appeal__is_closed(a.status)),
    'firstAt', min(a.submitted_at), 'lastAt', max(a.submitted_at),
    'categories', coalesce(jsonb_agg(distinct c.label), '[]'::jsonb),
    'programs', coalesce(jsonb_agg(distinct a.program) filter (where a.program <> ''), '[]'::jsonb),
    'yearLevels', coalesce(jsonb_agg(distinct a.year_level) filter (where a.year_level is not null), '[]'::jsonb),
    'sections', coalesce(jsonb_agg(distinct a.section) filter (where a.section <> ''), '[]'::jsonb),
    'subjects', coalesce(jsonb_agg(distinct a.subject_code) filter (where a.subject_code <> ''), '[]'::jsonb),
    'terms', coalesce(jsonb_agg(distinct jsonb_build_object('academicYear', a.academic_year, 'semester', a.semester)) filter (where a.academic_year <> ''), '[]'::jsonb),
    'teachers', coalesce(jsonb_agg(distinct public.appeal__teacher_name(a.assigned_teacher_id)) filter (where a.assigned_teacher_id is not null), '[]'::jsonb),
    'statuses', (select coalesce(jsonb_object_agg(q.status, q.n), '{}'::jsonb)
                   from (select b.status, count(*) as n from public.appeals b where b.id = any(p_ids) group by b.status) q))
    from public.appeals a join public.appeal_categories c on c.key = a.category
   where a.id = any(p_ids);
$$;

-- Words that at least half of the descriptions share. A hint for the reader.
create or replace function public.appeal__common_words(p_ids uuid[])
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with d as (select a.id, lower(coalesce(a.summary, '') || ' ' || a.description) as t from public.appeals a where a.id = any(p_ids) limit 300),
  w as (select distinct d.id, m.x[1] as word from d, lateral regexp_matches(d.t, '[[:alnum:]]{4,30}', 'g') as m(x)),
  q as (select w.word, count(*) as n from w
         where pg_catalog.to_tsvector('pg_catalog.english'::regconfig, w.word) <> ''::tsvector
           and w.word not in ('please', 'still', 'teacher', 'student', 'class', 'appeal', 'problem')
         group by w.word)
  select coalesce(jsonb_agg(x.word order by x.n desc, x.word), '[]'::jsonb)
    from (select q.word, q.n from q where q.n >= 2 and q.n * 2 >= (select count(*) from d) order by q.n desc, q.word limit 6) x;
$$;

create or replace function public.appeal__incident_ids(p_incident uuid)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$ select coalesce(array_agg(l.appeal_id), '{}'::uuid[]) from public.appeal_incident_links l where l.incident_id = p_incident and l.unlinked_at is null; $$;

-- Tells the Super Admins once per period about a new suggestion.
create or replace function public.appeal__alert_related(p_appeal uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_days integer;
  v_cat text;
  v_label text;
  r record;
begin
  select s.days into v_days from public.appeal_monitor_settings s;      -- here, so that a failure is caught below
  select a.category, c.label into v_cat, v_label from public.appeals a join public.appeal_categories c on c.key = a.category where a.id = p_appeal;
  -- This runs while the new appeal holds the lock of the reference numbers. With
  -- hundreds of recent appeals in a category, once every 10 seconds is enough.
  if (select count(*) from (select 1 from public.appeals a where a.category = v_cat and a.submitted_at > now() - make_interval(days => v_days) limit 300) q) = 300 then
    insert into public.appeal_suggestions as s (key, alerted_at) values ('check|' || v_cat, clock_timestamp())
    on conflict (key) do update set alerted_at = excluded.alerted_at where s.alerted_at < clock_timestamp() - interval '10 seconds';
    if not found then return; end if;
  end if;
  for r in select * from public.appeal__suggest(v_cat) q where p_appeal = any(q.ids) order by q.key loop      -- one order, so two checks cannot block each other
    continue when exists (select 1 from public.appeal_suggestions s where s.key = r.key and s.alerted_at > now() - make_interval(days => v_days));
    insert into public.appeal_suggestions as s (key, alerted_at) values (r.key, clock_timestamp())
    on conflict (key) do update set alerted_at = excluded.alerted_at
     where s.alerted_at is null or s.alerted_at <= now() - make_interval(days => v_days);
    if found then
      insert into public.admin_notifications(priority, title, body, view)
      values ('high', 'Possibly related appeals · ' || r.people || ' people', left(v_label || ' · ' || r.label, 1000), 'related');
    end if;
  end loop;
exception when others then
  raise warning 'Related-appeal check failed: %', sqlerrm;      -- an appeal is never refused because of this
end;
$$;

create or replace function public.appeal__on_related()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'appeal_participants' then
    if new.state = 'confirmed' and old.state <> 'confirmed' then perform public.appeal__alert_related(new.appeal_id); end if;
  elsif new.legacy_reference is null then
    perform public.appeal__alert_related(new.id);
  end if;
  return null;
end;
$$;
drop trigger if exists appeals_related on public.appeals;
-- At the end of the transaction: student_submit_appeal fills in the subject after the insert.
create constraint trigger appeals_related after insert on public.appeals deferrable initially deferred
  for each row execute function public.appeal__on_related();
drop trigger if exists appeal_participants_related on public.appeal_participants;
create trigger appeal_participants_related after update of state on public.appeal_participants for each row execute function public.appeal__on_related();

-- ---------------------------------------------------------------------
-- A. Suggestions
-- ---------------------------------------------------------------------
-- p: {} for the list, { key } for one suggestion with its appeals.
create or replace function public.admin_related_appeals(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_key text := nullif(p->>'key', '');
  v_out jsonb;
begin
  if v_key is null then
    return jsonb_build_object(
      'settings', (select jsonb_build_object('minPeople', s.min_people, 'days', s.days) from public.appeal_monitor_settings s),
      'openIncidents', (select count(*) from public.appeal_incidents i where i.status <> 'resolved'),
      'items', coalesce((
        select jsonb_agg(public.appeal__group_json(q.ids) || jsonb_build_object('key', q.key, 'scope', q.scope, 'label', q.label, 'category', q.category,
                  'again', q.again) order by q.people desc, q.last_at desc)
          from (select g.*, d.dismissed_at is not null as again
                  from public.appeal__suggest(null) g left join public.appeal_suggestions d on d.key = g.key
                 where d.dismissed_at is null or g.last_at > d.dismissed_at
                 order by g.people desc, g.last_at desc limit 30) q), '[]'::jsonb));
  end if;
  select public.appeal__group_json(g.ids) || jsonb_build_object('key', g.key, 'scope', g.scope, 'label', g.label, 'category', g.category,
           'words', public.appeal__common_words(g.ids),
           'dismissed', (select jsonb_build_object('at', d.dismissed_at, 'by', d.dismissed_by, 'reason', d.dismiss_reason)
                           from public.appeal_suggestions d where d.key = g.key and d.dismissed_at is not null),
           'items', (select jsonb_agg(public.appeal__admin_json(x.id, v_me, false) order by x.submitted_at desc)
                       from (select a.id, a.submitted_at from public.appeals a where a.id = any(g.ids) order by a.submitted_at desc limit 200) x))
    into v_out from public.appeal__suggest(split_part(v_key, '|', 1)) g where g.key = v_key;
  if v_out is null then raise exception '[NOT_FOUND] This suggestion no longer exists. Its appeals are old, or already in an incident.'; end if;
  return v_out;
end;
$$;

-- p: { key, reason }. It returns when someone else reports the same.
create or replace function public.admin_dismiss_related_appeals(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_key text := coalesce(p->>'key', '');
  v_reason text := btrim(coalesce(p->>'reason', ''));
begin
  if length(v_reason) < 1 or length(v_reason) > 500 then raise exception '[VALIDATION] Write the reason in at most 500 characters.'; end if;
  if not exists (select 1 from public.appeal__suggest(split_part(v_key, '|', 1)) g where g.key = v_key) then
    raise exception '[NOT_FOUND] This suggestion no longer exists.';
  end if;
  insert into public.appeal_suggestions(key, dismissed_at, dismissed_by, dismiss_reason) values (v_key, clock_timestamp(), v_me, v_reason)
  on conflict (key) do update set dismissed_at = excluded.dismissed_at, dismissed_by = excluded.dismissed_by, dismiss_reason = excluded.dismiss_reason;
  perform public.admin__log(v_me, 'appeal.related-dismiss', left(v_key || ' · ' || v_reason, 300));
  return jsonb_build_object('key', v_key);
end;
$$;

-- p: { minPeople, days }
create or replace function public.admin_save_appeal_monitor(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
begin
  if coalesce(p->>'minPeople', '') !~ '^[0-9]{1,3}$' or coalesce(p->>'days', '') !~ '^[0-9]{1,3}$'
     or (p->>'minPeople')::integer not between 2 and 100 or (p->>'days')::integer not between 1 and 180 then
    raise exception '[VALIDATION] Use 2 to 100 people, and 1 to 180 days.';
  end if;
  update public.appeal_monitor_settings set min_people = (p->>'minPeople')::integer, days = (p->>'days')::integer, updated_by = v_me, updated_at = clock_timestamp();
  perform public.admin__log(v_me, 'appeal.monitor-settings', (p->>'minPeople') || ' people in ' || (p->>'days') || ' days');
  return jsonb_build_object('minPeople', (p->>'minPeople')::integer, 'days', (p->>'days')::integer);
end;
$$;

-- ---------------------------------------------------------------------
-- B. Incidents
-- ---------------------------------------------------------------------
create or replace function public.admin_list_appeal_incidents(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_status text := coalesce(p->>'status', '');
  v_page integer := case when p->>'page' ~ '^[0-9]{1,6}$' then greatest((p->>'page')::integer, 1) else 1 end;
  v_total integer;
begin
  if v_status not in ('', 'open', 'resolved') then raise exception '[VALIDATION] Unknown incident list.'; end if;
  select count(*) into v_total from public.appeal_incidents i where v_status = '' or (i.status = 'resolved') = (v_status = 'resolved');
  return jsonb_build_object('total', v_total, 'page', v_page, 'pages', greatest(ceil(v_total / 25.0)::integer, 1),
    'items', coalesce((
      select jsonb_agg(public.appeal__group_json(public.appeal__incident_ids(q.id)) || jsonb_build_object('reference', q.reference, 'title', q.title, 'status', q.status,
                'createdAt', q.created_at, 'updatedAt', q.updated_at) order by (q.status = 'resolved'), q.updated_at desc)
        from (select * from public.appeal_incidents i where v_status = '' or (i.status = 'resolved') = (v_status = 'resolved')
               order by (i.status = 'resolved'), i.updated_at desc limit 25 offset (v_page - 1) * 25) q), '[]'::jsonb));
end;
$$;

create or replace function public.admin_open_appeal_incident(p_reference text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_i public.appeal_incidents;
  v_ids uuid[];
begin
  select * into v_i from public.appeal_incidents i where i.reference = upper(btrim(coalesce(p_reference, '')));
  if not found then raise exception '[NOT_FOUND] Incident not found.'; end if;
  v_ids := public.appeal__incident_ids(v_i.id);
  return public.appeal__group_json(v_ids) || jsonb_build_object(
    'reference', v_i.reference, 'title', v_i.title, 'description', v_i.description, 'relationReason', v_i.relation_reason, 'status', v_i.status,
    'findings', v_i.findings, 'resolution', v_i.resolution, 'createdBy', v_i.created_by, 'createdAt', v_i.created_at, 'updatedAt', v_i.updated_at,
    'resolvedAt', v_i.resolved_at, 'version', v_i.version, 'seenAt', clock_timestamp(),
    'items', coalesce((select jsonb_agg(public.appeal__admin_json(a.id, v_me, false) order by a.submitted_at desc) from public.appeals a where a.id = any(v_ids)), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('action', e.action, 'note', e.note, 'details', e.details, 'by', e.by, 'at', e.at) order by e.id desc)
                          from public.appeal_incident_events e where e.incident_id = v_i.id), '[]'::jsonb),
    -- Same category, and the same class, section or subject, in no incident. To check, not to assume.
    'possible', case when v_i.status = 'resolved' then '[]'::jsonb else coalesce((
        select jsonb_agg(public.appeal__admin_json(q.id, v_me, false) order by q.submitted_at desc)
          from (select a.id, a.submitted_at from public.appeals a
                 where not (a.id = any(v_ids)) and a.status <> 'rejected'
                   and a.submitted_at > (select min(b.submitted_at) from public.appeals b where b.id = any(v_ids)) - interval '30 days'
                   and not exists (select 1 from public.appeal_incident_links l where l.appeal_id = a.id and l.unlinked_at is null)
                   and exists (select 1 from public.appeals b where b.id = any(v_ids) and b.category = a.category
                                  and (b.class_id = a.class_id or (b.academic_year = a.academic_year and b.semester = a.semester
                                       and ((b.section <> '' and b.section = a.section) or (b.subject_code <> '' and b.subject_code = a.subject_code)))))
                 order by a.submitted_at desc limit 50) q), '[]'::jsonb) end);
end;
$$;

-- Adds appeals to an incident. Refuses the whole request if one cannot be added.
create or replace function public.appeal__incident_link(p_incident uuid, p_refs jsonb, p_admin text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refs text[];
  v_bad text;
  v_n integer;
begin
  if jsonb_typeof(p_refs) is distinct from 'array' then raise exception '[VALIDATION] Choose the appeals.'; end if;
  select array_agg(distinct upper(btrim(x.value))) into v_refs from jsonb_array_elements_text(p_refs) as x(value);
  if coalesce(cardinality(v_refs), 0) = 0 or cardinality(v_refs) > 200 then raise exception '[VALIDATION] Choose 1 to 200 appeals.'; end if;
  perform 1 from public.appeals a where a.reference = any(v_refs) order by a.id for update;    -- same order for everyone
  select r into v_bad from unnest(v_refs) r where not exists (select 1 from public.appeals a where a.reference = r) limit 1;
  if v_bad is not null then raise exception '[NOT_FOUND] Appeal % was not found.', v_bad; end if;
  select a.reference into v_bad from public.appeals a join public.appeal_incident_links l on l.appeal_id = a.id and l.unlinked_at is null
   where a.reference = any(v_refs) limit 1;
  if v_bad is not null then raise exception '[ALREADY_LINKED] % is already in an incident. Reload and choose again.', v_bad; end if;
  insert into public.appeal_incident_links(incident_id, appeal_id, linked_by) select p_incident, a.id, p_admin from public.appeals a where a.reference = any(v_refs);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- New:  { title, description, relationReason, appeals: [reference], idempotencyKey }   at least two appeals
-- Edit: { reference, title, description, findings, resolution, status, note, version }
-- Resolving an incident does not close its appeals.
create or replace function public.admin_save_appeal_incident(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_ref text := nullif(upper(btrim(coalesce(p->>'reference', ''))), '');
  v_title text := btrim(coalesce(p->>'title', ''));
  v_desc text := btrim(coalesce(p->>'description', ''));
  v_why text := btrim(coalesce(p->>'relationReason', ''));
  v_find text := btrim(coalesce(p->>'findings', ''));
  v_res text := btrim(coalesce(p->>'resolution', ''));
  v_status text := coalesce(p->>'status', '');
  v_note text := btrim(coalesce(p->>'note', ''));
  v_request jsonb := p - 'idempotencyKey';
  v_prior jsonb;
  v_i public.appeal_incidents;
  v_year integer := extract(year from (clock_timestamp() at time zone 'Asia/Manila'))::integer;
  v_n integer;
begin
  if length(v_title) < 5 or length(v_title) > 120 then raise exception '[VALIDATION] Write a title of 5 to 120 characters.'; end if;
  if greatest(length(v_desc), length(v_find), length(v_res), length(v_note)) > 4000 then raise exception '[VALIDATION] Keep each part under 4000 characters.'; end if;

  if v_ref is null then
    if length(v_why) < 20 or length(v_why) > 2000 then raise exception '[VALIDATION] Explain in at least 20 characters how you verified that these appeals are related.'; end if;
    v_prior := public.appeal__admin_once(v_me, 'appeal.incident', p->>'idempotencyKey', v_request);
    if v_prior is not null then return public.admin_open_appeal_incident(v_prior->>'reference'); end if;
    if jsonb_typeof(p->'appeals') is distinct from 'array' or (select count(distinct x.value) from jsonb_array_elements_text(p->'appeals') as x(value)) < 2 then
      raise exception '[VALIDATION] Choose at least two appeals.';
    end if;
    insert into public.appeal_counters as c (prefix, year, last_number) values ('INC', v_year, 1)
    on conflict (prefix, year) do update set last_number = c.last_number + 1 returning c.last_number into v_n;
    v_ref := 'INC-' || v_year || '-' || case when v_n > 999999 then v_n::text else lpad(v_n::text, 6, '0') end;
    insert into public.appeal_incidents(reference, title, description, relation_reason, created_by) values (v_ref, v_title, v_desc, v_why, v_me) returning * into v_i;
    v_n := public.appeal__incident_link(v_i.id, p->'appeals', v_me);
    insert into public.appeal_incident_events(incident_id, action, note, details, by) values (v_i.id, 'created', v_why, jsonb_build_object('appeals', p->'appeals'), v_me);
    perform public.admin__log(v_me, 'appeal.incident-create', v_ref || ' · ' || v_title || ' · ' || v_n || ' appeals');
    perform public.appeal__admin_once_save(v_me, 'appeal.incident', p->>'idempotencyKey', v_request, jsonb_build_object('reference', v_ref));
    return public.admin_open_appeal_incident(v_ref);
  end if;

  select * into v_i from public.appeal_incidents i where i.reference = v_ref for update;
  if not found then raise exception '[NOT_FOUND] Incident not found.'; end if;
  if p->>'version' is distinct from v_i.version::text then raise exception '[VERSION_CONFLICT] Another administrator changed this incident. Read the new version, then save again.'; end if;
  if v_status not in ('investigating', 'cause-found', 'resolved') then raise exception '[VALIDATION] Choose the state of the incident.'; end if;
  if v_status = 'cause-found' and v_find = '' then raise exception '[VALIDATION] Write the cause that was found.'; end if;
  if v_status = 'resolved' and length(v_res) < 20 then raise exception '[VALIDATION] Explain in at least 20 characters how it was resolved.'; end if;
  if v_i.status = 'resolved' and v_status <> 'resolved' and length(v_note) < 20 then raise exception '[VALIDATION] Explain in at least 20 characters why the incident is open again.'; end if;
  if v_i.status = 'resolved' and v_status = 'resolved' then raise exception '[CLOSED] This incident is resolved. Open it again to change it.'; end if;
  if (v_i.title, v_i.description, v_i.findings, v_i.resolution, v_i.status) = (v_title, v_desc, v_find, v_res, v_status) then return public.admin_open_appeal_incident(v_ref); end if;
  update public.appeal_incidents set title = v_title, description = v_desc, findings = v_find, resolution = v_res, status = v_status,
         resolved_at = case when v_status = 'resolved' then clock_timestamp() end, updated_at = clock_timestamp(), version = version + 1 where id = v_i.id;
  -- The event keeps what was saved, so an earlier text can always be read.
  insert into public.appeal_incident_events(incident_id, action, note, details, by)
  values (v_i.id, case when v_status <> v_i.status then 'status' else 'edited' end, v_note,
          jsonb_build_object('from', v_i.status, 'to', v_status, 'title', v_title, 'description', v_desc, 'findings', v_find, 'resolution', v_res), v_me);
  perform public.admin__log(v_me, 'appeal.incident-edit', v_ref || case when v_status <> v_i.status then ' · ' || v_i.status || ' → ' || v_status else '' end);
  return public.admin_open_appeal_incident(v_ref);
end;
$$;

-- p: { reference, add: [reference], remove: [reference], reason }
create or replace function public.admin_link_appeal_incident(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_reason text := btrim(coalesce(p->>'reason', ''));
  v_add jsonb := coalesce(p->'add', '[]'::jsonb);
  v_remove jsonb := coalesce(p->'remove', '[]'::jsonb);
  v_i public.appeal_incidents;
  v_n integer;
begin
  select * into v_i from public.appeal_incidents i where i.reference = upper(btrim(coalesce(p->>'reference', ''))) for update;
  if not found then raise exception '[NOT_FOUND] Incident not found.'; end if;
  if v_i.status = 'resolved' then raise exception '[CLOSED] This incident is resolved. Open it again to change it.'; end if;
  if length(v_reason) < 10 or length(v_reason) > 500 then raise exception '[VALIDATION] Write the reason in 10 to 500 characters.'; end if;
  if jsonb_typeof(v_add) <> 'array' or jsonb_typeof(v_remove) <> 'array' or (v_add = '[]'::jsonb) = (v_remove = '[]'::jsonb) then
    raise exception '[VALIDATION] Choose appeals to add, or appeals to remove.';
  end if;
  if v_add <> '[]'::jsonb then
    v_n := public.appeal__incident_link(v_i.id, v_add, v_me);
  else
    update public.appeal_incident_links l set unlinked_by = v_me, unlinked_at = clock_timestamp()
      from public.appeals a where a.id = l.appeal_id and l.incident_id = v_i.id and l.unlinked_at is null
       and a.reference in (select upper(btrim(x.value)) from jsonb_array_elements_text(v_remove) as x(value));
    get diagnostics v_n = row_count;
    if v_n = 0 then raise exception '[NOT_FOUND] These appeals are not in this incident.'; end if;
  end if;
  update public.appeal_incidents set updated_at = clock_timestamp(), version = version + 1 where id = v_i.id;
  insert into public.appeal_incident_events(incident_id, action, note, details, by)
  values (v_i.id, case when v_add <> '[]'::jsonb then 'linked' else 'unlinked' end, v_reason, jsonb_build_object('appeals', case when v_add <> '[]'::jsonb then v_add else v_remove end), v_me);
  perform public.admin__log(v_me, case when v_add <> '[]'::jsonb then 'appeal.incident-link' else 'appeal.incident-unlink' end, v_i.reference || ' · ' || v_n || ' appeals');
  return public.admin_open_appeal_incident(v_i.reference);
end;
$$;

-- p: { reference, type: message|under-investigation|take-over|resolved, message, seenAt, idempotencyKey }
-- The same response in every open appeal of the incident. Each one follows the
-- normal rules; an appeal that cannot take it is skipped and reported. Nothing
-- is closed if something was added to the appeal after seenAt.
create or replace function public.admin_reply_appeal_incident(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_type text := coalesce(p->>'type', '');
  v_body text := btrim(coalesce(p->>'message', ''));
  v_key text := coalesce(p->>'idempotencyKey', '');
  v_seen timestamptz := public.academic__portal_ts(p->>'seenAt');
  v_request jsonb := p - 'idempotencyKey' - 'seenAt';
  v_prior jsonb;
  v_i public.appeal_incidents;
  v_sent integer := 0;
  v_skipped jsonb := '[]'::jsonb;
  r record;
begin
  if v_type not in ('message', 'under-investigation', 'take-over', 'resolved') then raise exception '[VALIDATION] Choose a response.'; end if;
  if length(v_body) < (case when v_type in ('take-over', 'resolved') then 20 else 1 end) or length(v_body) > 4000 then
    raise exception '[VALIDATION] Write a message of at most 4000 characters. Taking over or resolving needs at least 20.';
  end if;
  if length(v_key) > 60 then raise exception '[VALIDATION] A valid request key is required.'; end if;
  v_prior := public.appeal__admin_once(v_me, 'appeal.incident-message', v_key, v_request);
  if v_prior is not null then return v_prior || jsonb_build_object('incident', public.admin_open_appeal_incident(p->>'reference')); end if;
  select * into v_i from public.appeal_incidents i where i.reference = upper(btrim(coalesce(p->>'reference', ''))) for update;
  if not found then raise exception '[NOT_FOUND] Incident not found.'; end if;

  for r in select a.id, a.reference from public.appeals a where a.id = any(public.appeal__incident_ids(v_i.id)) and not public.appeal__is_closed(a.status) order by a.id loop
    begin
      perform 1 from public.appeals a where a.id = r.id for update;
      if v_type = 'resolved' and (v_seen is null or exists (
           select 1 from public.appeal_messages m where m.appeal_id = r.id and m.at > v_seen and m.author_role in ('student', 'teacher'))) then
        raise exception '[VERSION_CONFLICT] Something new was added. Read it first.';
      end if;
      perform public.admin_respond_appeal(jsonb_build_object('reference', r.reference, 'type', v_type, 'to', 'both', 'message', v_body,
        'version', (select a.version from public.appeals a where a.id = r.id), 'idempotencyKey', v_key || ':' || r.reference));
      v_sent := v_sent + 1;
    exception when raise_exception then
      v_skipped := v_skipped || jsonb_build_array(jsonb_build_object('reference', r.reference, 'reason', regexp_replace(sqlerrm, '^\[[A-Z_]+\]\s*', '')));
    end;
  end loop;
  if v_sent > 0 then
    insert into public.appeal_incident_events(incident_id, action, note, details, by)
    values (v_i.id, 'message', v_body, jsonb_build_object('type', v_type, 'sent', v_sent, 'skipped', v_skipped), v_me);
    update public.appeal_incidents set updated_at = clock_timestamp() where id = v_i.id;
    perform public.admin__log(v_me, 'appeal.incident-message', v_i.reference || ' · ' || v_type || ' · ' || v_sent || ' appeals');
  end if;
  v_prior := jsonb_build_object('sent', v_sent, 'skipped', v_skipped);
  perform public.appeal__admin_once_save(v_me, 'appeal.incident-message', v_key, v_request, v_prior);
  return v_prior || jsonb_build_object('incident', public.admin_open_appeal_incident(v_i.reference));
end;
$$;

-- For one appeal: its incident, or open incidents about the same kind of problem.
create or replace function public.admin_appeal_related(p_reference text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_a public.appeals;
begin
  select * into v_a from public.appeals a where a.reference = upper(btrim(coalesce(p_reference, '')));
  if not found then raise exception '[NOT_FOUND] Appeal not found.'; end if;
  return jsonb_build_object(
    'incident', (select jsonb_build_object('reference', i.reference, 'title', i.title, 'status', i.status)
                   from public.appeal_incident_links l join public.appeal_incidents i on i.id = l.incident_id where l.appeal_id = v_a.id and l.unlinked_at is null),
    'openIncidents', coalesce((select jsonb_agg(jsonb_build_object('reference', q.reference, 'title', q.title, 'status', q.status) order by q.updated_at desc)
        from (select i.* from public.appeal_incidents i
               where i.status <> 'resolved' and exists (select 1 from public.appeal_incident_links l join public.appeals b on b.id = l.appeal_id
                                                         where l.incident_id = i.id and l.unlinked_at is null and b.category = v_a.category)
               order by i.updated_at desc limit 5) q), '[]'::jsonb),
    'suggestion', (select jsonb_build_object('key', g.key, 'people', g.people, 'appeals', cardinality(g.ids)) from public.appeal__suggest(v_a.category) g
                    where v_a.id = any(g.ids) order by g.people limit 1));
end;
$$;

-- ---------------------------------------------------------------------
-- C. Sections and reports
-- ---------------------------------------------------------------------
-- p: { from, to } (Philippine dates). How far each problem reaches in a section.
create or replace function public.admin_appeal_sections(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_from date;
  v_to date;
begin
  begin
    v_from := nullif(p->>'from', '')::date;
    v_to := nullif(p->>'to', '')::date;
  exception when others then raise exception '[VALIDATION] Enter valid dates.';
  end;
  return coalesce((
    with a as materialized (
      select * from public.appeals x
       where x.section <> '' and x.kind <> 'teacher'
         and (v_from is null or x.submitted_at >= (v_from::timestamp at time zone 'Asia/Manila'))
         and (v_to is null or x.submitted_at < ((v_to + 1)::timestamp at time zone 'Asia/Manila'))),
    w as materialized (select * from public.appeal__people((select array_agg(a.id) from a))),
    g as (
      select a.section, a.program, a.academic_year, a.semester, a.category, count(distinct a.id) as appeals, count(distinct w.person) as people,
             count(distinct a.id) filter (where not public.appeal__is_closed(a.status)) as open, count(distinct a.id) filter (where public.appeal__overdue(a)) as overdue,
             max(a.submitted_at) as last_at, coalesce(jsonb_agg(distinct a.subject_code) filter (where a.subject_code <> ''), '[]'::jsonb) as subjects
        from a join w on w.appeal_id = a.id
       group by 1, 2, 3, 4, 5),
    size as (
      select s.section, s.program, s.academic_year, s.semester, count(distinct e.student_id) as students
        from public.academic_assignments s join public.academic_classes c on c.assignment_id = s.id
        join public.academic_enrollments e on e.class_id = c.id and e.status = 'active'
       where s.section in (select g.section from g)
       group by 1, 2, 3, 4)
    select jsonb_agg(jsonb_build_object('section', q.section, 'program', q.program, 'academicYear', q.academic_year, 'semester', q.semester, 'category', q.category,
             'categoryLabel', q.label, 'appeals', q.appeals, 'people', q.people, 'students', q.students, 'open', q.open, 'overdue', q.overdue, 'lastAt', q.last_at,
             'subjects', q.subjects, 'otherSections', q.others) order by q.people desc, q.last_at desc)
      from (select g.*, c.label, coalesce(z.students, 0) as students,
                   (select count(distinct o.section) from g o where o.category = g.category and o.section <> g.section) as others
              from g join public.appeal_categories c on c.key = g.category
              left join size z on z.section = g.section and z.program = g.program and z.academic_year = g.academic_year and z.semester = g.semester
             order by g.people desc, g.last_at desc limit 200) q), '[]'::jsonb);
end;
$$;

-- p: { from, to, category?, program? } (Philippine dates). Figures only, no names.
create or replace function public.admin_appeal_report(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me text := public.admin__me();
  v_from date;
  v_to date;
  v_cat text := coalesce(p->>'category', '');
  v_program text := coalesce(p->>'program', '');
  v_unit text;
begin
  begin
    v_from := nullif(p->>'from', '')::date;
    v_to := coalesce(nullif(p->>'to', '')::date, (now() at time zone 'Asia/Manila')::date);
  exception when others then raise exception '[VALIDATION] Enter valid dates.';
  end;
  v_from := coalesce(v_from, (select min(a.submitted_at at time zone 'Asia/Manila')::date from public.appeals a), v_to);
  if v_from > v_to then raise exception '[VALIDATION] The first date must be before the last date.'; end if;
  if v_to - v_from > 3660 then raise exception '[VALIDATION] Choose a period of at most ten years.'; end if;
  v_unit := case when v_to - v_from <= 45 then 'day' when v_to - v_from <= 190 then 'week' else 'month' end;
  return (
    with a as materialized (
      select x.*, (x.submitted_at at time zone 'Asia/Manila')::date as day, c.label as category_label,
             (select max(h.at) from public.appeal_status_history h where h.appeal_id = x.id and h.to_status in ('resolved', 'rejected')) as closed_at
        from public.appeals x join public.appeal_categories c on c.key = x.category
       where x.submitted_at >= (v_from::timestamp at time zone 'Asia/Manila') and x.submitted_at < ((v_to + 1)::timestamp at time zone 'Asia/Manila')
         and (v_cat = '' or x.category = v_cat) and (v_program = '' or x.program = v_program)),
    d as (
      select 'category' as dim, a.category as key, a.category_label as label, count(*) as n from a group by 2, 3
      union all select 'program', a.program, a.program, count(*) from a where a.program <> '' group by 2
      union all select 'yearLevel', a.year_level::text, 'Year ' || a.year_level, count(*) from a where a.year_level is not null group by 2, 3
      union all select 'section', a.section, a.section, count(*) from a where a.section <> '' group by 2
      union all select 'subject', a.subject_code, a.subject_code, count(*) from a where a.subject_code <> '' group by 2
      union all select 'term', a.academic_year || '|' || a.semester, a.academic_year || '|' || a.semester, count(*) from a where a.academic_year <> '' and a.semester <> '' group by 2
      union all select 'kind', a.kind, a.kind, count(*) from a group by 2),
    r as (select d.*, row_number() over (partition by d.dim order by d.n desc, d.label) as rank from d)
    select jsonb_build_object(
      'from', v_from, 'to', v_to, 'unit', v_unit,
      'totals', (select jsonb_build_object('submitted', count(*), 'open', count(*) filter (where not public.appeal__is_closed(a.status)),
                    'approved', count(*) filter (where exists (select 1 from public.appeal_status_history h where h.appeal_id = a.id and h.to_status = 'approved')),
                    'rejected', count(*) filter (where a.status = 'rejected'), 'resolved', count(*) filter (where a.status = 'resolved'),
                    'escalated', count(*) filter (where exists (select 1 from public.appeal_status_history h where h.appeal_id = a.id and h.to_status = 'escalated')),
                    'reopened', count(*) filter (where exists (select 1 from public.appeal_status_history h where h.appeal_id = a.id and h.to_status = 'reopened')),
                    'overdue', count(*) filter (where exists (select 1 from public.appeals o where o.id = a.id and public.appeal__overdue(o))),
                    'medianHours', round((percentile_cont(0.5) within group (order by extract(epoch from a.closed_at - a.submitted_at) / 3600)
                                            filter (where public.appeal__is_closed(a.status) and a.closed_at is not null and a.legacy_reference is null))::numeric, 1)) from a),
      'trend', (select jsonb_agg(jsonb_build_object('at', greatest(s.d::date, v_from), 'n', (select count(*) from a where date_trunc(v_unit, a.day::timestamp) = s.d)) order by s.d)
                  from generate_series(date_trunc(v_unit, v_from::timestamp), date_trunc(v_unit, v_to::timestamp), ('1 ' || v_unit)::interval) as s(d)),
      'by', (select coalesce(jsonb_object_agg(q.dim, q.v), '{}'::jsonb) from (
               select r.dim, jsonb_build_object('total', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object('key', r.key, 'label', r.label, 'n', r.n) order by r.rank) filter (where r.rank <= 100), '[]'::jsonb)) as v
                 from r group by r.dim) q)));
end;
$$;

-- ---------------------------------------------------------------------
-- D. The bell: an alert about several appeals opens the list of suggestions
-- ---------------------------------------------------------------------
create or replace function public.admin_list_notices()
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
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'priority', n.priority, 'title', n.title, 'body', n.body, 'at', n.created_at,
                 'read', r.notification_id is not null, 'appealRef', a.reference, 'view', n.view) order by n.created_at desc)
               from (select * from public.admin_notifications x where x.for_admin is null or x.for_admin = v_me order by x.created_at desc limit 50) n
               left join public.admin_notification_reads r on r.notification_id = n.id and r.admin_email = v_me
               left join public.appeals a on a.id = n.appeal_id), '[]'::jsonb),
    'unread', (select count(*) from public.admin_notifications n
                where (n.for_admin is null or n.for_admin = v_me)
                  and not exists (select 1 from public.admin_notification_reads r where r.notification_id = n.id and r.admin_email = v_me)),
    'overdue', (select count(*) from public.appeals a where public.appeal__overdue(a)));
end;
$$;

-- ---------------------------------------------------------------------
-- Grants (the rate rule /rpc/admin_%appeal% from 20270102 covers the writes)
-- ---------------------------------------------------------------------
revoke all on function public.appeal__people(uuid[]) from public, anon, authenticated;
revoke all on function public.appeal__suggest(text) from public, anon, authenticated;
revoke all on function public.appeal__group_json(uuid[]) from public, anon, authenticated;
revoke all on function public.appeal__common_words(uuid[]) from public, anon, authenticated;
revoke all on function public.appeal__incident_ids(uuid) from public, anon, authenticated;
revoke all on function public.appeal__alert_related(uuid) from public, anon, authenticated;
revoke all on function public.appeal__on_related() from public, anon, authenticated;
revoke all on function public.appeal__incident_link(uuid, jsonb, text) from public, anon, authenticated;
revoke all on function public.admin_related_appeals(jsonb) from public, anon, authenticated;
revoke all on function public.admin_dismiss_related_appeals(jsonb) from public, anon, authenticated;
revoke all on function public.admin_save_appeal_monitor(jsonb) from public, anon, authenticated;
revoke all on function public.admin_list_appeal_incidents(jsonb) from public, anon, authenticated;
revoke all on function public.admin_open_appeal_incident(text) from public, anon, authenticated;
revoke all on function public.admin_save_appeal_incident(jsonb) from public, anon, authenticated;
revoke all on function public.admin_link_appeal_incident(jsonb) from public, anon, authenticated;
revoke all on function public.admin_reply_appeal_incident(jsonb) from public, anon, authenticated;
revoke all on function public.admin_appeal_related(text) from public, anon, authenticated;
revoke all on function public.admin_appeal_sections(jsonb) from public, anon, authenticated;
revoke all on function public.admin_appeal_report(jsonb) from public, anon, authenticated;
revoke all on function public.admin_list_notices() from public, anon, authenticated;

grant execute on function public.admin_related_appeals(jsonb) to authenticated, service_role;
grant execute on function public.admin_dismiss_related_appeals(jsonb) to authenticated, service_role;
grant execute on function public.admin_save_appeal_monitor(jsonb) to authenticated, service_role;
grant execute on function public.admin_list_appeal_incidents(jsonb) to authenticated, service_role;
grant execute on function public.admin_open_appeal_incident(text) to authenticated, service_role;
grant execute on function public.admin_save_appeal_incident(jsonb) to authenticated, service_role;
grant execute on function public.admin_link_appeal_incident(jsonb) to authenticated, service_role;
grant execute on function public.admin_reply_appeal_incident(jsonb) to authenticated, service_role;
grant execute on function public.admin_appeal_related(text) to authenticated, service_role;
grant execute on function public.admin_appeal_sections(jsonb) to authenticated, service_role;
grant execute on function public.admin_appeal_report(jsonb) to authenticated, service_role;
grant execute on function public.admin_list_notices() to authenticated, service_role;
