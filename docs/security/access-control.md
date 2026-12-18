# Access control blueprint — ICCT Engineering Online Examination

Status: all phases of the Advanced Access Control brief are complete as of 2026-12-11. Start with the overview in
[`README.md`](README.md), which covers the architecture, how to add a protected page, the changed files, the limits and deployment.
Every module, existing or future, follows this document so that access rules are defined once and not per page.

> **Frontend checks are not security.** A guard or a hidden button only gives users the right feedback.
> Real enforcement happens in the backend: Supabase RLS plus `SECURITY DEFINER` RPCs, or the mock adapter
> standing in for it. Any rule in this document that has no server-side enforcement is listed in §11 as a gap.

The academic class provisioning and examination lifecycle migrations are
local-only. Review and validate them before relying on live classes or exams
in Supabase.

---

## 1. Where enforcement lives today

| Environment | Folder | Backend | Who enforces |
|---|---|---|---|
| Student | `teacher access/student access/` | **Partial live Supabase** for verified sessions (profile, academic class enrollment, and local-draft exam RPC integration); demo sessions remain **Mock** | Live RPCs enforce identity, eligibility, enrollment, and attempt ownership. The exam migration is not validated or deployed. Other live API methods fail closed until migrated. |
| Teacher | `teacher access/` | **Partial live Supabase** for verified sessions (profile, assigned classes/class codes, and local-draft exam RPC integration); demo sessions remain **Mock** | Live RPCs enforce identity and exam ownership. The exam migration is not validated or deployed. Other live API methods fail closed until migrated. |
| Central Management | `Central management/` | **Live** Supabase | `admin__me()` in every `admin_*` RPC, and RLS with `revoke all` on tables |
| Gateway | `index.html` (root) | none | Routing only. Never grants access. |

Remaining Student and Teacher features still need live backend implementations and security policies. Do not
remove the demo adapters until the full feature set is migrated and verified (see §10).

## 2. Principals

| Role | Environment | Identity source (trusted) | Credential |
|---|---|---|---|
| `student` | Student | Registrar masterlist → `portal_identities(portal='student')` | Student ID + code sent to the registered Gmail |
| `teacher` | Teacher Access | Teacher masterlist → `portal_identities(portal='teacher')` | Employee ID + code sent to the registered Gmail |
| `super-admin` | Central Management | `super_admins` (active, confirmed Auth email) | Gmail + password |
| `dean`, `registrar` | *reserved* | — | Not active. Used only as future escalation targets for appeals and approvals. |
| `anonymous` | gateway, sign-in, recovery, appeal | — | — |

**Account states:** `active` · `suspended` (temporarily restricted) · `disabled` (inactive, separated, graduated).
Only `active` accounts get sessions. The server also re-checks status on **every** request, not only at sign-in.

**One account, one role.** An account must resolve to exactly one role.
- If an identity resolves to zero roles, or to more than one (for example a Gmail on both a masterlist and
  `super_admins`), the account is **denied**. No role is picked for it.
- Today the masterlists already reject a Gmail that is on both the student and teacher lists (hardening
  trigger).
- Nothing yet stops a Super Admin's Gmail from being added to a masterlist. See finding F2 and
  `supabase/drafts/security_role_isolation.sql`.

## 3. Permission naming and scopes

`<resource>.<action>`. The actions used are view, create, edit, delete, approve, manage, export, assign, submit and review.

| Scope | Meaning | Resolved by |
|---|---|---|
| `own` | The principal's own record | session → identity (never an ID taken from the request) |
| `enrolled` / `assigned` | Linked to the principal by an institutional record (enrolment, subject assignment, class ownership) | server join |
| `institution` | All records | role only |

**Deny by default.** If a permission is not in the matrix, or its scope cannot be resolved, the request is denied.
When a resource is out of scope, the server answers **`NOT_FOUND`** (so it does not confirm the resource exists).
When the resource is in scope but a permission flag is missing, the server answers **`FORBIDDEN`**.

