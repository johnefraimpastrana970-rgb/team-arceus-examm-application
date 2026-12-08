# Super Admin (Central Management): architecture

The Super Admin environment is the existing `Central management/` portal,
extended module by module. No separate `super-admin/` folder exists, which
keeps sign-in, session handling and the page shell in one place.

## Live data and demo data

Every module uses one of two API layers, and they never mix:

| Layer | File | Backed by | Used for |
| --- | --- | --- | --- |
| `ExamApp.adminApi` | `js/admin-api.js` + `js/admin-live.js` | **Supabase (live)** | Sign-in, Command Center counts, Student/Teacher Masterlists, Class Masterlists, Audit & Activity Log |
| `ExamApp.adminOpsApi` | `js/ops/admin-ops-api.js` + `js/ops/admin-ops-mock.js` | **Browser simulation (demo)** | Notifications now; incidents, monitoring, exam control and the other new modules later |

Rules for the demo layer:

- It has one mode, `demo`. Every response carries `demo: true`.
- Anything it returns is shown with `adminUI.demoBadge()` or `adminUI.demoNotice()`.
  A demo number never shares a tile with a live number.
- It never reads or writes Supabase. Read/unread state lives in this browser's
  `localStorage` (`icct-exam.admin-ops.demo.v1`).
- A live adapter is registered only after the matching backend is approved and built.

The **Backend** pill in the header is a real measurement. It shows how long
the Super Admin profile check (Supabase Auth plus the database) took from this
browser. It re-checks every 60 seconds while the tab is visible. It is not
full system monitoring, and its tooltip says so.

## Files

```
Central management/
  css/admin-ops.css               header tools, pills, DEMO badge, severity chips, breadcrumbs, drawer, search
  js/components/admin-ui.js       demoBadge, demoNotice, statusPill, severityChip, breadcrumbs, drawer
  js/ops/admin-ops-api.js         demo API layer (separate from adminApi)
  js/ops/admin-ops-mock.js        demo adapter (notifications)
  js/admin-search.js              global search: pages + LIVE students/teachers + demo records
  js/admin-shell.js               sidebar groups, header (search, status, quick actions, bell), breadcrumbs
```

Script order on every shell page: `admin-live.js` → `components/admin-ui.js` →
`ops/admin-ops-api.js` → `ops/admin-ops-mock.js` → `admin-search.js` →
`admin-shell.js` → page script.

## Navigation

- The sidebar lists every module from the brief. Modules that aren't built yet
  are shown greyed out with a **Soon** tag and aren't links.
- Admin Profile and Notifications are in the header only (Account menu and
  bell), so links aren't repeated.
- Quick actions link to existing pages with `?action=add` or `?action=import`
  (Student and Teacher Masterlists).
- Global search opens with the header button, `/` or `Ctrl+K`.

## Build phases

| Phase | Modules | Status |
| --- | --- | --- |
| 1 | Shell, navigation, header tools, demo layer, shared components | **Done** |
| 2 | Command Center, Administrators, Academic Management, Class Management | Planned |
| 3 | Examination Control, Live Monitoring, reliability views | Planned |
| 4 | Error & Incident Center, error-reporting design | Planned |
| 5 | Security Center, Audit Log extensions, permission management | Planned |
| 6 | Appeals & Requests, System Configuration, Reports, Notification Center | Planned |
| 7 | Backup & Recovery, testing, production readiness | Planned |

## What real (non-demo) data would need. Each item needs approval first.

| Capability | Needs |
| --- | --- |
| Central error and incident reporting | An ingestion Edge Function plus an incidents table. `js/services/telemetry.js` already strips private fields. |
| Extra admin roles (System, Academic, Security, Coordinator) | A roles/permissions table and role checks inside the `admin_*` functions. Hiding things in the frontend is not security. |
| MFA for Super Admins | Enabling Supabase Auth TOTP MFA plus an AAL2 check in `admin__me()`. |
| Live monitoring (CPU, memory, DB connections) | Server-side metrics. The browser can't read them, and the Supabase metrics endpoint needs a secret key. |
| Exam, class and submission oversight | The Student and Teacher portals moved off browser storage onto the database. |

## Database status

No database, schema, policy or Auth change was made for the Super Admin
expansion. `supabase/migrations/20261209000000_hardening.sql` exists but is
**on hold and not applied**.
