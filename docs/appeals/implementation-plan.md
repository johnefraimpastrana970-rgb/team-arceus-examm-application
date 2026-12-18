# Appeal & Resolution Center: inspection and implementation plan

Status: **All 5 phases are done and live. The plan was approved 2026-12-16, and Phase 5 testing passed 2026-12-17 and 2026-12-18, including simultaneous requests on a real PostgreSQL server. On 2026-12-18 migrations 20261231 to 20270103 were applied to the live database with the user's approval, and then the pages were pushed.**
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
| `appeal_incidents`, `appeal_incident_links`, `appeal_incident_events` | Consolidated incident (`INC-2026-000001`), its linked appeals (linked by, unlinked by, when) and an append-only history with the reasons. An appeal is in one incident at a time. Linking never edits or deletes an appeal. |
| `appeal_monitor_settings`, `appeal_suggestions` | When to suggest related appeals; which suggestions were announced or dismissed, by whom and why |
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
| Submitted, Under Teacher Review, Awaiting Student Response | Take over (reason required) | Super Admin | Under Investigation |
| Escalated; Submitted (admin-routed) | Investigate | Super Admin | Under Investigation |
| Under Investigation | Ask for information | Super Admin | Awaiting Student / Awaiting Teacher Response |
| Awaiting Teacher Response | Reply | Teacher | Awaiting Admin Response |
| Under Investigation | Follow-up from student or teacher | Student, teacher | Awaiting Admin Response |
| Under Investigation, Awaiting Admin Response | Decide (reason required) | Super Admin | Approved / Rejected |
| Approved, Under Investigation, Awaiting Admin Response | Resolve | Super Admin | Resolved |
| Resolved, Rejected | Reopen (reason required) | Super Admin; the submitter may *request* it | Reopened |
| Resolved, Rejected, with a request to reopen | Keep closed (reason required) | Super Admin | unchanged; the answer is sent |
| Reopened | Investigate | Super Admin | Under Investigation |

Rejecting needs a saved investigation whose result is not *Unverified* or *Needs more investigation*.

`needs_admin` becomes true on escalation, when a Super Admin takes over, or from the category, and never returns to false. That is how a teacher is prevented from closing an escalated case.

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

A group is suggested when at least 3 different people report the same category within 14 days, for the same class, the same section and term, or the same subject and term. People are the senders and the classmates who confirmed. Both numbers are settings. The same category in several classes is suggested when twice as many people report it, except for categories that say nothing about the problem, such as "Other". A wider group is hidden when a narrower one already covers 80% of its people.

Words that at least half of the descriptions share are shown as a hint. They do not change what is suggested, so no text-similarity extension is needed.

Rules:

- A suggestion is calculated each time from the appeals. It never merges, links or changes one, and the page does not say that the cause is the same.
- Super Admins get one bell alert per group and period. The check runs at the end of the submission and can never stop it.
- A Super Admin ticks the appeals (none is ticked in advance) and writes how the relation was verified before an incident exists. "Not related" hides a group, with a reason, until someone else reports the same.
- One message can go to every open appeal of an incident. Each appeal gets its own message, status and history under its normal rules. One that cannot take it is skipped and listed. Nothing is closed if its student or teacher added something after the page was opened.
- Resolving an incident does not close its appeals. Closing them is a separate action.
- Students and teachers never see incidents.
- Reports contain figures only. The CSV has no names or numbers of people.

## 7. Existing teacher appeals

1. Copy each `academic_teacher_appeals` row into the new tables as a `TCH-APL` case and keep its `TAP-` code in `legacy_reference`, so old links and searches still work.
2. Map statuses: submitted → Submitted; under-review → Under Investigation; info-requested → Awaiting Teacher Response; the rest unchanged.
3. Switch both pages to the new functions, and make the old write functions refuse with a clear message.
4. Keep the old table untouched. Nothing is deleted.

## 8. Files

**New**

- `supabase/migrations/20261231000000_appeal_center.sql` and later phase files
- `teacher access/student access/appeals.html`, `teacher access/student access/css/appeals.css`, `js/appeals-center.js`
- `teacher access/student-appeals.html`, `teacher access/js/pages/student-appeals.js`, `teacher access/js/components/teacher-appeal-ui.js` (also used by Central Management)
- `Central management/js/pages/appeals-monitor.js` (related problems, incidents and reports)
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
| `Central management/js/admin-api.js`, `admin-live.js`, `admin-mock.js`, `admin-shell.js`, `ops/admin-ops-api.js`, `pages/appeals.js`, `appeals.html` | "Teacher Appeals" becomes "Appeal Management"; live bell. A page left open for more than an hour keeps its renewed session. |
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
| 5 | Security, concurrency and volume testing; fixes | None: the two fixes are in `20270102000000` and `20270103000000` |

