# Supabase setup

The initial migration creates the private identity roster and the tables used
by the ID-to-email OTP Edge Function. A separate academic migration adds
assignment-backed classes, class codes, and student enrollment RPCs. The
Student and Teacher portals now use those RPCs for the first live class
enrollment slice; other portal APIs are not yet migrated and fail closed for
database-backed sessions. Demo accounts remain on the mock adapters during
rollout. Do not remove demo support or switch the global mode until the
remaining feature APIs and their security policies have been migrated and
verified.

Biometric features are disabled in the application pending separate
institutional approval. Do not collect or import biometric data; this setup
does not create biometric tables or storage.

## Environment files

| File | Used by | Committed? |
| --- | --- | --- |
| `%USERPROFILE%\.secrets\team-arceus\.env` (template: `.env.example`) | Supabase CLI, local scripts | No |
| `supabase/functions/.env` (template: `.env.example`) | Edge Function settings (`ALLOWED_ORIGINS` only, no secrets) | No |
| `js/supabase-config.js` | Browser (public URL + anon key only) | Yes |

The app has no build step, so the browser cannot read `.env`. Secrets
(`SUPABASE_SECRET_KEY`, `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`,
`SUPABASE_SERVICE_ROLE_KEY`) live **outside the project folder**, so that a
static server rooted at the project (a local dev server, for example) can
never serve them. Copy `.env.example` to `%USERPROFILE%\.secrets\team-arceus\.env`,
fill it in, and load it into a PowerShell session before running CLI commands:

```powershell
Get-Content "$env:USERPROFILE\.secrets\team-arceus\.env" |
  Where-Object { $_ -match '^\s*[A-Z_]+=.' } | ForEach-Object {
    $k, $v = $_ -split '=', 2; Set-Item "env:$($k.Trim())" $v.Trim()
  }
```

Do not put a `.env` holding secrets back in the project root. `supabase/functions/.env`
may stay in the project because it holds only the allowed origins; never add secret
values to it.

Push Edge Function secrets with
`supabase secrets set --env-file supabase/functions/.env`.

## Database

In Supabase, open **SQL Editor**, paste the contents of
`supabase/migrations/20261207000000_identity_auth.sql`, and run it.

Import approved roster rows privately into `public.portal_identities` using:

| Column | Requirement |
| --- | --- |
| `portal` | `student` or `teacher` |
| `external_id` | Student/Employee ID, uppercase and trimmed |
| `email` | Registered email, lowercase and trimmed |
| `display_name` | User's approved display name |
| `attributes` | Optional JSON object with approved profile fields |
| `active` | `true` for eligible accounts |

Do not expose roster data through the browser or commit real roster exports.

## Auth email

Configure Supabase Auth email delivery (preferably institutional SMTP) and set
the email OTP template to display the `{{ .Token }}` code. The function creates
Auth users only after matching an active roster identity, so public sign-ups
can remain disabled.

## Edge Function

Deploy `supabase/functions/identifier-auth/index.ts` as `identifier-auth`.
The function needs the platform-provided `SUPABASE_URL`,
`SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` variables. Never copy the
service-role key into frontend code or chat.

Set the `ALLOWED_ORIGINS` Edge Function secret to the exact origins serving the
app, comma-separated, for example:

```text
http://127.0.0.1:8080,http://localhost:8080,http://127.0.0.1:5500,http://localhost:5500,https://icct-engineering-exam-app.vercel.app
```

Port 5500 is VS Code Live Server's default. If the app is served from an origin
that is not listed, Student and Teacher sign-in show "Sign-in is not enabled for
this site address" and the browser console names the origin to add. After
editing `supabase/functions/.env`, apply it with:

```powershell
supabase secrets set --env-file supabase/functions/.env
```

### Vercel static deployment

The production deployment is at
`https://icct-engineering-exam-app.vercel.app`. The student panel is at
`/teacher%20access/student%20access/main.html`, the teacher panel at
`/teacher%20access/main.html`, and Central Management at
`/Central%20management/main.html`. The app is served directly from the
repository root; it has no build step.
Deploy from the project root with the Vercel CLI (`npx vercel`), then use
`npx vercel --prod` for production deployments. The repository currently has
no Git remote, so CLI deployments do not enable automatic Git deployments.
`.vercelignore` omits documentation, migrations, functions, tests, and local
development tooling from the public site.

