# Security and UX test plan

This plan covers the Advanced Access Control brief, §14. Rules come from `docs/security/access-control.md`.

**Layer column:**
- **G**: gateway or access-denied page (frontend)
- **R**: route guard (frontend, Phase 4)
- **M**: mock adapter (stands in for the server)
- **L**: live backend (Supabase). L tests can only run once the live tables exist. Central Management already has them.

**Phase column:** the phase in which the test first becomes runnable.

## 1. Authentication

| ID | Case | Steps | Expected | Layer | Phase |
|---|---|---|---|---|---|
| A1 | Valid student login | Gateway → student ID → code | Student dashboard | G, M | 3 |
| A2 | Valid teacher login | Gateway → `T-2026-0001` → code | Teacher dashboard | G, M | 3 |
| A3 | Valid Central Management login | Gateway → admin Gmail → confirm → password | CM dashboard | G, L | 3 |
| A4 | Invalid credentials | Wrong code or password | Generic "ID or code is invalid", with no hint whether the account exists | M, L | existing |
| A5 | Unknown ID | Gateway → an ID not on any masterlist | The target sign-in responds as it does for any ID (no enumeration) | M, L | existing |
| A6 | Suspended / disabled account | Set the status, then sign in, or reload a signed-in page | Sign-in refused. An existing session goes to `access-denied?reason=restricted`. | M, L | 4 |
| A7 | Expired session | Shorten the TTL or edit the stored expiry, then reload | `access-denied?reason=expired`, session cleared | R, M | 4 |
| A8 | Invalid / conflicting role | Identity on two role sources | Denied. Neither environment opens. | L | live (needs approval) |
| A9 | Gateway hint is one-shot | Gateway → teacher → reload the sign-in page | The field is pre-filled once, then empty after reload. The key is removed from storage. | G | 3 |
| A10 | Gateway hint is bound to its portal | Write a teacher hint, open the student sign-in | Not pre-filled | G | 3 |
| A11 | Gateway never signs in | Gateway → any ID | Nothing is stored except the hint. The user still completes the target sign-in. | G | 3 |
| A12 | E-mail entered by a student | Gateway → a Gmail address | A confirmation step explains it is for Super Admins, with an "Use my ID instead" option | G | 3 |
| A13 | Ambiguous numeric/alphanumeric ID | Gateway → ID accepted by both Student and Employee ID rules | Choose Student or Teacher before routing; each portal still authenticates independently | G | 3 |

## 2. Authorization and routing

