/* Client security event buffer (docs/security/access-control.md §10). */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { loadPage, FILES, PATHS } = require("./harness");

function fresh(extra = {}) {
  return loadPage({ path: PATHS.student + "exam-take.html", search: "?exam=exm-1&email=a@b.c", hash: "#x", files: FILES.log, ...extra });
}

test("only whitelisted fields are stored", () => {
  const p = fresh();
  const e = p.ExamApp.securityLog.record("route.denied", {
    env: "student", reason: "role", code: "SESSION_INVALID",
    email: "someone@gmail.com", token: "tok-secret", studentId: "2024-00001", otp: "123456", password: "pw", answers: { q1: "A" },
  });
  assert.deepEqual(Object.keys(e).sort(), ["at", "code", "env", "event", "id", "path", "reason"]);
  const stored = p.storage.getItem("icct-exam.security-events");
  for (const secret of ["someone@gmail.com", "tok-secret", "2024-00001", "123456", '"pw"', "q1"]) {
    assert.equal(stored.includes(secret), false, secret);
  }
});

test("path is the page file name only — never the query string or fragment", () => {
  const p = fresh();
  const e = p.ExamApp.securityLog.record("session.invalid", { env: "student" });
  assert.equal(e.path, "exam-take.html");
  assert.equal(p.storage.getItem("icct-exam.security-events").includes("exm-1"), false);
  assert.equal(p.storage.getItem("icct-exam.security-events").includes("a@b.c"), false);
  const q = loadPage({ path: "/x/<script>.html", files: FILES.log });
  assert.equal(q.ExamApp.securityLog.record("route.denied", {}).path, "");
});

test("unknown events are not recorded", () => {
  const p = fresh();
  for (const ev of ["password.typed", "otp.entered", "", null, undefined, "__proto__", "ROUTE.DENIED"]) {
    assert.equal(p.ExamApp.securityLog.record(ev, {}), null, String(ev));
  }
  assert.equal(p.ExamApp.securityLog.list().length, 0);
});

test("values that don't match a strict pattern, or aren't strings, are blanked", () => {
  const p = fresh();
  const L = p.ExamApp.securityLog;
  const bad = [
    { env: "x<script>", reason: "Robert'); DROP", code: "bad code" },
    { env: "STUDENT", reason: "Role", code: "session_invalid" },
    { env: ["student"], reason: ["role"], code: ["SESSION_INVALID"] },
    { env: { toString() { return "student"; } }, reason: { toString() { return "role"; } }, code: 42 },
    { reason: "a".repeat(40), code: "A".repeat(50) },
  ];
  for (const data of bad) {
    const e = L.record("permission.denied", data);
    assert.deepEqual([e.env, e.reason, e.code], ["", "", ""], JSON.stringify(data));
  }
  const good = L.record("permission.denied", { env: "gateway", reason: "exam-code", code: "INVALID_CODE" });
  assert.deepEqual([good.env, good.reason, good.code], ["gateway", "exam-code", "INVALID_CODE"]);
});

test("ring buffer keeps the newest 50", () => {
  const p = fresh();
  const L = p.ExamApp.securityLog;
  for (let i = 0; i < 60; i++) L.record("network.unverified", { env: "student", code: "N" + "X".repeat(i % 5) });
  const list = L.list();
  assert.equal(list.length, 50);
  assert.equal(new Set(list.map((e) => e.id)).size, 50, "ids unique");
  assert.ok(list.every((e) => /^[0-9a-f]{16}$/.test(e.id)));
});

test("corrupt or blocked storage: no crash", () => {
  const p = fresh();
  p.storage.setItem("icct-exam.security-events", "{not json");
  assert.deepEqual([...p.ExamApp.securityLog.list()], []);
  assert.ok(p.ExamApp.securityLog.record("route.denied", {}), "starts a new buffer");
  p.storage.setItem("icct-exam.security-events", '{"a":1}');
  assert.deepEqual([...p.ExamApp.securityLog.list()], []);
  p.storage.blocked = true;
  assert.doesNotThrow(() => p.ExamApp.securityLog.record("route.denied", {}));
  assert.doesNotThrow(() => p.ExamApp.securityLog.clear());
});

test("clear() empties the buffer; the API object is frozen", () => {
  const p = fresh();
  p.ExamApp.securityLog.record("route.denied", {});
  p.ExamApp.securityLog.clear();
  assert.equal(p.ExamApp.securityLog.list().length, 0);
  assert.ok(Object.isFrozen(p.ExamApp.securityLog));
});