The current Vercel origin is already in `supabase/functions/.env` and the
`identifier-auth` function is deployed with it. For another deployment, add its
exact origin (for example, `https://your-project.vercel.app`) to
`ALLOWED_ORIGINS`, apply the secret with
`supabase secrets set --env-file supabase/functions/.env`, and redeploy
`identifier-auth`. In **Authentication → URL Configuration**, add
`https://icct-engineering-exam-app.vercel.app/**` to the allowed redirect URLs
for Central Management password recovery. Preview deployment origins are
different; only allow them if sign-in is intentionally needed on previews.

This Vercel project was created with a direct folder upload and is not connected
to a Git remote. For later uploads, link the local folder to the existing Vercel
project once with `npx vercel link` and select `icct-engineering-exam-app`, then
deploy updates with `npx vercel --prod`.

With the Supabase CLI targeting this project, deploy the Edge Function using:

```powershell
supabase functions deploy identifier-auth --remote=pqmtkrteoelkwoodourq --no-verify-jwt
```

`--no-verify-jwt` is required because the function is called before the user
has a session. The function performs its own roster check, rate limit, and OTP
verification. Teacher sign-in uses this function for active roster identities
missing from the local demo roster. Open the app from an allowlisted HTTP origin
(for example `http://localhost:8080`); `file://` pages are rejected. Keep the
origin allowlist limited to the app's real origins.

### Student and Teacher sign-in email template

Student and Teacher sign-in emails **only an 8-digit code — never a link**.
The `identifier-auth` Edge Function sends that email itself through the app's
Gmail (SMTP); Supabase Auth email templates (Magic Link, Confirm signup) are
not used for portal sign-in at all, so editing them changes nothing.

How it works: the function provisions the roster identity as an
email-confirmed Auth user, asks Supabase Auth to *create* a code with
`auth.admin.generateLink` (this sends no email), emails the code with
`supabase/functions/identifier-auth/otp-email.mjs`, and later verifies it
server-side with `verifyOtp(type: "email")`.

Setup:

1. **Authentication → Providers → Email**: set **Email OTP Length = 8** and
   **Email OTP Expiration = 300** seconds. With any other length the function
   refuses to send and logs the reason.
2. Create a Google **App password** for the sending Gmail (Google Account →
   Security → 2-Step Verification → App passwords).
3. **Edge Functions → Secrets** (Dashboard), add:
   `SMTP_USER` = the Gmail address, `SMTP_PASS` = the app password,
   `SMTP_FROM` = e.g. `Icct Online Exam OTP <that Gmail>`. `SMTP_HOST`
   (`smtp.gmail.com`) and `SMTP_PORT` (`465`) are the defaults. Port 587 is
   blocked for Edge Functions; keep 465.
4. Redeploy: `supabase functions deploy identifier-auth --no-verify-jwt`.

If the code email does not arrive, open **Edge Functions → identifier-auth →
Logs**: lines start with `identifier-auth start:` / `resend:` and name the
problem (missing SMTP secrets, wrong OTP length, Gmail login rejected). Logs
never contain the code, the address, or the password.

## Central Management (Super Admin)

Central Management is connected to Supabase independently of the Student and
Teacher portals. Its dashboard, student and teacher masterlists, class
masterlists, activity log, sign-in, and CSV import/export use authenticated
Supabase RPCs. The browser has no direct table access; database functions
enforce the Super Admin allowlist, validation, and audit logging.

Before deploying the Central Management migration:

1. Review the two Super Admin seed rows in
   `supabase/migrations/20261207120000_central_management.sql`. Confirm they
   are the correct accounts before granting them full access.
2. Confirm that the identity foundation migration
   `20261207000000_identity_auth.sql` is already installed. This project has
   existing identity tables; do not blindly run `supabase db push` if the
   migration history does not reflect how they were installed.
3. After the seed accounts are confirmed, run only the Central Management
   migration in the Supabase SQL Editor. Do not upload student or teacher
   roster data as part of the schema migration.

The public anon key in `js/supabase-config.js` is intended for browser use;
never put a `service_role` or secret key there. Central Management has its own
`mode: "live"` setting. Separately, verified Student and Teacher Supabase
sessions use the live class and enrollment APIs described above; demo sessions
remain on mock adapters. Unmigrated features fail closed for verified sessions
and will not silently return demo data. The browser stores the resulting
Supabase session only in tab-scoped `sessionStorage`.

## Private portal profile photos

The Student and Teacher profile pages support one private profile picture per
authenticated Supabase identity. Uploads are re-encoded in the browser as a
512-pixel JPEG and limited to 1 MiB. The bucket is private; storage policies
allow an authenticated user to access only their own
`<auth-user-uuid>/avatar.jpg` object. Demo accounts do not have a Supabase
identity session and therefore cannot upload a cloud photo.

