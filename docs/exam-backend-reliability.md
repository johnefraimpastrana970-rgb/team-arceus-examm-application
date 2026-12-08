# Examination backend — reliability & capacity proposal

**Status: PROPOSAL FOR REVIEW. Nothing in this document has been built, deployed or applied.**
No database, table, index, policy, function or infrastructure exists for this project today; every "server" rule runs in the browser mock (`js/classroom/classroom-mock.js`). Each item below that creates a schema object or infrastructure needs explicit approval first.

Target: 1,000–3,000 students in one scheduled examination. This target has **not been measured**. It cannot be, until a backend exists in a staging environment. The numbers in §3 are planning estimates to size the first load test, not capacity claims.

---

## 1. What the frontend already guarantees (implemented, tested against the mock)

| Guarantee | How |
|---|---|
| An answer shows **Saved** only after the server confirms it | `exam-take.js` marks a batch saved only on a successful response |
| Retries never apply a save or submit twice | Every start / save / submit carries an `idempotencyKey`; the same key is reused on every retry |
| Newer answers are never silently overwritten | Every answer has a `version`; saves send `baseVersion`; stale saves come back as `conflicts` and the student chooses |
| A timeout is treated as "outcome unknown" | Facade timeout (`config.exams.requestTimeoutMs`) → `TIMEOUT`; saves retry with the same key; submits **check `getAttemptStatus` before retrying** |
| Unsent answers survive reloads, crashes and offline periods | IndexedDB outbox (`js/classroom/answer-store.js`), localStorage fallback |
| Refresh/reconnect never creates an attempt or resets the timer | Start is idempotent and resumes the active attempt; the timer counts to the server's `endsAt` with clock-skew correction |
| One active tab per attempt (same browser) | `js/classroom/single-tab.js` (BroadcastChannel); other devices are covered by versions |
| No auto-submit merely because the connection dropped | Submission is triggered only by the server end time or the student; offline at time-up → the server finalizes what it received and the page lists answers that didn't arrive |
| Clear states | Saving · Saved · Offline · Reconnecting · Save failed · Needs attention (conflict) · Open in another tab |

The backend must honour the same contract (`js/classroom/classroom-api.js`). The rest of this document describes how.

---

## 2. Proposed architecture (smallest setup that can meet the target)

```
students ──HTTPS──► CDN / static hosting (HTML, CSS, JS, images — cacheable, no server load)
          └────────► load balancer ──► API instances × N (stateless, identical)
                                         │  connection pool (per instance)
                                         ▼
                                   PostgreSQL (managed, PITR backups)
                                   + built-in pooler (PgBouncer/Supavisor-style), if the host provides one
```

* **Stateless API instances**: any instance can serve any request, because attempt state, idempotency records and timers live in the database. If one instance fails, the load balancer routes to the others. Students only see a retried request, which is safe because of idempotency keys.
* **One PostgreSQL database** is enough for this workload if writes are small and indexed (§3). **Redis is not proposed**. Idempotency, rate-limit counters and the admission queue fit in Postgres at this scale. Revisit only if load tests show Postgres CPU or locks are the bottleneck.
* **Static assets** (all of `student access/` and `js/`) go on a CDN or static host. They never touch the API.
* No microservices, Kubernetes or extra databases are proposed.

---

## 3. Load model (estimates to size the first test, not measurements)

| Flow | Assumption | Peak request rate at 3,000 students |
|---|---|---|
| Exam start ("doors open") | 3,000 starts within 2 minutes; worst case 60 s | 25–50 req/s (+ step-up e-mail sends, see below) |
| Autosave | Batched after 0.8 s idle; typical student sends 1 save per 10–20 s while active | 150–300 req/s |
| Heartbeat (`getAttemptStatus`) | Every 45 s while visible | ≈ 67 req/s |
| Submit | 3,000 within the last 5 minutes; worst case all at the deadline (auto-submit) | 10–50 req/s, spike to ~3,000 in seconds at the deadline |
| Page loads | Static assets from CDN | 0 API load |

**Each save is one short transaction** (one `UPDATE … WHERE version = $base` per answer in the batch, plus one idempotency row). A small managed Postgres (2 vCPU) commonly sustains well above 300 such writes/s, **but this must be verified by load test** (§9).

**Known pressure points to test first:**
1. **Deadline spike.** Every attempt ending at the same instant produces a burst of timeout submits. Mitigations: the server finalizes lazily at `endsAt` (§5.4), so late client submits are only needed for the last unsent answers within the 15 s grace window. Stagger end times only if the institution allows it.
2. **Step-up e-mails at start.** 3,000 Gmail codes in a few minutes may hit e-mail provider rate limits. Mitigations: ask for the code before the exam window opens (`verificationWindowSeconds` is 10 min), or use the admission queue (§7).
3. **Connection pool exhaustion.** N instances × pool size must stay below the database `max_connections` minus a reserve for admin and migrations (e.g. 4 × 20 = 80 of 100).

