# Appeal & Resolution Center: inspection and implementation plan

Status: **Approved 2026-12-16. Phase 1 (Student Portal) is built and tested locally, and waits for review. Nothing is applied to the live database.**
The inspection read the repository and its migrations. The live database was not queried, so row counts are unknown.

## 1. What exists today

| Area | State | Consequence |
|---|---|---|
| Teacher → Super Admin appeals (`teacher access/appeals.html`, `Central management/appeals.html`) | **Live.** `academic_teacher_appeals`, `teacher_portal_*_appeal`, `admin_*_teacher_appeal*` | Extend this. A second, parallel teacher module would be a duplicate. |
| Student `appeal.html` | Gmail-change form only, and **its backend exists only in the mock**. In live mode it ends in "not migrated to Supabase yet". | Students have no working appeal today. |
| Student Notifications page | **No live backend** (`listNotifications` is not in either live adapter) | Student appeal alerts need a new table. It also makes this page work. |
| Teacher notifications | Live: `academic_teacher_notifications` | Reuse, with one new column. |
| Super Admin bell | Markup exists, hidden until a live adapter is available | Add the live adapter. |
| Attachments | Teacher appeals store only a file *name*. Private-bucket pattern is live for announcements | Reuse the pattern with a new private bucket. |
| Audit | `admin_activity` is append-only by trigger | Reuse `admin__log`. |
| Class, teacher and student links | `academic_enrollments` → `academic_classes` → `academic_assignments` (teacher, subject, program, year, section, term) | Enough to verify membership and find the assigned teacher. |

Limits of the current teacher appeal, against the brief:

- history is a JSON column that can be rewritten
- replies are possible only when information is requested
- no internal notes and no reopening
- no real attachments
- references look like `TAP-XXXXXX`

## 2. Security model

Same as the rest of the application:

- Every new table has RLS on and **no grants to browsers**. Nobody can read or write a table directly.
- Access is only through `SECURITY DEFINER` functions. Each first resolves the caller from the session (`academic__student_id()`, `academic__teacher_id()`, `admin__me()`), then checks that caller against the specific appeal. An ID sent by the page is never trusted as identity.
- Attachments are protected by real Storage RLS policies that call the same access check.
- Messages, status history and investigation entries are append-only by trigger.

### Who can read each message channel

| Channel | Submitter | Confirmed participants | Assigned teacher | Super Admin |
|---|---|---|---|---|
| `shared` | yes | yes | yes | yes |
| `student_admin` | yes | no | no | yes |
| `teacher_admin` | no | no | yes | yes |
| `teacher_note` (internal assessment) | no | no | yes | yes |
| `admin_note` (investigation) | no | no | no | yes |

On a teacher's own appeal only `shared` (teacher and Super Admin) and `admin_note` are used.

## 3. Tables

| Table | Purpose and main columns |
|---|---|
| `appeal_categories` | `key` PK, `audience` (student/teacher), `label`, `active`, `sort`, `route` (teacher/admin), `requires_admin`, `teacher_days`, `admin_days`. Super Admin edits them. Used categories are switched off, never deleted. |
| `appeal_counters` | (`prefix`, `year`) PK, `last_number`. Row lock gives unique, sequential references. |
| `appeals` | `id` uuid PK, `reference` unique, `legacy_reference`, `kind` (individual/group/section/teacher), `category`, `student_id` or `teacher_id` (exactly one), `assigned_teacher_id`, `class_id`, `exam_id`, snapshot of program/year/section/subject/term, `unverified_class_text`, `description`, `incident_date`, `contact_method`, `requested_action`, `status`, `needs_admin`, `assigned_admin`, `verification`, `due_at`, `version`, timestamps |
| `appeal_participants` | (`appeal_id`, `student_id`) PK, `state` (invited/confirmed/declined), `is_representative`, `responded_at` |
| `appeal_messages` | `appeal_id`, `channel`, author role and ID, `response_type`, `body`, `at`. Append-only. |
| `appeal_attachments` | `appeal_id`, `message_id`, `channel`, `object_path` unique, name, type, size, uploader |
| `appeal_status_history` | `from_status`, `to_status`, actor, `reason`, `at`. Append-only. |
| `appeal_assignments` | teacher or administrator assigned, by whom, why, when. Append-only. |
| `appeal_investigations` | The seven Issue Verification fields plus `verification`. Each save is a new revision. |
| `appeal_incidents`, `appeal_incident_links` | Consolidated incident and its linked appeals (linked by, reason, unlinked at). Linking never edits or deletes an appeal. |
| `student_notifications` | Same shape as the teacher table, plus `appeal_id` |
| `admin_notifications`, `admin_notification_reads` | Shared alerts with read state per administrator |

