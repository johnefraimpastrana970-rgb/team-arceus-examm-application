/* Route guard (docs/security/access-control.md §7; test plan A6, A7, Z1, Z2, Z6, Z7, Z11). */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { loadPage, FILES, PATHS } = require("./harness");

const KEYS = { student: "icct-exam.session", teacher: "icct-exam.teacher-session", admin: "icct-exam.admin-session" };
const ROOTS = { student: "../../", teacher: "../", admin: "../" };

function open(env, file, extra = {}) {
  return loadPage({ path: PATHS[env] + file, files: FILES.guardAll, ...extra });
}
function events(page) { return JSON.parse(page.storage.getItem("icct-exam.security-events") || "[]"); }
function returnTo(page) { return JSON.parse(page.storage.getItem("icct-exam.return-to") || "null"); }
function signIn(page, env) { page.storage.setItem(KEYS[env], JSON.stringify({ token: "tok-" + env })); }

test("session keys in the guard equal each environment's own config", () => {
  const p = open("student", "dashboard.html");
  const A = p.ExamApp;
  assert.equal(A.guard.ENVS.student.sessionKey, A.config.sessionKey);
  assert.equal(A.guard.ENVS.teacher.sessionKey, A.teacherConfig.sessionKey);
  assert.equal(A.guard.ENVS.admin.sessionKey, A.adminConfig.sessionKey);
  assert.equal(A.guard.ENVS.teacher.signIn, A.teacherConfig.routes.signIn);
  assert.equal(A.guard.ENVS.admin.signIn, A.adminConfig.routes.signIn);
  assert.equal(A.guard.ENVS.student.signIn, A.config.routes.login);
  assert.ok(Object.isFrozen(A.guard.ENVS) && Object.isFrozen(A.guard.REASON_BY_CODE));
});

for (const env of ["student", "teacher", "admin"]) {
  test(`Z6 ${env}: no session anywhere → gateway, page remembered`, () => {
    const p = open(env, "dashboard.html", { search: "?q=1", hash: "#top" });
    p.ExamApp.guard.missingSession(env);
    assert.deepEqual(p.redirects, [ROOTS[env] + "index.html?reason=unauthenticated"]);
    const r = returnTo(p);
    assert.equal(r.env, env);
    assert.equal(r.page, "dashboard.html?q=1#top");
    assert.equal(events(p).pop().event, "route.unauthenticated");
  });
}

test("Z1/Z2: a session for another environment → access denied (role), nothing remembered", () => {
  for (const [env, other] of [["teacher", "student"], ["admin", "student"], ["admin", "teacher"], ["student", "teacher"]]) {
    const p = open(env, "dashboard.html");
    signIn(p, other);
    p.ExamApp.guard.missingSession(env);
    assert.deepEqual(p.redirects, [ROOTS[env] + "access-denied.html?reason=role"], `${other} on ${env}`);
    assert.equal(returnTo(p), null);
    assert.equal(events(p).pop().event, "route.denied");
  }
});

test("A7: SESSION_INVALID / ADMIN_SESSION_INVALID → expired, session cleared, page remembered", () => {
  for (const [env, code] of [["student", "SESSION_INVALID"], ["teacher", "SESSION_INVALID"], ["admin", "ADMIN_SESSION_INVALID"]]) {
    const p = open(env, "dashboard.html");
    signIn(p, env);
    assert.equal(p.ExamApp.guard.endSession(env, { code }), true);
    assert.equal(p.storage.getItem(KEYS[env]), null, "session cleared");
    assert.deepEqual(p.redirects, [ROOTS[env] + "access-denied.html?reason=expired"]);
    assert.equal(returnTo(p).page, "dashboard.html");
    assert.equal(events(p).pop().event, "session.invalid");
  }
});

test("A6: ACCOUNT_RESTRICTED / ACCOUNT_INACTIVE → restricted, nothing remembered", () => {
  for (const code of ["ACCOUNT_RESTRICTED", "ACCOUNT_INACTIVE"]) {
    const p = open("student", "exams.html");
    signIn(p, "student");
    assert.equal(p.ExamApp.guard.endSession("student", { code }), true);
    assert.deepEqual(p.redirects, ["../../access-denied.html?reason=restricted"]);
    assert.equal(returnTo(p), null);
    assert.equal(events(p).pop().event, "account.restricted");
  }
});

