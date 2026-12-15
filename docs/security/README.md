# Access control and security: overview

ICCT Engineering Online Examination. This covers the Advanced Access Control brief, Phases 1–9, completed on 2026-12-11.

This page is the entry point. Details live in two documents:
- [`access-control.md`](access-control.md): the blueprint. It holds the roles, the permission matrix, the check order, route
  protection, messages, sessions, security events and the findings register (F1–F13).
- [`test-plan.md`](test-plan.md): every test case, how to run the automated tests, and the latest results.

> **Read this first.** The Student and Teacher environments still run on a **mock backend in the browser**.
> Their access rules are shown and checked in the browser, but a determined user can bypass them (finding F1).
> Real enforcement means server-side tables with RLS. That is a database change and is waiting for approval.
> Central Management is live on Supabase and is enforced by the server.

---

## 1. Architecture at a glance

```
                        index.html  (unified gateway: routes, never grants)
                            │  Student ID / Employee ID / Gmail → one-shot hint (gateway-handoff.js)
           ┌────────────────┼──────────────────────────┐
           ▼                ▼                          ▼
   Student sign-in    Teacher sign-in          Central Management sign-in
   (ID + Gmail code)  (Employee ID + code)     (Gmail + password, live Supabase)
           │                │                          │
           ▼                ▼                          ▼
   ┌─────────────── every protected page, in this order ───────────────┐
   │ 1. CSP <meta>     only same-origin scripts; no inline code         │
   │ 2. config         environment routes + session key                 │
   │ 3. security-log   client event buffer (no personal data)           │
   │ 4. access-policy  role-permission matrix, deny by default          │
   │ 5. route-guard    no session / expired / restricted / wrong role   │
   │ 6. auth module    requireSession() → guard.missingSession(env)     │
   │ 7. shell          server profile → guard.admit(env, profile)       │
   │ 8. page code      every data call is re-checked by the server      │
   └────────────────────────────────────────────────────────────────────┘
           │ any refusal
           ▼
   access-denied.html?reason=…   (fixed message table; nothing from the URL is shown)
```

- **One security layer for every environment.** The same `js/security/` files serve Student, Teacher and Central
  Management. Each environment only supplies its config and session key.
- **Deny by default.** An unknown role, unknown permission, missing profile or missing policy module all lead to a denial.
- **The server decides.** Pages render what the server returns. The guard only picks the right message and the safe
  place to send the user.
- **Return-to without an open redirect.** The page to return to is kept in this tab only, for one environment, for
  15 minutes, and can be read once. Only page names on that environment's own route list are accepted.
- **Exams are never lost to a sign-out (E7).** When a session ends mid-attempt, answers stay on the device. "Sign in
  again" brings the student back to the same exam, and the stored answers are sent then.

## 2. The modules

| File | Job |
|---|---|
| `index.html`, `js/security/gateway.js` | One identifier field, routed to the right sign-in. An e-mail address asks for confirmation first (Super Admins only). |
| `js/security/gateway-handoff.js` | Pre-fills the target sign-in field once: tied to one portal, expires after 2 minutes. |
| `js/security/portals.js` | The list of environments: labels, URLs and who is signed in where. |
| `access-denied.html`, `js/security/access-denied.js` | One denial page, with 7 fixed reasons. Never reflects URL text. |
| `js/security/access-policy.js` | `can(principal, permission, resource)`, `canEnter(env, profile)`. Teacher actions are delegated to `teacherPolicy`. |
| `js/security/route-guard.js` | `missingSession`, `endSession`, `admit`, `deny`, `isAuthError`, `reasonFor`, `rememberReturn`, `takeReturn`. Once a page starts leaving, later errors don't redirect again. |
| `js/security/security-log.js` | `record(event, data)`, keeping whitelisted fields only. Holds the last 50 events in this tab. |
| `supabase/drafts/*.sql` | **On hold**, not migrations: `security_role_isolation.sql` (F2, F9) and `security_events.sql` (the server log). |

## 3. Adding a new protected page or module

Follow these steps so a new module inherits the same rules, with no checks of its own:

1. **Script order.** Copy the `<head>` CSP tag and the script order from an existing page of the same environment.
   `security-log.js`, `access-policy.js` and `route-guard.js` must load **before** that environment's auth module.
2. **Routes.** Add the page to the environment's `routes` in its config. The return-to only accepts listed pages.
3. **Shell.** Start the page through the environment's shell (`ExamApp.shell.init` / teacher shell / admin shell).
   The shell calls `guard.admit` with the **server** profile. Don't read roles from storage.
4. **Errors.** On any API error, call `auth.isAuthError(err)`. If it is true, call `auth.signOut(err)`, which routes
   through the guard. Show any other error in the page.
5. **Permissions.** Add new permissions to the `MATRIX` in `access-policy.js` **and** to the server, then use
   `accessPolicy.can()` to decide what to show. Never treat a hidden button as protection.
6. **Resource denials.** For `NOT_FOUND` or `NOT_ENROLLED`-style refusals, record `permission.denied` with reason
   `class` or `resource` and the error code only. Never record IDs, names, codes typed by the user, or answers.
7. **No inline code.** Use no `<script>` blocks and no `on…=` attributes. Put scripts in a file.
8. **Tests.** Add the page to `PROTECTED` in the layout sweep, and add a policy row test to
   `tests/security/access-policy.test.js`.

## 4. Changed files (Phases 2–8)

**New**