| ID | Case | Expected | Layer | Phase |
|---|---|---|---|---|
| Z1 | Student opens a Teacher Access URL directly | No teacher data rendered → `access-denied?reason=role` | R (UX), L (data) | 4 |
| Z2 | Student opens a Central Management URL | Same as Z1. CM RPCs refuse anyway (`admin__me`). | R, L | 4 (L: existing) |
| Z3 | Teacher opens an unassigned subject, class or exam ID | `NOT_FOUND` → resource denied, nothing exposed | M | existing |
| Z4 | Student opens another student's attempt or result | `NOT_FOUND` | M / L | 4 / live |
| Z5 | Teacher calls an admin RPC with their own token | `ADMIN_SESSION_INVALID` | L | existing |
| Z6 | Unauthenticated user opens any protected page | Redirect to the gateway with the "not authenticated" message. The page is remembered for return and never becomes visible. | R | 4 |
| Z7 | Tampered or stale return-to (`//evil.com`, `https:`, `javascript:`, `..\`, encoded, another environment's page, older than 15 min) | Dropped, user goes to the dashboard | R | 4 |
| Z8 | `access-denied.html?reason=<script>` or an unknown code | Generic message, nothing reflected | G | 3 |
| Z9 | Edited session storage (role or ID changed) | The cached profile is display-only; protected RPCs derive identity and authorization from the Supabase token and reject cross-account access. | L | live |
| Z10 | Wrong HTTP method on an Edge Function | 405 | L | existing |
| Z11 | Session from another environment's key copied into this one | The server rejects the token (`SESSION_INVALID`) | M, L | existing |

## 3. Examinations

| ID | Case | Expected | Layer | Phase |
|---|---|---|---|---|
| E1 | Authorized exam start | Attempt created, timer runs | M | existing |
| E2 | Unauthorized exam (other class, not published, outside the window) | Denied, no exam content | M / L | existing / live |
| E3 | Invalid exam code | "The examination code is invalid or unavailable." | M | existing / 4 |
| E4 | Duplicate submission (double click, retry, two tabs) | One submission. The retry returns the same result (idempotency key). | M | existing |
| E5 | Conflicting answer update (two tabs) | `ANSWER_CONFLICT`, then the newer version wins. Single-tab lock notice shown. | M | existing |
| E6 | Network drops mid-exam | Offline banner. Answers kept and re-sent with the same key. | M | existing |
| E7 | Session expires mid-exam | The status line says "Signed out — answers kept on this device". The student can keep answering, and nothing is sent. Submit is held back. **Sign in again** stores the on-device outbox, records `session.invalid` and returns to this exam after sign-in. The attempt resumes and a "Welcome back" banner shows while the outbox is sent; conflicts with another device are shown, never overwritten. A restricted account gets no sign-in button. | M | 6 (done) |

## 4. UI / UX (Student and gateway only)

| ID | Case | Expected | Phase |
|---|---|---|---|
| U1 | Desktop, tablet and mobile (1280 / 820 / 480 px) | No horizontal scroll, readable, touch targets ≥ 44 px | 3, 5 |
| U2 | Keyboard only | Every action reachable, visible focus, logical order | 3, 5 |
| U3 | Screen reader | Labelled fields. Errors announced (`role=alert`). Headings focused on step change. | 3, 5 |
| U4 | Contrast | Text ≥ 4.5:1 | 3, 5 |
| U5 | Loading, empty and error states | Present on every list | 5 |
| U6 | Reduced motion | Animations off when `prefers-reduced-motion` or the in-app preference is set | 3, 5 |

## 5. Automated tests (Phase 8)

**In the repository:** `node --test tests/security/` (Node 18+, no packages). There are 46 tests. They load the
real browser files into an isolated context with fake storage, URL and clock.

| File | Covers |
|---|---|
| `access-policy.test.js` | §4 matrix, deny by default, scopes, environment entry, teacher delegation (Z1, Z2, Z3, Z4, E2) |
| `route-guard.test.js` | Z6, Z7 (allow-list, tampering, 15-minute expiry, one-shot, environment binding), A6, A7, first outcome wins, session keys matching each config |
| `gateway-handoff.test.js` | A9, A10, A11, expiry, corrupt or blocked storage |
| `security-log.test.js` | §10 whitelist, no personal data, ring buffer, blocked storage |

**Browser runs (development only, not in the repository):** each page runs in headless Edge. Results at the end of Phase 8:

| Run | Result |
|---|---|
| Gateway and access-denied | 48 / 48 |
| Phase 4 guard, policy and CSP | 73 / 73 |
| Page sweep | 35 / 35 |
| E7 session expiry mid-exam | 23 / 23 |
| Phase 7 security events | 14 / 14 |
| Teacher Access regression (all pages and detail pages, isolation both ways, expired session, return-to, sign-in hand-off) | 35 / 35 |
| U1–U3 sweep (26 student, gateway and access-denied pages × 1280 / 820 / 480) | 78 / 78 |

**The U1–U3 sweep checks:**
- no sideways scrolling;
- labelled form fields;
- buttons and links with a name;
- `alt` on images;
- no duplicate IDs;
- a visible `h1`.

It also lists tap targets under 24 px at 480 px.

**Found and fixed in Phase 8:**
- The guard treated error codes such as `__proto__` or `constructor` as sign-outs, because it read inherited
  object keys. It now reads only its own codes (`guard.reasonFor`).
- The security log accepted a non-string `reason` or `code` that happened to pass the text pattern. It now accepts strings only.
- On phones (480 px), My Classes scrolled sideways by 81 px. The whole-card link overlay extended past the card.
  The card now hides its overflow (`.cr-card`); nothing visible changes.
- On phones and touch screens, small student-page links (block links, agenda, posts, notifications, activity,
  calendar filters) got a taller tap area. The layout stays the same.

**Known and left as they are:**
- The footer links on the sign-in, registration, recovery and appeal pages are under 24 px tall on phones. They use
  shared styles that Teacher Access also uses, so they are excluded from this brief's UI changes.
- Contrast (U4) and screen-reader behaviour (U3) still need a manual pass. The automated sweep only checks structure.

## 6. Regression

- The old Node harnesses (teacher, 78 checks; posted exams, 56) lived in a temporary folder and were lost. The
  Teacher Access browser regression above replaces the teacher part. Posted exams are covered by E3 and the
  Phase 7 exam-code run, but not by a dedicated 56-check suite.
- Each existing sign-in page still works on its own, without the gateway.
- Central Management live sign-in, masterlists and imports are unchanged.
- Session storage keys and adapter contracts are unchanged.