Change to an existing table: `academic_teacher_notifications` gets a nullable `appeal_id`.
Storage: private bucket `appeal-files`. PDF, PNG, JPEG and DOCX; 10 MB each; 5 per message. Registered evidence cannot be deleted by its uploader.

Indexes cover the queues (`status, due_at`), the assigned teacher, the submitter, and the grouping key (`category, class_id, submitted_at`).

### References

`STU-APL-2026-000001`, `GRP-APL-2026-000001`, `TCH-APL-2026-000001`. The year is the Philippine calendar year. Section appeals use `GRP` because the brief lists three prefixes; `kind` tells them apart.

## 4. Lifecycle

Status changes happen only inside functions, and each one writes history.

| From | Action | By | To |
|---|---|---|---|
| (new) | Submit | Student, teacher | Submitted |
| Submitted | Open / start review | Assigned teacher | Under Teacher Review |
| Under Teacher Review | Ask for information | Teacher | Awaiting Student Response |
| Awaiting Student Response | Reply | Student | The review that asked: Under Teacher Review or Under Investigation |
| Submitted, Under Teacher Review, Awaiting Student Response | Escalate (reason required) | Teacher | Escalated |
| Under Teacher Review | Resolve | Teacher, only if `needs_admin` is false | Resolved |
| Escalated; Submitted (admin-routed) | Investigate | Super Admin | Under Investigation |
| Under Investigation | Ask for information | Super Admin | Awaiting Student / Awaiting Teacher Response |
| Awaiting Teacher Response | Reply | Teacher | Awaiting Admin Response |
| Under Investigation | Follow-up from student or teacher | Student, teacher | Awaiting Admin Response |
| Under Investigation, Awaiting Admin Response | Decide (reason required) | Super Admin | Approved / Rejected |
| Approved, Under Investigation, Awaiting Admin Response | Resolve | Super Admin | Resolved |
| Resolved, Rejected | Reopen (reason required) | Super Admin; the submitter may *request* it | Reopened |
| Reopened | Investigate | Super Admin | Under Investigation |

`needs_admin` becomes true on escalation or from the category, and never returns to false. That is how a teacher is prevented from closing an escalated case.

**Approving an appeal does not change a grade, enrollment or assignment.** The correction is made in its own module, where it is already validated and audited. The decision's recommended action says what to do.

## 5. Rules that need care

1. **Teacher-related concerns go straight to Super Admin.** Sending a complaint about a teacher to that teacher would expose the student. The teacher is not notified and cannot see it.
2. **Class access problems often have no class to select,** because the student is not enrolled. The student types the subject and section, it is stored as *unverified*, and the case goes to Super Admin, who can assign a teacher.
3. **A student who cannot sign in cannot use this center.** It requires an active enrolled account. They still need the registrar.
4. **Group appeals:** the representative picks classmates from the verified roster (names only, through an opaque key, never Student IDs). Each is *invited* and counts as affected only after confirming.
5. **Section appeals:** any student actively enrolled in that class may submit. Eligible classmates see the category, subject and a short summary, and can confirm. No one is added automatically.
6. **Grade correction stays with the teacher** unless escalated.
7. **Overdue** is calculated when a page loads, because no scheduler is installed. Default limits are 3 days for teachers and 5 for Super Admin, editable per category.

## 6. Related-appeal detection (Phase 4)

A cluster is suggested when at least 3 different students report the same category, for the same class or section and term, within 14 days. Description similarity (`pg_trgm`) only raises the ranking. Both numbers are settings.

Suggestions never merge, link or change an appeal. Super Admin reviews a cluster, chooses the appeals, and writes why they are related before an incident is created.

## 7. Existing teacher appeals