## 4. Role-permission matrix

✖ means denied. Teacher permission flags are the ones defined in `teacher access/js/permissions/policy.js` (`teacherPolicy.FLAGS`).

| Permission | Student | Teacher | Super Admin |
|---|---|---|---|
| `dashboard.view` | own | own | institution |
| `profile.view` / `profile.edit` | own / own (recovery contacts only) | own / ✖ | own / ✖ |
| `security.manage` (sessions, recovery, vault) | own | own | own (password) |
| `class.view` | enrolled | assigned (owner) | institution |
| `class.join` (class code) | ✔ code validated by server | ✖ | ✖ |
| `class.create` / `class.archive` | ✖ | assigned subject + `createClass` / `archiveClass` | institution |
| `exam.view` | enrolled class, published, inside its window | own | institution (oversight) |
| `exam.attempt.start` / `.save` / `.submit` | own attempt on an authorized exam | ✖ | ✖ |
| `exam.create` / `exam.edit` / `exam.submit` | ✖ | own, assigned class | ✖ |
| `exam.publish` | ✖ | own. Formal exams need approval. Direct publish needs `publishWithoutApproval`. | ✖ |
| `exam.approve` | ✖ | ✖ | institution |
| `exam.code.generate` | ✖ | own exam + `generateExamCodes` | ✖ |
| `upload.manage` | ✖ | own exam + `uploadFiles` | ✖ |
| `result.view` | own, **released** only | assigned classes | institution |
| `grade.edit` / `result.release` | ✖ | own exam; assigned teacher may release after all submissions are finalized | ✖ (only to resolve an appeal) |
| `student.view` | ✖ (no other students) | assigned classes, minimal fields (`teacherPolicy.STUDENT_FIELDS`) | institution |
| `announcement.view` / `.manage` | enrolled classes / ✖ | assigned / own classes | institution |
| `appeal.submit` | own | own → Central Management | — |
| `appeal.review` | ✖ | assigned (resolve only while not escalated) | institution |
| `appeal.escalate` | ✖ | assigned, with a reason | — |
| `appeal.decide` | ✖ | ✖ | institution |
| `masterlist.view` / `.edit` / `.import` / `.export` | ✖ | ✖ | institution |
| `audit.view` | ✖ | own activity | institution |
| **Enter Teacher Access** | ✖ | ✔ | ✖ (uses its own sign-in) |
| **Enter Central Management** | ✖ | ✖ | ✔ |

Teacher Access and Central Management keep their existing detailed workflows. This matrix only describes
them; it does not change them.

## 5. Order of checks (server side, every protected request)

1. **Authenticated identity**: session token → principal. IDs sent by the browser are ignored.
2. **Session valid**: not expired or revoked, and issued for **this** environment.
3. **Account active**: checked again on every request.
4. **Single role** that matches the environment.
5. **Permission**: is this action in the role's row of the matrix?
6. **Scope / ownership**: enrolment, assignment, ownership, publication window.
7. **Resource state**: for example, an exam is open, an attempt is not yet submitted, or a version matches (`baseVersion`).

The order is the same as the 6-step order already in `teacherPolicy`, which this extends.

## 6. Entry points and environment isolation

```
index.html (unified gateway) ──► student  : teacher access/student access/main.html  → dashboard.html
                              ├─► teacher  : teacher access/main.html                 → dashboard.html
                              └─► CM       : Central management/main.html             → dashboard.html
access-denied.html?reason=<code>   shared denial page (root)
```

- The gateway reads the identifier's **format** only as a routing hint:
  - `T-YYYY-NNNN` → teacher (existing institutional format)
  - an ID that fits both the Student and Employee ID rules → ask the user to choose a portal
  - an e-mail address → Central Management (after the user confirms)
  - other valid Student IDs → student

  A wrong hint simply fails authentication in that portal. It never grants anything.
- The hand-off pre-fills the target sign-in field through `sessionStorage` (`icct-exam.gateway-hint`).
  The hint holds no secret, lives for at most 2 minutes, is read once and then deleted, and only works for the
  portal it was written for (`js/security/gateway-handoff.js`).