test("other errors are not authorization outcomes: no redirect, session kept", () => {
  for (const err of [{ code: "NETWORK" }, { code: "NOT_FOUND" }, { code: "VALIDATION" }, {}, null, undefined, { code: "__proto__" }]) {
    const p = open("student", "dashboard.html");
    signIn(p, "student");
    assert.equal(p.ExamApp.guard.endSession("student", err), false);
    assert.equal(p.ExamApp.guard.isAuthError(err), false);
    assert.deepEqual(p.redirects, []);
    assert.ok(p.storage.getItem(KEYS.student));
  }
});

test("reasonFor: own codes only (prototype names are not codes)", () => {
  const g = open("student", "dashboard.html").ExamApp.guard;
  assert.equal(g.reasonFor({ code: "SESSION_INVALID" }), "expired");
  assert.equal(g.reasonFor({ code: "ACCOUNT_INACTIVE" }), "restricted");
  for (const code of ["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf", "session_invalid", "", 1]) {
    assert.equal(g.reasonFor({ code }), "", String(code));
    assert.equal(g.isAuthError({ code }), false, String(code));
  }
});

test("inactive Student and Teacher academic identities are routed to restricted access", () => {
  const g = open("student", "dashboard.html").ExamApp.guard;
  assert.equal(g.reasonFor({ code: "STUDENT_SESSION_INVALID" }), "restricted");
  assert.equal(g.reasonFor({ code: "TEACHER_SESSION_INVALID" }), "restricted");
});

test("first outcome wins: later errors don't redirect again", () => {
  const p = open("student", "dashboard.html");
  signIn(p, "student");
  const g = p.ExamApp.guard;
  g.endSession("student", { code: "ACCOUNT_RESTRICTED" });
  g.endSession("student", { code: "SESSION_INVALID" });
  g.missingSession("student");
  g.deny("student", "role");
  assert.deepEqual(p.redirects, ["../../access-denied.html?reason=restricted"]);
  assert.equal(returnTo(p), null, "the later 'expired' did not store a return-to");
});

test("admit: right role passes; wrong role / restricted / malformed → denied and session cleared", () => {
  const cases = [
    ["student", { studentId: "2024-00001", enrollmentStatus: "enrolled" }, null],
    ["teacher", { employeeId: "T-2026-0001", role: "teacher", status: "active" }, null],
    ["admin", { adminId: "a1", role: "super-admin" }, null],
    ["student", { studentId: "2024-00001", enrollmentStatus: "inactive" }, "restricted"],
    ["teacher", { employeeId: "T-2026-0001", role: "teacher", status: "inactive" }, "restricted"],
    ["teacher", { employeeId: "T-2026-0001", role: "student", status: "active" }, "role"],
    ["admin", { adminId: "a1", role: "teacher" }, "role"],
    ["student", { employeeId: "T-2026-0001", role: "teacher", status: "active" }, "role"],
    ["student", null, "role"],
    ["teacher", {}, "role"],
  ];
  for (const [env, profile, reason] of cases) {
    const p = open(env, "dashboard.html");
    signIn(p, env);
    const ok = p.ExamApp.guard.admit(env, profile);
    if (!reason) {
      assert.equal(ok, true, JSON.stringify(profile));
      assert.deepEqual(p.redirects, []);
      assert.ok(p.storage.getItem(KEYS[env]));
    } else {
      assert.equal(ok, false, JSON.stringify(profile));
      assert.deepEqual(p.redirects, [ROOTS[env] + "access-denied.html?reason=" + reason], JSON.stringify(profile));
      assert.equal(p.storage.getItem(KEYS[env]), null);
    }
  }
});

test("admit without the policy module denies everything (deny by default)", () => {
  const p = loadPage({ path: PATHS.student + "dashboard.html",
    files: ["js/config.js", "js/security/security-log.js", "js/security/route-guard.js"] });
  assert.equal(p.ExamApp.guard.admit("student", { studentId: "2024-00001", enrollmentStatus: "enrolled" }), false);
  assert.deepEqual(p.redirects, ["../../access-denied.html?reason=role"]);
});