1. Copy each `academic_teacher_appeals` row into the new tables as a `TCH-APL` case and keep its `TAP-` code in `legacy_reference`, so old links and searches still work.
2. Map statuses: submitted → Submitted; under-review → Under Investigation; info-requested → Awaiting Teacher Response; the rest unchanged.
3. Switch both pages to the new functions, and make the old write functions refuse with a clear message.
4. Keep the old table untouched. Nothing is deleted.

## 8. Files

**New**

- `supabase/migrations/20261231000000_appeal_center.sql` and later phase files
- `teacher access/student access/appeals.html`, `teacher access/student access/css/appeals.css`, `js/appeals-center.js`
- `teacher access/student-appeals.html`, `teacher access/js/pages/student-appeals.js`
- `tests/appeals/*`

**Changed**

| File | Change |
|---|---|
| `js/config.js`, `js/components/app-shell.js` | Route and sidebar item "Help & Appeal Center"; the duplicate Help entry leaves the account menu |
| `teacher access/student access/help.html` | Linked from the new center; its content stays |
| `js/services/portal-academic-api.js` | New functions and the appeal file bucket (no separate `appeals-api.js` was needed) |
| `js/classroom/classroom-live-academic.js`, `js/classroom/classroom-ui.js`, `js/notifications.js` | Live student notifications with appeal links |
| `js/security/access-policy.js` | `appeal.review`, `appeal.escalate` for teachers; `appeal.decide` stays Super Admin only |
| `teacher access/js/teacher-config.js`, `components/teacher-shell.js`, `components/teacher-ui.js`, `services/teacher-api.js`, `services/teacher-live-portal.js`, `pages/appeals.js` | Student appeal inbox as a separate page; "Appeal Center" becomes "My Appeals" with the new fields |
| `Central management/js/admin-api.js`, `admin-live.js`, `admin-shell.js`, `pages/appeals.js`, `appeals.html` | "Teacher Appeals" becomes "Appeal Management"; live bell |
| `tests/teacher/portal-gaps.test.js`, `tests/teacher/teacher-portal-live.test.js`, `tests/security/access-policy.test.js` | Updated for the new names and permissions |

`appeal.html` (Gmail change) stays as it is.

Rate limits are added for the new submit and reply functions. New Super Admin function names must not contain a second "admin", because the existing `/rpc/admin_%admin%` rule would limit them to 15 calls per 10 minutes.

## 9. Phases

| Phase | Delivers | Migration |
|---|---|---|
| 1 | Core tables, student submission, tracking, participants, attachments, student notifications | `20261231000000` |
| 2 | Teacher inbox, assessment, escalation; teacher's own appeals; copy of existing appeals | `20270101000000` |
| 3 | Super Admin dashboard, investigation, responses, decisions, categories, bell | `20270102000000` |
| 4 | Related appeals, incidents, analytics and reports | `20270103000000` |
| 5 | Security, concurrency and volume testing; fixes | Only if needed |

**Phases 1 to 3 should be built and reviewed one at a time but go live together.** If Phase 1 were live alone, students could submit appeals that no one can open.

### Checks before any push

Every migration is applied with all earlier ones to a local test database, then exercised as student, teacher and Super Admin:

- another student, another teacher and a signed-out caller are refused on every function and file
- a student outside a class cannot submit for it or be added to it
- a teacher cannot see `student_admin` or `admin_note` messages, or resolve an escalated case
- every status change not listed in section 4 is refused
- history and messages cannot be updated or deleted
- a repeated submit creates one appeal
- parallel submissions get unique references. This needs a real PostgreSQL server; the local test database handles one connection at a time.
- lists stay paged and quick with several thousand appeals
- the existing test suite still passes

## 10. Not included

- E-mail notifications. They depend on the SMTP secrets that are still pending for sign-in codes. In-system alerts come first, as the brief says.
- Automatic correction of grades, enrollments or assignments.
- Administrator levels. All active Super Admins have equal access; assignment shows who is responsible.

## 11. Decisions

All three were approved on 2026-12-16. Pushing to the live database still needs its own approval.

1. Approve the new tables, the new column, the storage bucket and the functions in sections 3 and 4.
2. Approve copying existing teacher appeals into the new tables (section 7).
3. Confirm that teacher-related concerns bypass the teacher (section 5, rule 1).