- Each environment keeps its **own session key**:
  - `icct-exam.session`
  - `icct-exam.teacher-session`
  - `icct-exam.admin-session`

  A session for one environment is never accepted by another.
- **Known structural issue (F11):** the Student portal is nested inside `teacher access/`, so a hosting rule
  that protects `/teacher access/*` by path would also catch students. Don't rely on path-based rules until
  the folder is moved. Moving it is a broad change and needs approval.

## 7. Route protection (implemented in Phase 4)

**Files:**
- `js/security/route-guard.js` (`ExamApp.guard`)
- `js/security/access-policy.js` (`ExamApp.accessPolicy`)
- `js/security/security-log.js` (`ExamApp.securityLog`)

These are loaded on every page of every environment, just before that environment's auth module. The auth modules
(`js/auth.js`, `teacher-auth.js`, `admin-auth.js`) and the three shells call the guard:
- `requireSession()` → `guard.missingSession(env)` when there is no session.
- `signOut(err)` → `guard.endSession(env, err)` when a server error ended the session. `signOut()` with no
  argument is still a normal logout.
- After the server returns the profile, the shell calls `guard.admit(env, profile)`. The profile must be the
  environment's role (`accessPolicy.canEnter`) and the account must be active. If not, the request is denied.

| Situation | Result |
|---|---|
| No session for this environment, and none for any other | → `index.html?reason=unauthenticated`. The gateway shows the message. The page is remembered for return. |
| No session for this environment, but a session for another one exists | → `access-denied.html?reason=role` |
| Server: `SESSION_INVALID` / `ADMIN_SESSION_INVALID` | Clear the session → `access-denied.html?reason=expired`. The page is remembered for return. |
| Server: `ACCOUNT_RESTRICTED` (student) / `ACCOUNT_INACTIVE` (teacher) | Clear the session → `access-denied.html?reason=restricted` |
| Server profile has the wrong role, or the account is not active | → `access-denied.html?reason=role` or `restricted` |
| Network or server error while confirming (not an authorization answer) | The page opens in degraded mode and shows the error. See the note below. |

The page stays hidden (`html[data-auth-pending]`) until the server confirms. When several in-flight requests
fail at once, **the first outcome wins**, so a later error cannot replace the redirect.

**Why the degraded mode stays (re-assessment of F7):**
- Every request the page then makes still carries the token and is checked by the server. An authorization
  error on any of them ends the session through the guard. So nothing the server did not authorize is shown.
- The exam page depends on this degraded mode to recover from network loss without losing answers.
- Only *authorization* errors deny immediately. Network failures are recorded as `network.unverified`.

**The one exception: the exam page (E7).** An authorization error during an attempt does *not* redirect, because
that would throw away an open exam.
- The page stops sending and records `session.invalid`.
- Answers keep going into the on-device outbox (IndexedDB). Nothing is shown that the server did not already send.
- **Sign in again** stores the outbox, sets the return-to to this exam and signs out. After sign-in the student
  comes back to the exam, which resumes and sends the outbox against the server's answer versions.
- The server's timer runs throughout. If time ends first, the server closes the attempt with what it received.

