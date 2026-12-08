/* ==========================================================================
   k6 load test — complete student examination journey.

   ⚠ FOR A STAGING BACKEND WITH SYNTHETIC STUDENTS ONLY. NOT RUN YET.
   There is no backend in this project; these requests target the endpoints
   PROPOSED in js/classroom/classroom-api.js and docs/exam-backend-reliability.md.
   Never point this at production or real student data.

   Run (after a staging backend exists):
     k6 run -e BASE_URL=https://staging.example.edu -e EXAM_ID=exm-load-1 \
            -e TOKENS=./synthetic-tokens.json -e SCENARIO=baseline docs/loadtest/student-journey.js
   SCENARIO: baseline | peak15 | peak2x | spike | soak
   synthetic-tokens.json: ["<session token of synthetic student 1>", …] (one per VU)
   ========================================================================== */
import http from "k6/http";
import { check, sleep, group } from "k6";
import { Counter, Trend } from "k6/metrics";
import { SharedArray } from "k6/data";
import { uuidv4 } from "https://jslib.k6.io/k6-utils/1.4.0/index.js";

const BASE = __ENV.BASE_URL;
const EXAM = __ENV.EXAM_ID || "exm-load-1";
const TOKENS = new SharedArray("tokens", () => JSON.parse(open(__ENV.TOKENS || "./synthetic-tokens.json")));

const saveLatency = new Trend("save_latency", true);
const submitLatency = new Trend("submit_latency", true);
const conflicts = new Counter("save_conflicts");
const duplicateAttempts = new Counter("duplicate_attempts");
const ackedSaves = new Counter("acknowledged_saves");

const SCENARIOS = {
  baseline: { executor: "ramping-vus", startVUs: 0, stages: [{ duration: "3m", target: 1000 }, { duration: "15m", target: 1000 }, { duration: "2m", target: 0 }] },
  peak15:   { executor: "ramping-vus", startVUs: 0, stages: [{ duration: "3m", target: 1500 }, { duration: "15m", target: 1500 }, { duration: "2m", target: 0 }] },
  peak2x:   { executor: "ramping-vus", startVUs: 0, stages: [{ duration: "4m", target: 2000 }, { duration: "15m", target: 2000 }, { duration: "2m", target: 0 }] },
  spike:    { executor: "ramping-vus", startVUs: 0, stages: [{ duration: "60s", target: 3000 }, { duration: "10m", target: 3000 }, { duration: "1m", target: 0 }] },
  soak:     { executor: "constant-vus", vus: 1000, duration: "2h" },
};

export const options = {
  scenarios: { journey: Object.assign({ exec: "journey", gracefulStop: "60s" }, SCENARIOS[__ENV.SCENARIO || "baseline"]) },
  thresholds: {
    http_req_failed: ["rate<0.005"],
    save_latency: ["p(95)<800"],
    submit_latency: ["p(95)<1500"],
    duplicate_attempts: ["count==0"],
  },
};

function headers(token) {
  return { headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, timeout: "10s" };
}

/* Retry an idempotent request on network errors / 5xx with the SAME key. */
function idempotent(fn, tries) {
  let res;
  for (let i = 0; i < (tries || 4); i++) {
    res = fn();
    if (res.status && res.status < 500 && res.status !== 0) return res;
    sleep(Math.min(8, Math.pow(2, i)) * (0.5 + Math.random() / 2));
  }
  return res;
}

export function journey() {
  const token = TOKENS[(__VU - 1) % TOKENS.length];
  const h = headers(token);
  let attempt;

  group("open exam", () => {
    const r = http.get(`${BASE}/api/student/exams/${EXAM}`, h);
    check(r, { "exam 200": (x) => x.status === 200 });
  });

  group("start (with duplicate)", () => {
    const key = "start_" + uuidv4();
    const body = JSON.stringify({ idempotencyKey: key });
    const a = idempotent(() => http.post(`${BASE}/api/student/exams/${EXAM}/attempts`, body, h));
    const b = http.post(`${BASE}/api/student/exams/${EXAM}/attempts`, JSON.stringify({ idempotencyKey: "start_" + uuidv4() }), h);
    check(a, { "start 200": (x) => x.status === 200 });
    attempt = a.json();
    if (b.status === 200 && b.json("id") !== attempt.id) duplicateAttempts.add(1);
  });
  if (!attempt || !attempt.id) return;

  const versions = Object.assign({}, attempt.versions || {});
  const questions = (attempt.questions || []).map((q) => q.id);
  const saves = 30 + Math.floor(Math.random() * 30);

  group("answer + autosave", () => {
    for (let i = 0; i < saves; i++) {
      const q = questions[i % questions.length];
      const key = "save_" + uuidv4();
      const body = JSON.stringify({ idempotencyKey: key, answers: { [q]: { value: "answer " + i, baseVersion: versions[q] || 0 } }, flags: {} });
      const t0 = Date.now();
      const r = idempotent(() => http.patch(`${BASE}/api/student/attempts/${attempt.id}/answers`, body, h));
      saveLatency.add(Date.now() - t0);
      if (check(r, { "save 200": (x) => x.status === 200 })) {
        const j = r.json();
        Object.assign(versions, j.versions || {});
        if ((j.conflicts || []).length) conflicts.add(j.conflicts.length);
        ackedSaves.add(1);
      }
      sleep(5 + Math.random() * 15);                      // think time between bursts
      if (i === 10) {                                      // refresh mid-exam
        const g = http.get(`${BASE}/api/student/attempts/${attempt.id}`, h);
        check(g, { "refresh keeps attempt": (x) => x.status === 200 && x.json("id") === attempt.id });
      }
      if (i === 20) sleep(20);                             // disconnect / reconnect
    }
  });

  group("submit (with duplicate)", () => {
    const key = "submit_" + uuidv4();
    const body = JSON.stringify({ idempotencyKey: key, answers: {}, flags: {}, reason: "manual" });
    const t0 = Date.now();
    const r1 = idempotent(() => http.post(`${BASE}/api/student/attempts/${attempt.id}/submit`, body, h));
    const r2 = http.post(`${BASE}/api/student/attempts/${attempt.id}/submit`, JSON.stringify({ idempotencyKey: "submit_" + uuidv4(), answers: {}, flags: {}, reason: "manual" }), h);
    submitLatency.add(Date.now() - t0);
    check(r1, { "submit 200": (x) => x.status === 200 });
    check(r2, { "duplicate submit same time": (x) => x.status === 200 && x.json("submittedAt") === r1.json("submittedAt") });
    const s = http.get(`${BASE}/api/student/attempts/${attempt.id}/status`, h);
    check(s, { "status submitted": (x) => x.json("status") === "submitted" });
  });
}