---

## 4. Proposed schema (NOT APPLIED — requires approval)

Illustrative PostgreSQL. Names can follow your existing conventions.

```sql
-- One row per attempt. The partial unique index makes a duplicate active attempt impossible.
create table exam_attempts (
  id            uuid primary key default gen_random_uuid(),
  student_id    text        not null,             -- from the authenticated session, never from the request body
  exam_id       text        not null,
  status        text        not null check (status in ('in-progress','submitted')),
  started_at    timestamptz not null default now(),
  ends_at       timestamptz not null,
  submitted_at  timestamptz,
  submit_reason text check (submit_reason in ('manual','timeout')),
  revision      integer     not null default 0
);
create unique index one_active_attempt on exam_attempts (student_id, exam_id) where status = 'in-progress';
create index attempts_by_student on exam_attempts (student_id, exam_id);
create index attempts_due on exam_attempts (ends_at) where status = 'in-progress';

-- One row per answered question; version enables optimistic concurrency.
create table attempt_answers (
  attempt_id  uuid    not null references exam_attempts(id),
  question_id text    not null,
  value       jsonb,
  version     integer not null default 0,
  saved_at    timestamptz not null default now(),
  primary key (attempt_id, question_id)
);

-- Idempotency: one row per (student, key). Response replayed on retries.
create table idempotency_keys (
  student_id  text not null,
  key         text not null,
  operation   text not null,          -- 'start' | 'save' | 'submit'
  fingerprint text not null,          -- hash of the request payload
  response    jsonb not null,
  created_at  timestamptz not null default now(),
  primary key (student_id, key)
);
-- purge rows older than 24 h with a scheduled job

-- Authorized time extensions and operational actions (audit trail).
create table exam_extensions (exam_id text, student_id text, minutes int not null check (minutes between 1 and 240),
  reason text not null, authorized_by text not null, created_at timestamptz default now());
create table ops_incidents (id bigserial primary key, at timestamptz default now(), action text not null,
  actor text not null, details jsonb not null default '{}');

-- Answer keys live in their own table, readable only by the grading role (RLS / grants), never by student APIs.
```

---

## 5. Transaction recipes

### 5.1 Start (idempotent, one active attempt)
```sql
begin;
  select response from idempotency_keys where student_id=$s and key=$k for update;   -- replay if present (verify op + fingerprint)
  -- eligibility: enrolled, window open, attempts left, admissions not paused, step-up fresh (all server-side)
  insert into exam_attempts (student_id, exam_id, status, ends_at)
  values ($s, $e, 'in-progress', least(now() + $duration, $deadline_with_extension))
  on conflict (student_id, exam_id) where status = 'in-progress' do nothing
  returning id;
  -- if nothing returned: select the existing in-progress attempt (resume)
  insert into idempotency_keys (...) values (...);
commit;
```

### 5.2 Save (versioned, never overwrites newer)
```sql
begin;
  -- replay check on idempotency_keys as above
  select status, ends_at from exam_attempts where id=$a and student_id=$s for update;
  -- reject ATTEMPT_CLOSED if status <> 'in-progress' or now() > ends_at (finalize first)
  -- per answer:
  insert into attempt_answers (attempt_id, question_id, value, version) values ($a,$q,$v,1)
    on conflict (attempt_id, question_id) do update
    set value = excluded.value, version = attempt_answers.version + 1, saved_at = now()
    where attempt_answers.version = $base
  returning version;
  -- no row returned → conflict: read current value/version and report it
  update exam_attempts set revision = revision + 1 where id=$a;
  insert into idempotency_keys (...);
commit;    -- respond "saved" ONLY after commit
```

### 5.3 Submit (single finalization)
```sql
begin;
  -- replay check
  -- manual: if any sent baseVersion is stale → ANSWER_CONFLICT (no finalization)
  -- apply sent answers like 5.2 (manual, or timeout within 15 s grace)
  update exam_attempts set status='submitted', submitted_at=least(now(), ends_at), submit_reason=$r
   where id=$a and student_id=$s and status='in-progress'
  returning submitted_at;          -- 0 rows → already submitted: return the existing state
  insert into idempotency_keys (...);
commit;
```

### 5.4 Timeout finalization
* **Lazy:** every read/write of an attempt first runs `update … set status='submitted', submit_reason='timeout', submitted_at=ends_at where id=$a and status='in-progress' and now() >= ends_at`.
* **Sweeper:** a scheduled job (every 30 s) finalizes `attempts_due` rows past `ends_at` in small batches (`limit 500`, `for update skip locked`).
* The server clock (`now()`) is authoritative. Clients only display it.

### 5.5 Database settings
`statement_timeout = 5s`, `idle_in_transaction_session_timeout = 10s`, pool acquire timeout 2 s → respond **503 `SERVER_BUSY` with `Retry-After`** (the client already treats it as retryable). Keep transactions short with no network calls inside. Never load all questions, students or results at once: attempts return only that exam's questions; lists are paginated (`limit`/cursor).