**Return-to, instead of a `?next=` URL parameter:** this removes the open-redirect surface entirely.
- Stored in `sessionStorage` (`icct-exam.return-to`): this tab only, one environment, 15 minutes, read once.
- Only `<page>.html` names on that environment's route list are accepted, with a plain `?query` and a short
  `#fragment`. The value cannot start with a scheme, `//`, `..` or `\`, and can't be the sign-in page.
- Anything else goes to the dashboard and is logged as `redirect.rejected`.

**Server contract learned in testing:** a session refused because the account is restricted must keep returning
the *status* error (`ACCOUNT_RESTRICTED`) to every request until it expires. It must not switch to "session not
found". Otherwise parallel requests race and the user sees "expired" instead of "restricted".

## 8. Message catalogue

`access-denied.html` maps only these codes. It never displays text taken from the URL.

| Code | Heading | Message |
|---|---|---|
| `unauthenticated` | Sign-in required | Your session is not authenticated. Please log in to continue. |
| `role` | Access denied | You do not have permission to access this section. |
| `expired` | Session expired | Your session has expired. Please sign in again. |
| `restricted` | Account restricted | Your account is currently restricted. Please contact the appropriate administrator. |
| `class` | Class unavailable | This class is not currently available to your account. |
| `exam-code` | Code not accepted | The examination code is invalid or unavailable. |
| `resource` *(default)* | Access denied | You cannot access this resource with your current permissions. |

Messages never say *why*. For example, they never say "this exam belongs to another section" or "this account is a teacher".

## 9. Sessions

| | Student | Teacher | Super Admin |
|---|---|---|---|
| Lifetime | 8 h (mock) | 8 h (mock) | Supabase access token with refresh. Short-lived. |
| Storage | `sessionStorage` (per tab) | `sessionStorage` | `sessionStorage`, **including the refresh token** (F5) |
| Logout | `endSession` on the server, then clear | server, then clear | clear (Supabase sign-out recommended) |
| Step-up | Gmail code before sensitive actions (`step-up.js`) | — | current password to change the password |

**Live target:**
- An HttpOnly, Secure, SameSite=Strict cookie set by the server, so no tokens are reachable from JS.
- Server-side session records so sessions can be revoked, including "sign out other devices".
- Suspension or disablement revokes all sessions at once.

Until that exists, every page has a **Content-Security-Policy** `<meta>` tag (added in Phase 4):

```
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com;
font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' blob:;
frame-src 'self' blob:; worker-src 'self' blob:; connect-src 'self' https://pqmtkrteoelkwoodourq.supabase.co;
object-src 'none'; base-uri 'self'; form-action 'self'
```

- `script-src 'self'` with no inline scripts means injected `<script>` tags and `on…=` handlers don't run.
  This is the main protection for the tokens in `sessionStorage`.
- `'unsafe-inline'` for styles is needed because pages use `style="…"` attributes.
- `blob:` frames are needed for teacher file previews.
- If the Supabase project or the font host changes, update this policy on every page.
- A `<meta>` CSP **cannot** set `frame-ancestors`. When the site is deployed, also send these as HTTP headers:
  - `Content-Security-Policy: frame-ancestors 'none'` (clickjacking)
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: no-referrer`
  - `Strict-Transport-Security`

Tokens stay out of `localStorage`.

## 10. Security events

### Client buffer (implemented in Phase 4: `js/security/security-log.js`)

**Events recorded by the browser:**
- `route.denied`
- `route.unauthenticated`
- `session.invalid`
- `account.restricted`
- `permission.denied`
- `redirect.rejected`
- `network.unverified`

**Fields:** only `id` (random), `at`, `event`, `env`, `reason`, `code`, and `path` (the page file name only).
Every other field passed in is dropped, and values that don't match a strict pattern are blanked.

The buffer is kept in this tab's `sessionStorage`, capped at the last 50 events. It is for review in
development: `ExamApp.securityLog.list()`, or the **Security events** table in the mock dev panel (Phase 7).
The user can edit it, so it is **never used for decisions**.

**Where each event comes from:**

| Event | Recorded by |
|---|---|
| `route.denied`, `account.restricted`, `session.invalid` | the route guard, when the server refuses a session or role |
| `session.invalid` (exam) | the exam page, when the session ends mid-attempt (E7), without leaving the page |
| `route.unauthenticated` | the route guard, when a protected page is opened with no session |
| `redirect.rejected` | the route guard, when a stored return-to fails the allow-list |
| `permission.denied`, reason `class` / `resource` | the class page and the exam page (`NOT_ENROLLED`, `EXAM_NOT_FOUND`, `CLASS_NOT_FOUND`) |
| `permission.denied`, reason `exam-code` | Enter Exam Code (`INVALID_CODE`, `RATE_LIMITED`). The typed code is never kept. |
| `network.unverified` | the student shell, when the profile check fails for a network reason |

