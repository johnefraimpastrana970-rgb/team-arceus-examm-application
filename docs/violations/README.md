# Examination & Quiz Violation Monitoring

Real-time report of restriction events recorded while students take quizzes and examinations.
Migration: `supabase/migrations/20270104000000_exam_violations.sql` (**not yet applied to the live project**).

## Where it is

| Who | Where | What they can do |
|---|---|---|
| Teacher | Sidebar → **Violation Monitoring** (`teacher access/violations.html`); links from Live Monitoring cards and Grades | Their own quizzes and examinations only: report, filters, history, reviews, Excel/CSV export |
| Student | Help & Appeals → an appeal → **Recorded exam events** | Attach their own records (up to 50) to their own open appeal |
| Teacher | Student appeal detail → **Recorded exam events** | See attached records from their own assessments, linked to the report |
| Super Admin | Security Center → **Violation reports** (`?view=violations`); appeal detail → **Recorded exam events** | Every assessment: summary, report, history, findings, export |

The report always starts with these columns, in this order: **Name | Student ID | Violation Type | Timestamp**.
Exports keep that order, then add Assessment, Assessment Type, (Class, Teacher for the Super Admin), Repeat, Details, Review, Event ID.

## How it works

- **One log.** The existing `academic_exam_integrity_events` table was extended (decision 1). The server fills in name, student ID,
  account, class, assessment type and time. Nothing comes from the browser except the kind, a short sanitised detail (such as `Ctrl+T`) and a repeat count.
- **Records are permanent.** Students cannot change or delete them. The only update allowed is a cascaded key change.
  Reviews (`academic_exam_violation_reviews`) and appeal links (`appeal_violation_links`) are separate append-only tables.
- **New kinds:** copy, cut, paste, drop, right-click, restricted shortcut, repeated (added automatically at 3, 5 and 10 records),
  session interrupted (offline over 60 s, or the exam opened in another tab), and unauthorized access (the server re-checks each refusal).
  The existing **Warnings** counts include them (decision 3).
- **Student exam page:** blocked actions are reported from the existing handlers in `js/classroom/exam-lockdown.js`, so no listener was added.
  Same-kind events are grouped for 3 s. They still add no warning and show no shield.
- **Realtime** (decision 2). A trigger sends a signal with no names to the private topics `violations:exam:<id>` and `violations:admin`.
  Pages then read the rows again through the RPCs, so a reconnect cannot duplicate a row.
  Without Realtime the pages check every 20 s, plus once every 60 s and whenever the tab becomes visible again.
  Client: `js/services/realtime-channel.js`; CSP `connect-src` allows `wss://pqmtkrteoelkwoodourq.supabase.co` on the two report pages.
- **Fairness.** A record is not a finding and never changes a grade. Window focus, pointer, split screen, page left and session
  interruptions are labelled "may be technical". A teacher review needs a note for "Needs follow-up" and "Confirmed"; a Super Admin finding always needs a note.
- **Audit.** Opening the report (at most once an hour), each export, each review and each appeal attachment are logged
  (`academic_audit_events` / `admin_activity`).
- **Excel** files are written by `js/shared/xlsx-writer.js`, with no outside library. Cells are text or numbers, never formulas.
  In CSV, values that start with `= + - @` get a leading apostrophe.

## Tests (2026-12-18)

- Unit tests: 248/248 (`tests/teacher/violations.test.js` covers wiring, column order, xlsx/CSV, key labels, the API and the migration).
- Database smoke on PGlite with all migrations, with these results:
  - recording with server identity;
  - records closed to browsers;
  - signals reach only the exam's teacher and Super Admins;
  - filters, sorting and paging;
  - reviews, logging, access-denied re-checks and appeal links;
  - the old views still work.
  The other five smokes still pass. The security smoke's only findings are timing warnings from its 20,000-appeal load test.
  Those warnings also appear without this migration, so they come from the machine.
- Browser e2e (headless Edge, real pages, PGlite):
  - teacher report: columns, repeat highlight, filters, a new record appearing without a reload, history and review, Excel/CSV exports, and the phone layout;
  - the student attaching records;
  - the teacher and Super Admin appeal panels;
  - the Security Center report and finding;
  - the overview, which still works.

## Going live

1. Push `20270104000000_exam_violations.sql` (needs approval).
2. Check: RLS on the 2 new tables with no table grants; nothing executable by `anon`; the `realtime.messages` policy "violation monitors receive" exists.
3. In Supabase → Realtime, make sure private channels are allowed. Otherwise the pages fall back to checking every 20 s.