**Phases 1 to 3 should be built and reviewed one at a time but go live together.** If Phase 1 were live alone, students could submit appeals that no one can open.

### Checks before any push

Every migration is applied with all earlier ones to a local test database, then exercised as student, teacher and Super Admin:

- another student, another teacher and a signed-out caller are refused on every function and file
- a student outside a class cannot submit for it or be added to it
- a teacher cannot see `student_admin` or `admin_note` messages, or resolve an escalated case
- every status change not listed in section 4 is refused
- history and messages cannot be updated or deleted
- a repeated submit creates one appeal
- parallel submissions get unique references (checked on a local PostgreSQL 17.12 server)
- lists stay paged and quick with several thousand appeals
- the existing test suite still passes

### Phase 5 results (2026-12-17, local test database)

| Check | Result |
|---|---|
| Row security and grants, with Supabase's open default privileges switched on | No appeal table can be read or written from a browser. Visitors can call no appeal function. |
| Wrong role, unknown account, signed out | Refused by every function |
| Someone else's appeal, file or notification; an account switched off while signed in | Refused |
| Group members | Yourself, made-up keys, student numbers, other classes and people who left are refused. Listed classmates count, and can read the appeal, only after they confirm. |
| Duplicates | The same problem points to the open appeal. The same request sent twice creates one appeal. |
| Notifications | 14 events checked: only the intended people are told, and internal or private text reaches nobody else. |
| History and audit | Cannot be changed or removed. Each action writes one audit entry, and a refused request leaves no trace. |
| Odd input | Refused with a clear code. A request body that is not an object at all is refused with a technical message; the pages never send one. |
| 20,000 appeals and 60,000 messages | Lists 0.6 to 0.8 s, a one-year report 1.4 s, opening or sending one appeal under 0.1 s |
| Simultaneous requests on a real server | Passed on 2026-12-18, three runs on a local PostgreSQL 17.12 server with test data only. See below. |

### Simultaneous requests (2026-12-18, local PostgreSQL 17.12)

Each request had its own connection, and all were sent at the same moment.

| Situation | Result |
|---|---|
| 60 students in one class send an appeal | All 60 saved, 60 different references |
| The same request sent 8 times (double-click), 5 rounds | One appeal each time; every copy gets the same answer |
| The same problem sent with 6 different keys, 5 rounds | One appeal each time; the others point to it |
| A teacher resolves while the Super Admin takes over, 20 rounds, sometimes with a student reply | Never both. The loser gets a clear "reload" or "closed" message. When the student's reply comes first, both are asked to read it. Status and history always match the winner. |
| 40 classmates confirm a group appeal, 10 of them twice | 41 confirmed (with the representative), nobody counted twice |
| 20 submits from one person | Exactly 10 allowed, 10 refused by the hourly limit |
| Two incident replies, 30 student replies, 8 single answers and an unlink | All succeed |
| 40 new appeals in a category with 300 recent ones (the 10-second check) | All saved |
| Overall | No deadlocks, no technical errors, no gaps in the history |

Note: submits wait for each other while a reference number is issued, about 85 ms each. With 30 at the same moment the last one waits about 2.6 s, and with 60 about 4.3 s. Nothing is lost or duplicated. This is the usual cost of gap-free reference numbers, so it was left as it is.

Fixed:

1. The related-appeal check ran for every new appeal while the lock of the reference numbers was held. With 300 or more recent appeals in a category it now runs at most once every 10 seconds. The list of suggestions is always calculated live.
2. Files could be uploaded to an open appeal without limit if they were never attached. The limit is now 20 unattached files per person and appeal.

## 10. Not included

- E-mail notifications. They depend on the SMTP secrets that are still pending for sign-in codes. In-system alerts come first, as the brief says.
- Automatic correction of grades, enrollments or assignments.
- Administrator levels. All active Super Admins have equal access; assignment shows who is responsible.

## 11. Decisions

All three were approved on 2026-12-16. The user approved the push to the live database on 2026-12-18.

1. Approve the new tables, the new column, the storage bucket and the functions in sections 3 and 4.
2. Approve copying existing teacher appeals into the new tables (section 7).
3. Confirm that teacher-related concerns bypass the teacher (section 5, rule 1).