test("Z7: safePage accepts only this environment's own pages", () => {
  const g = open("student", "dashboard.html").ExamApp.guard;
  const good = {
    "dashboard.html": "dashboard.html",
    "exams.html#upcoming": "exams.html#upcoming",
    "exam-take.html?exam=exm-1": "exam-take.html?exam=exm-1",
    "EXAMS.HTML": "exams.html",
    "class.html?id=c1&tab=x": "class.html?id=c1&tab=x",
  };
  for (const [raw, want] of Object.entries(good)) assert.equal(g.safePage("student", raw), want, raw);

  const bad = [
    "", "main.html", "//evil.com", "https://evil.com/x.html", "http:x.html", "javascript:alert(1)",
    "javascript:alert(1)//.html", "..\\dashboard.html", "../dashboard.html", "/dashboard.html", "\\\\evil.com\\x.html",
    "dashboard.html/../x.html", "%2F%2Fevil.com", "dashboard.html?x=<script>", "dashboard.html#<b>", "dashboard.html?a=b c",
    "data:text/html,x.html", "masterlist.html", "subjects.html", "no-such-page.html", "dashboard.htm", "dashboard.html\n",
    "a".repeat(301), null, undefined, 42, {},
  ];
  for (const raw of bad) assert.equal(g.safePage("student", raw), "", JSON.stringify(raw));
  assert.equal(g.safePage("teacher", "subjects.html"), "subjects.html");
  assert.equal(g.safePage("admin", "masterlist.html?q=x"), "masterlist.html?q=x");
  assert.equal(g.safePage("admin", "exams.html"), "", "student page is not an admin page");
  assert.equal(g.safePage("nowhere", "dashboard.html"), "");
});

test("Z7: takeReturn is one-shot, bound to its environment and expires after 15 minutes", () => {
  const p = open("student", "exams.html", { hash: "#available" });
  const g = p.ExamApp.guard;
  g.rememberReturn("student");
  assert.equal(g.takeReturn("student"), "exams.html#available");
  assert.equal(p.storage.getItem("icct-exam.return-to"), null, "read once");
  assert.equal(g.takeReturn("student"), "dashboard.html", "second read → dashboard");

  g.rememberReturn("student");
  assert.equal(g.takeReturn("teacher"), "dashboard.html", "other environment");
  assert.equal(p.storage.getItem("icct-exam.return-to"), null, "cleared even when refused");

  g.rememberReturn("student");
  p.advance(15 * 60 * 1000 + 1);
  assert.equal(g.takeReturn("student"), "dashboard.html", "older than 15 minutes");
  assert.equal(events(p).pop().event, "redirect.rejected");

  g.rememberReturn("student");
  p.advance(-60 * 1000 * 60);
  assert.equal(g.takeReturn("student"), "dashboard.html", "timestamp in the future");
});

test("Z7: a tampered stored value is dropped and logged", () => {
  const p = open("student", "dashboard.html");
  const tampered = ["//evil.com", "https://evil.com", "javascript:alert(1)", "..\\x.html", "masterlist.html", "main.html"];
  for (const page of tampered) {
    p.storage.setItem("icct-exam.return-to", JSON.stringify({ env: "student", page, at: p.now }));
    assert.equal(p.ExamApp.guard.takeReturn("student"), "dashboard.html", page);
    assert.equal(events(p).pop().event, "redirect.rejected", page);
  }
  for (const raw of ["not json", "null", "[]", "{}", '{"env":"student"}']) {
    p.storage.setItem("icct-exam.return-to", raw);
    assert.equal(p.ExamApp.guard.takeReturn("student"), "dashboard.html", raw);
  }
});

test("rememberReturn on the sign-in page or a bad URL stores nothing", () => {
  const p = open("student", "main.html");
  p.storage.setItem("icct-exam.return-to", JSON.stringify({ env: "student", page: "exams.html", at: p.now }));
  p.ExamApp.guard.rememberReturn("student");
  assert.equal(p.storage.getItem("icct-exam.return-to"), null, "replaces an older value with nothing");

  const q = open("student", "dashboard.html", { hash: "#<script>" });
  q.ExamApp.guard.rememberReturn("student");
  assert.equal(returnTo(q).page, "dashboard.html", "unsafe fragment dropped");
});

test("blocked storage: no crash, user lands on the dashboard", () => {
  const p = open("student", "exams.html");
  p.storage.blocked = true;
  assert.doesNotThrow(() => p.ExamApp.guard.rememberReturn("student"));
  assert.equal(p.ExamApp.guard.takeReturn("student"), "dashboard.html");
  assert.doesNotThrow(() => p.ExamApp.guard.missingSession("student"));
  assert.deepEqual(p.redirects, ["../../index.html?reason=unauthenticated"]);
});