| Area | Files |
|---|---|
| Gateway and denial | `index.html`, `access-denied.html` |
| Security layer | `js/security/` `gateway.js`, `gateway-handoff.js`, `portals.js`, `access-denied.js`, `access-policy.js`, `route-guard.js`, `security-log.js` |
| Documents | `docs/security/README.md` (this page), `access-control.md`, `test-plan.md` |
| Database drafts (on hold) | `supabase/drafts/security_role_isolation.sql`, `supabase/drafts/security_events.sql` |
| Tests | `tests/security/harness.js`, `access-policy.test.js`, `route-guard.test.js`, `gateway-handoff.test.js`, `security-log.test.js` |

**Changed**

| Phase | Files | What changed |
|---|---|---|
| 3, 4 | the three `main.html` sign-in pages; `js/login.js`, `teacher access/js/pages/sign-in.js`, `Central management/js/pages/sign-in.js` | Pre-fill from the gateway and an "All sign-in options" link (Phase 3). Return-to after sign-in (Phase 4). |
| 4 | all 51 HTML pages | CSP `<meta>`. The 48 portal pages also load the three security scripts. `register.html` is public. |
| 4 | `js/auth.js`, `teacher access/js/teacher-auth.js`, `Central management/js/admin-auth.js` | `requireSession` and `signOut(err)` go through the guard. `isAuthError` added. |
| 4 | `js/components/app-shell.js`, `teacher access/js/components/teacher-shell.js`, `Central management/js/admin-shell.js` | `guard.admit` after the server profile. Authorization errors end the session. **No visual change** to Teacher or Central Management. |
| 4 | `js/answer-exam.js`, `js/vault/vault-ui.js`, `js/components/step-up.js`, `js/exam-take.js`, `teacher access/js/components/teacher-ui.js`, `teacher access/js/pages/dashboard.js` | Error handling routed through `isAuthError` / `signOut(err)` |
| 4 | `js/services/mock-api.js` | Account status re-checked on every request (`ACCOUNT_RESTRICTED`, F8) |
| 5 | `teacher access/student access/dashboard.html`, `js/dashboard.js` | Available now, Recent results, My classes |
| 5 | `js/classroom/classroom-ui.js`, `js/exams.js`, `js/classes.js`, `js/results.js` | Loading placeholders (`CUI.skeleton`, student only) |
| 5, 8 | `teacher access/student access/css/classroom.css` | Placeholders and compact lists. Phone overflow fix on class cards, larger tap areas. |
| 6 | `js/exam-take.js`, `teacher access/student access/css/exam.css` | E7 session-expiry recovery |
| 7 | `js/answer-exam.js`, `js/class.js`, `js/exam-take.js`, `js/mock/dev-panel.js` | `permission.denied` events. Security events table in the dev panel. |
| 8 | `js/security/route-guard.js`, `js/security/security-log.js` | `reasonFor` checks only the guard's own codes. The log accepts strings only. |

Teacher Access and Central Management got the security layer and CSP only. Their UI was not simplified or
redesigned, as the brief requires. Other uncommitted changes in the working tree came from parallel work (for
example the `engineering-logo.png` crest swap), not from this brief.

## 5. Known limits and open decisions

| # | Limit | What closes it | Needs |
|---|---|---|---|
| F1 | Student and Teacher authorization runs in the browser (mock) | Live tables, RLS and RPCs for classes, exams, attempts and results | **Database approval** |
| F2, F9 | A Super Admin Gmail on a masterlist gives a code-only path into Central Management; `admin_check_account` can be called anonymously | `supabase/drafts/security_role_isolation.sql`, plus a check in identifier-auth | **Database and Edge Function approval** |
| — | No authoritative server security log | `supabase/drafts/security_events.sql`, plus identifier-auth calling `security__record` | **Database and Edge Function approval** |
| — | The gateway guesses the portal from the ID format (option A) | Option B: identifier-auth resolves the role on the server | Edge Function approval |
| F5 | Tokens, including the admin refresh token, live in `sessionStorage` | HttpOnly cookie sessions on the server. Until then, the CSP blocks injected scripts. | Live backend |
| F3 | Supabase public signups are on (used for the first admin password) | Turn off signups and use the invite/recover flow | Dashboard setting |
| F13 | **Closed 2026-12-11.** The secrets `.env` moved to `%USERPROFILE%\.secrets\team-arceus\.env`, outside the project (see `docs/supabase-setup.md`). It was never committed. | Rotate the secret key and DB password only if the old file was ever served on a public host | Owner |
| F10 | No portal page loads mock/demo adapters. Unused legacy mock sources remain in the repository. | Keep development tooling out of deployed page bundles. | Deployment |
| F11 | The student portal is nested under `teacher access/` | Move the folder (many paths change) | Broad change, approval |
| U | Contrast and screen-reader behaviour checked by structure only. Sign-in footer links are under 24 px on phones (styles shared with Teacher). | A manual accessibility pass | — |
| T | The old posted-exam test suite (56 checks) was lost with a temporary folder | Rebuild it as a dedicated suite | — |

## 6. Deployment checklist

- [ ] Send HTTP headers. A `<meta>` CSP can't do this:
  - `Content-Security-Policy: frame-ancestors 'none'` (or the full policy as a header)
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: no-referrer`
  - `Strict-Transport-Security`
- [ ] Keep secrets out of the project folder (no `.env` with secrets in the root), and configure the host so dotfiles are never served.
- [ ] Remove `js/mock/dev-panel.js`, and the other mock-only scripts, from production pages.
- [ ] If the Supabase project URL or the font host changes, update the CSP `connect-src` / `font-src` on **every** page.
- [ ] Confirm `ALLOWED_ORIGINS` for the identifier-auth Edge Function.
- [ ] After approving `security_events.sql`: enable `pg_cron` so the 180-day purge runs, or run it by hand.
- [ ] Run `node --test tests/security/` and the browser suites listed in `test-plan.md` §5.
