# Masterlist Imports

Central Management → User Administration → **Masterlist Imports**
(`Central management/imports.html`). Live: every step runs in Supabase
database functions. Needs migration `20261210000000_masterlist_imports.sql`
(after `20261209000000_hardening.sql`); see `docs/supabase-setup.md`.

## Workflow

1. **Choose file.** Drop or pick a `.csv` or `.xlsx` file. It is read in the
   browser; nothing is uploaded at this point.
2. **Match columns.** Columns are matched to fields by their heading (for
   example "Student No." → Student ID). The heading row is found
   automatically, even below a title row, and can be changed. If two columns
   look like the same field (for example "Email" and "Gmail"), neither is used
   until the administrator picks one. Mappings can be saved and reused.
3. **Review check.** The rows are sent to `admin_import_preview`, which checks
   every row against the masterlist as it is now and stores the result as a
   batch. **Nothing is saved to the masterlist.** Each row is marked New, Will
   update, Already up to date, Duplicate / conflict, or Invalid, with reasons.
4. **Confirm.** `admin_import_commit` applies the New and Will update rows.
   Each row is checked again first. A row whose data changed since the check
   is marked Failed and the other rows still import. If two people would end
   up with the same email, the whole import is undone. A check can be applied
   only once: retrying after a timeout returns the stored result.

The **Import history** lists every check and import, filterable by masterlist,
status and date (Philippine time). Each import can be opened and downloaded
as a CSV report.

## Rules

- Rows are matched by Student ID / Employee ID. Imports add and update only.
  **Nobody is deleted or deactivated because they are missing from a file.**
- Optional fields that are not matched, and blank optional cells, keep the
  current value. Clearing a value is done by editing the record. Without a
  Status column, existing records keep their status and new records start as
  Enrolled (students) / Active (teachers).
- Email must end in `@gmail.com` or `@icct.edu.ph` and be unique across both
  masterlists and portal sign-in emails.
- Program, Department and Title may not start with `=`, `+`, `-` or `@`
  (spreadsheet formula injection). Exports and reports also prefix such
  values with `'`.
- Teacher imports that set an Active teacher to another status show a warning
  before confirming. That teacher can no longer sign in to the Teacher Portal.
- Importing the exact same file again shows a warning with the earlier date.
- One import per masterlist type runs at a time (advisory lock).

## Fields

| Student | Teacher |
| --- | --- |
| Student ID\*, Last name\*, First name\*, Middle name, Program\*, Department, Year level\*, Section\*, Academic year, Semester, Status, Email\* | Employee ID\*, Honorific, Last name\*, First name\*, Middle name, Title\*, Department\*, Status, Email\* |

\* required. Instead of separate name columns, a single "Last, First Middle"
column can be used. Academic year accepts `2026-2027`, `AY 2026–2027` and
`2026/2027`. Semester accepts `1st`, `First Semester`, `2`, `Summer`, and similar.

## Limits

| | |
| --- | --- |
| File size | 5 MB (`importMaxBytes`) |
| Rows | 5,000 students / 2,000 teachers per file (enforced by the database) |
| XLSX | ≤ 40 MB once unzipped and ≤ 2,000 zip parts. Encrypted, ZIP64, `.xls` and macro (`.xlsm`) files are refused. |
| Formulas | Never evaluated. The value Excel last saved is used. |
| Check validity | 24 hours, then check the file again |

## Security

- New tables (`masterlist_import_batches`, `masterlist_import_rows`,
  `masterlist_column_templates`) have RLS on and no browser grants. They are
  reached only through `admin_*` SECURITY DEFINER functions, which call
  `admin__me()` (confirmed Super Admin) first.
- The browser uses only the public anon key and the admin's session token.
  No service-role key is involved.
- Staged row values (`payload`) are erased once an import is applied or
  cancelled, and for expired checks by `maintenance_purge_expired()`. History
  keeps counts, IDs and problem messages.
- Every check, import, cancel and mapping change is written to the
  append-only activity log.

## Not included

- **Teacher class-list imports.** Deferred: teachers have no Supabase
  sessions yet, and classes are not in the database. Teacher uploads can never
  change the central Student Masterlist.
- Automatic deactivation of people missing from a file (by design).
- Old `.xls` files and Google Sheets links (save as `.xlsx` or CSV).

## Tests (run locally, not against Supabase)

- `admin_import_*` SQL: 82 checks in PGlite (Postgres compiled to WASM) against
  all four migrations. Covered: prerequisite check, existing data kept,
  re-runnable, privileges, RLS, every row status, commit and retry, absent and
  blank fields, email swaps, changed-after-check rows, full rollback on
  conflict, expiry and cleanup, cancel, teacher import, limits, templates, old
  API compatibility, history filters, email domains, export columns, formula
  rejection, append-only log.
- File reader and column matching: 39 checks in Node 20 with generated
  `.xlsx` files (shared and inline strings, rich text, formulas, error cells,
  sparse rows) and hostile files (zip bomb with a false size, encrypted,
  macros, not a zip), plus CSV quoting, `;` delimiter and Windows-1252.
- Page flow (choose → match → review → confirm → result → history) checked
  in headless Edge with a stand-in adapter.

Timing: 5,000 rows took about 3 s to check and 13 s to import in PGlite
(single-threaded WASM). Checking and importing are set-based (no per-row
savepoints). Native Postgres should be several times faster, but this has not
been measured on Supabase. Note that Supabase stops any statement by
signed-in users after **8 s** by default. If a very large file times out, the
import is rolled back as a whole and nothing is half-applied; split the file
and import the parts. The page itself waits up to 120 s.