---

## 6. Rate limiting (no new infrastructure)
* Per student: saves ≤ 5/s burst 20; starts ≤ 1/5 s; status ≤ 1/s. Per IP: login and OTP limits (already modelled in the mock's OTP policy).
* Implement at the API layer (in-memory token bucket per instance is acceptable; limits are approximate across instances). Exceeding a limit → 429 with `Retry-After`.

---

## 7. Admission queue (design only, needs approval)
Use only if load tests show the start spike overloads the system.
* **The exam time starts when the attempt is created, never while queued.** A queued student loses no examination time.
* FIFO by queue-ticket time. The page shows position and estimated wait, and refreshes every 5–10 s with jitter.
* Admission rate is set by operations (e.g. 50 starts/s) or automatically lowered when pool wait or p95 latency rises.
* If the exam window would close while students are queued, the queue triggers an **authorized deadline extension** for them (logged), or stops new admissions, per institutional policy.
* Running attempts are never queued: saves and submits always bypass the queue.

The mock already implements the operations switch **Pause new exam starts** (`ADMISSIONS_PAUSED`). Active attempts keep saving and submitting.

---

## 8. Monitoring, logging, incident handling

**Metrics** (per instance and aggregated): request rate, p50/p95/p99 latency, and error rate per endpoint (`start`, `save`, `status`, `submit`); 409 conflicts; idempotent replays; 503/429 counts; DB pool in-use/waiting; DB CPU, connections, locks and slow queries; active attempts; saves/s; save failures; submit failures; queue length and wait. The frontend's `js/services/telemetry.js` already collects client-side latency, retries, conflicts and unconfirmed submits (in memory; `config.telemetry.endpoint` sends them to an approved endpoint).

**Alerts** (starting points): save p95 > 1 s for 2 min; save error rate > 1 %; pool waiting > 0 for 1 min; DB CPU > 80 % for 5 min; submit failures > 0.5 %.

**Structured logs**: JSON lines with `time, level, request_id, route, status, latency_ms, attempt_ref (hashed), error_code`. **Never log** passwords, OTP codes, session tokens, Gmail addresses, names or answer content. Redact `Authorization`, cookies and bodies by default.

**Incident runbook**
1. Detect (alert) → open an incident record (`ops_incidents`).
2. **Pause new admissions** if the system is degraded. Running attempts continue and keep saving.
3. If students lost time, an authorized person grants an **extension** (`exam_extensions`, reason required, logged). Running attempts' `ends_at` moves; clients pick it up from the next save/heartbeat response.
4. Resume admissions. Monitor.
5. Post-incident: export the incident record, affected attempts and extension list.

The mock implements steps 2–3 (Mock mode panel → *Operations*) with an incident log.

**Backups**: enable point-in-time recovery on the managed database; take a pre-exam snapshot; rehearse a restore to staging each term.

---

## 9. Load & stress testing plan (staging only)

Scripts: `docs/loadtest/student-journey.js` (k6). They are **not run**: there is no backend to run them against, and running them against the static file server would measure nothing about exam capacity.

* **Environment:** staging copy of the backend with **synthetic students only**. Never production data. Same instance sizes as production.
* **Scenarios:** baseline 1,000 → peak 1.5× (1,500) → 2× (2,000), then 3,000 if infrastructure permits; a 0→3,000 spike in 60 s; a 2-hour soak at expected load; recovery (kill one API instance mid-test; restart the DB pooler).
* **Journey:** login → open exam → start (with a duplicate start) → 30–60 saves with think time → refresh (getAttempt) → disconnect (pause) → reconnect → submit (plus duplicate simultaneous submit).
* **Pass thresholds (proposal):** save p95 < 800 ms, start p95 < 1.5 s, error rate < 0.5 %, zero 5xx at baseline.
* **Integrity checks after every run** (SQL against staging):
  * duplicates: `select student_id, exam_id, count(*) from exam_attempts where status='in-progress' group by 1,2 having count(*) > 1;` → 0 rows
  * every acknowledged save present: compare k6 acknowledged `(attempt, question, version)` log with `attempt_answers`
  * single finalization: `submitted_at` set once; no attempt with answers newer than `submitted_at` (except grace window)
* **Record:** throughput, latency percentiles, error codes, CPU/memory/DB connections, and integrity results. Report the **measured** capacity and the first bottleneck.

---

## 10. Changes that need your approval (none applied)

1. Choose and provision a backend + managed PostgreSQL (hosting, region, plan).
2. Create the schema in §4 (tables, partial unique index, other indexes, RLS/grants for answer keys).
3. Scheduled jobs: timeout sweeper, idempotency purge.
4. CDN/static hosting for the frontend.
5. Load balancer + 2 or more API instances (or the host's autoscaling).
6. Telemetry endpoint and log destination.
7. (Only if tests require it) admission queue; Redis or other caching.