After confirming the identity-auth Edge Function and roster migrations are
installed, run `supabase/migrations/20261207130000_portal_profile_photos.sql`
in the Supabase SQL Editor to create the private bucket and its user-scoped
policy. Do not make the bucket public or broaden the policy. The local Edge
Function response now also returns the verified Auth user ID and approved
identity attributes; deploy that function update before enabling profile-photo
uploads for database-backed accounts. No production migration or function
deployment is performed by this code change.

## Hardening (apply after Central Management)

`supabase/migrations/20261209000000_hardening.sql` tightens the existing
schema without changing the Central Management API or deleting data. Apply it
in the SQL Editor after `20261207120000_central_management.sql`. It is safe to
re-run.

Optional first step: enable **pg_cron** (Dashboard → Database → Extensions)
so the daily purge of old import retry keys and sign-in challenges is
scheduled automatically. If it is off, the migration prints a NOTICE and you
can run `select public.maintenance_purge_expired();` by hand.

Check the result afterwards:

```sql
-- Email uniqueness is now checked at commit (expect 3 rows, all true)
select conrelid::regclass, conname, condeferred from pg_constraint
 where conname in ('student_masterlist_email_key', 'teacher_masterlist_email_key',
                   'portal_identities_portal_email_key');

-- Class masterlist teacher link (convalidated false = old rows need fixing)
select conname, convalidated from pg_constraint
 where conname = 'class_masterlists_teacher_id_fkey';

-- Daily purge job (only if pg_cron is enabled)
select jobname, schedule from cron.job where jobname = 'purge-expired-rows';
```

From this migration on, new tables and functions in `public` are **not**
granted to `anon`/`authenticated` automatically. Every later migration must
`grant` exactly what the browser needs, as the existing migrations already do.

## Masterlist imports (apply after Hardening)

`supabase/migrations/20261210000000_masterlist_imports.sql` adds staged
CSV/XLSX imports (check, then confirm), import history, saved column
mappings, the new optional fields (middle name, department, academic year,
semester) and allows `@icct.edu.ph` as well as `@gmail.com` emails. It only
adds tables, columns and functions; no row is deleted and no existing column
is dropped. It stops with an error, changing nothing, if the hardening
migration is not installed yet. Safe to re-run.

Apply order (SQL Editor, one file at a time):

1. `20261209000000_hardening.sql`
2. `20261210000000_masterlist_imports.sql`

Check the result afterwards:

```sql
-- New tables: RLS on, no browser grants (expect 3 rows, rls = true)
select relname, relrowsecurity as rls from pg_class
 where relname in ('masterlist_import_batches', 'masterlist_import_rows', 'masterlist_column_templates');

-- Email rule now accepts both domains (expect 2 rows)
select conname from pg_constraint
 where conname in ('student_masterlist_email_domain', 'teacher_masterlist_email_domain');

-- Import API is callable by signed-in users only (Super Admin checked inside)
select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname like 'admin_import_%';
```

See `docs/super-admin/masterlist-imports.md` for the workflow and limits.

## Flexible Employee IDs

`supabase/migrations/20261214000000_teacher_employee_id_format.sql` allows
Super Admin-assigned Employee IDs of 4-20 letters, digits or hyphens, normalized
to uppercase with whitespace removed. Existing `T-YYYY-NNNN` IDs remain valid.
Apply it in the SQL Editor after `20261210000000_masterlist_imports.sql` and
before adding teachers with IDs outside the old format. The migration changes
the database constraint and validation helper; it does not rewrite existing
teacher records.

## PostgREST request guard

The rate-limit migration, `20261229000000_rate_limits.sql`, configures a
pre-request guard for PostgREST. Apply
`20261230000000_rate_guard_service_role_permissions.sql` after it: Edge
Functions use `service_role`, which needs schema usage and execute permission
to reach the guard's intentional early return. Existing installations need
only the corrective migration; fresh installations should apply both in
timestamp order.

For administrator accounts, configure Supabase Auth email delivery and the
allowed redirect URL for the Central Management sign-in page. Keep email
confirmation enabled for first-time account creation and password-reset links.
Set the minimum password length to at least 12 characters. If public sign-up
is disabled, create each approved administrator in Supabase Auth first; the
administrator can then sign in with that provisioned password. Password reset
links return to Central Management, where the administrator chooses a new
password.

Masterlist files are validated by the database before anything is saved, and
a checked import can be applied only once (retrying returns the stored
result). Staged row values are erased as soon as an import is applied or
cancelled; an unconfirmed check can no longer be applied after 24 hours and
its values are erased by the next `maintenance_purge_expired()` run (daily
with pg_cron). The history keeps counts, IDs and problems only. Exports
and import reports contain personal data and should be stored securely.
