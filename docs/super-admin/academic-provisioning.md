# Academic assignment and class provisioning

## What this adds

Central Management is the authority for academic assignments. Saving or
importing an assignment creates a `pending` record only. An administrator
approves it, then activates it. Activation provisions exactly one class and
one active joining code for that assignment. Teacher registration by itself
does not create a class.

The additive migration is
`supabase/migrations/20261213000000_academic_class_provisioning.sql`. It must
run after the identity, Central Management, hardening, and masterlist-import
migrations. It has **not** been applied to Supabase.

## Records and safety

- `academic_assignments` links an existing teacher to subject, program, year,
  section, academic year, and semester. A normalized unique key prevents
  duplicate assignments.
- `academic_classes` has one stable row per assignment. Revocation closes a
  class; it never deletes classes or enrollments.
- `academic_class_codes` retains code history. Codes are 12 random
  base-32 characters; a SHA-256 verifier supports lookup and authenticated
  server-side encryption lets the assigned teacher reveal the active code.
  Rotation revokes the old code but does not touch enrollments.
- `academic_enrollments` preserves withdrawn rows and prevents duplicate
  active membership.
- `class_provisioning_runs` records successful and failed attempts;
  `academic_audit_events` records assignment, code, and enrollment actions
  without storing the raw code.

All tables have RLS enabled and no browser table grants. Only authenticated
RPCs are granted. Admin RPCs call `admin__me()`. Teacher/student RPCs resolve
the portal identity from `auth.uid()` and re-check account and academic
status. Class-code possession is not enough: student program, year, section,
academic year, semester, and enrolled status must match the assignment.
Section comparison canonicalizes a section letter (for example `A`) to the
year/section suffix (for example `1A`) so it can match the existing roster
format `BSCE - 1A`.

The existing `class_masterlists` tables are teacher-uploaded roster lists,
not operational classes, and this migration leaves them unchanged.

## Assignment imports and activation

Use Central Management → Academic Assignments:

1. Add an assignment or load the CSV/XLSX template and map the required
   teacher, subject, program, year, section, and term columns.
2. Preview the server validation. The import report lists invalid rows and
   duplicates; a CSV report can be downloaded.
3. Confirm import. New rows are saved as Pending. The server validates again,
   uses an idempotency key, and does not create classes during import.
4. Approve an assignment, then activate it. Provisioning is transaction-safe
   and idempotent. If class/code creation fails, the assignment stays
   Approved and the page reports the error so activation can be retried.
5. Revoking closes the class and invalidates its active code while preserving
   historical records.

The existing import-batch history remains for student and teacher imports.
Assignment imports return a row-level report and write summary/audit records;
the submitted assignment rows are not retained as a separate import batch.

## Class-code encryption setup

Persistent code reveal requires Supabase Vault. Before applying the migration:

1. Enable the Supabase Vault extension if it is not already enabled.
2. Generate a cryptographically random key of at least 32 characters and
   store it in Vault under the exact name `academic_class_code_key`.
3. Keep the key out of the repository, browser configuration, migration SQL,
   import files, and audit records. Back it up in the institution's approved
   secret manager. Do not rotate or delete it without first re-encrypting
   existing codes.
4. Apply the existing migrations in their documented order, then apply
   `20261213000000_academic_class_provisioning.sql`. Do not deploy this
   migration until the institution reviews and approves it.

Provisioning and code reveal fail explicitly if Vault or the named secret is
missing. No fallback key is embedded in the application.

## Portal integration status

The first live portal slice uses the RPCs in this migration:

- Database-backed Student sessions can list enrolled academic classes, look
  up a joining code, and request enrollment. The server validates enrollment
  eligibility and records the join.
- Database-backed Teacher sessions can list assigned classes and reveal,
  rotate, or revoke class codes. Reveal and code changes are audited.
- Demo accounts continue to use their browser-only mock adapters. A
  database-backed session does not fall back to mock class or teacher API
  data; portal features not migrated yet fail with an explicit unavailable
  error.

The change is local only. This migration has not been applied to Supabase,
and no deployment or OTP email was triggered. Before live class operations
can succeed, apply the migration after the prerequisite migrations, configure
the Vault key above, and deploy the compatible `identifier-auth` function.
Class streams, schedules, notifications, and other portal APIs still need
live implementations; do not remove their demo adapters or switch the global
mode until those features have been migrated and verified.

## Examination lifecycle (local draft)

`supabase/migrations/20261215000000_examination_lifecycle.sql` adds the live
exam authoring, formal-exam Super Admin review, student attempt, grading, and
result-release RPCs. It depends on this migration plus the identity, Central
Management, and masterlist migrations. The exam migration is unfinished and
has not been validated or applied. Formal exams are reviewed in Central
Management → Academic Oversight. The owning teacher can release results only
after every submitted grade is finalized.

Live examination-code validation is not part of this migration; exams with
`codeRequired` enabled cannot be published yet. Do not treat this local SQL
draft as a production exam system.

## Rollback

Disable or revoke execute grants on the new RPCs to stop new provisioning
and joins. Keep generated classes, code history, enrollments, run records,
and audit records. Dropping tables or deleting historical records requires a
separate approval.