**Never recorded:**
- passwords, OTPs or tokens
- e-mail addresses
- names
- user IDs
- answers
- query strings

Ordinary student activity is not tracked.

### Server log (the authoritative one)

These events can only be trusted when the server records them: failed authentication, refused API calls,
session revocation, account status changes and suspicious patterns.
- Central Management already writes `admin_activity` (append-only).
- `security_events` is **drafted, on hold** in `supabase/drafts/security_events.sql` (Phase 7). Applying it
  needs database approval.
  - **Storage:** append-only (a trigger blocks update, delete and truncate; the only exception is the 180-day purge).
    RLS is on and the browser has no table access.
  - **Writing:** only `security__record()`, granted to `service_role`. The sign-in Edge Function records its
    own refusals: rate-limited starts, wrong or locked codes, ineligible IDs and role conflicts.
  - **Reading:** Super Admins only, through `admin_list_security_events()` (newest first, keyset pages) and
    `admin_security_summary()` (counts per event, plus accounts with 5 or more failures).
  - **Privacy:** the actor is the HMAC that the sign-in Edge Function already computes, and only a 12-character
    prefix is ever shown. Every field is checked against a fixed list or pattern, and there is no free text.
  - **Rollback limit:** an event written inside a request that then fails is rolled back with it. So refusals are
    logged by the caller that survives them (the Edge Function). RPCs refused by `admin__me()` show up in the
    Supabase API logs instead.

## 11. Findings register (from the Phase 1 audit)

| # | Severity | Finding | Fix | Needs approval |
|---|---|---|---|---|
| F1 | High (known) | Student and Teacher authorization runs in the browser (mock) | Live tables + RLS + RPCs | **DB** |
| F2 | High (conditional) | A Super Admin Gmail added to a masterlist gives an OTP-only path into Central Management | `supabase/drafts/security_role_isolation.sql` + an identifier-auth check | **DB + Edge Function** |
| F3 | Medium | Public signups are open (used for the first admin password) | Disable signups, use the invite/recover flow | Dashboard setting |
| F4 | Medium | No unified gateway, no access-denied page | `index.html`, `access-denied.html` | done (Phase 3) |
| F5 | Medium | Tokens in sessionStorage, no CSP | CSP meta on every page: **done (Phase 4)**. HttpOnly cookies and HTTP security headers: at deployment / live. | partly done |
| F6 | Medium | Every redirect looks the same, no reason or safe return | Route guard with reasons and a stored return-to: **done (Phase 4)** | — |
| F7 | Low (re-assessed) | Student shell shows the page after a network error from `getProfile` | Kept on purpose (exam recovery). Every data call is still server-checked. Authorization errors now always deny, and network failures are logged. See §7. | — |
| F8 | Low–Med | Student mock session ignores account status | Status re-checked on every request (`ACCOUNT_RESTRICTED`): **done (Phase 4)** | — |
| F9 | Low | `admin_check_account` callable by anon (enumeration) | Same draft as F2 | **DB** |
| F10 | Low | Dev panels deployed (gated by mode) | No portal page loads mock/demo adapters; unused legacy sources remain in the repository. | deploy |
| F11 | Low | Student portal nested under `teacher access/` | Move the folder later | broad change |
| F12 | Info | Whitespace before `<!doctype>` in `Central management/teachers.html` (uncommitted) | Revert | owner |
| F13 | **High (deployment)** | `.env` (Supabase secret key, DB password) sits inside the served folder. A static server rooted at the project, such as a local dev server, can serve it. | **Closed 2026-12-11:** moved to `%USERPROFILE%\.secrets\team-arceus\.env`, outside the project; never committed. `supabase/functions/.env` stays (it holds `ALLOWED_ORIGINS` only). Rotate the key only if the old file was ever served publicly. | owner |
