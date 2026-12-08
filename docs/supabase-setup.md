# Supabase setup

The initial migration creates the private identity roster and the tables used
by the ID-to-email OTP Edge Function. It does not migrate classroom, exam,
grading, storage, or biometric-vault data. Keep both portals in mock mode until
their feature APIs and row-level security policies have been migrated.

Biometric features are disabled in the application pending separate
institutional approval. Do not collect or import biometric data; this setup
does not create biometric tables or storage.

## Environment files

| File | Used by | Committed? |
| --- | --- | --- |
| `.env` (template: `.env.example`) | Supabase CLI, local scripts | No |
| `supabase/functions/.env` (template: `.env.example`) | Edge Function secrets | No |
| `js/supabase-config.js` | Browser (public URL + anon key only) | Yes |

The app has no build step, so the browser cannot read `.env`. Secrets
(`SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, `SUPABASE_SERVICE_ROLE_KEY`)
stay in `.env` only. Load the root `.env` into a PowerShell session before
running CLI commands:

```powershell
Get-Content .env | Where-Object { $_ -match '^\s*[A-Z_]+=.' } | ForEach-Object {
  $k, $v = $_ -split '=', 2; Set-Item "env:$k" $v
}
```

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
http://127.0.0.1:8080,http://localhost:8080
```

With the Supabase CLI linked to this project, deploy using:

```powershell
supabase link --project-ref pqmtkrteoelkwoodourq
supabase functions deploy identifier-auth --no-verify-jwt
```

`--no-verify-jwt` is required because the function is called before the user
has a session. The function performs its own roster check, rate limit, and OTP
verification. Keep its origin allowlist limited to the app's real origins.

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
`mode: "live"` setting and does not change Student or Teacher portal modes.
Those portals remain mock-backed until their own feature APIs and RLS/RPCs
are migrated.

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

For administrator accounts, configure Supabase Auth email delivery and the
allowed redirect URL for the Central Management sign-in page. Keep email
confirmation enabled for first-time account creation and password-reset links.
Set the minimum password length to at least 12 characters. If public sign-up
is disabled, create each approved administrator in Supabase Auth first; the
administrator can then sign in with that provisioned password. Password reset
links return to Central Management, where the administrator chooses a new
password.

CSV uploads are validated and saved atomically by the database. Retry keys
prevent a timed-out apply from importing the same file twice; only a hash and
the result are retained for idempotent retry handling. Exports contain
personal data and should be stored securely.
