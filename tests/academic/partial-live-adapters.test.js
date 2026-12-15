"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "../..");

function ApiError(code, message, details) {
  this.name = "ApiError";
  this.code = code;
  this.message = message;
  this.details = details || {};
}
ApiError.prototype = Object.create(Error.prototype);
ApiError.prototype.constructor = ApiError;

test("classroom live adapter serves migrated operations and fails closed for unmigrated methods", async () => {
  const app = {
    ApiError,
    config: { mode: "mock", exams: { requestTimeoutMs: 100 } },
    auth: { getSession: () => ({ identitySession: { access_token: "live" } }) },
  };
  const context = { window: { ExamApp: app }, Promise, setTimeout, clearTimeout, Date };
  vm.runInNewContext(fs.readFileSync(path.join(root, "js/classroom/classroom-api.js"), "utf8"), context);
  app.classroom.registerPartialAdapter("live", { listClasses: async () => [{ id: "real-class" }] });

  assert.equal(app.classroom.isMock(), false);
  assert.equal((await app.classroom.listClasses("local-session"))[0].id, "real-class");
  await assert.rejects(app.classroom.getClass("local-session", "real-class"), (error) =>
    error.code === "FEATURE_UNAVAILABLE" && error.details.method === "getClass");
});

test("Student classroom adapter delegates only migrated operations to the academic RPC client", async () => {
  const app = {
    ApiError,
    config: { mode: "mock", exams: { requestTimeoutMs: 100 } },
    auth: { getSession: () => ({ identitySession: { access_token: "live" } }) },
    portalAcademicApi: {
      student: {
        listClasses: async () => [{ id: "database-class" }],
        findClassByCode: async (code) => ({ id: code }),
        joinClass: async (code) => ({ id: code }),
      },
    },
  };
  const context = { window: { ExamApp: app }, Promise, setTimeout, clearTimeout, Date };
  vm.runInNewContext(fs.readFileSync(path.join(root, "js/classroom/classroom-api.js"), "utf8"), context);
  vm.runInNewContext(fs.readFileSync(path.join(root, "js/classroom/classroom-live-academic.js"), "utf8"), context);

  assert.equal((await app.classroom.listClasses("student-token"))[0].id, "database-class");
  assert.equal((await app.classroom.findClassByCode("student-token", "code")).id, "code");
  assert.equal((await app.classroom.joinClass("student-token", "code")).id, "code");
});

test("teacher live adapter never falls back to the mock adapter", async () => {
  const app = {
    ApiError,
    config: { mode: "mock" },
    teacherAuth: { getSession: () => ({ identitySession: { access_token: "live" } }) },
  };
  const context = { window: { ExamApp: app }, Promise, setTimeout, clearTimeout, Date, crypto: { getRandomValues: () => {} }, Uint8Array };
  vm.runInNewContext(fs.readFileSync(path.join(root, "teacher access/js/services/teacher-api.js"), "utf8"), context);
  app.teacherApi.registerPartialAdapter("live", { getProfile: async () => ({ employeeId: "T-2026-0001" }) });

  assert.equal(app.teacherApi.isMock(), false);
  assert.equal((await app.teacherApi.getProfile("mock-session")).employeeId, "T-2026-0001");
  await assert.rejects(app.teacherApi.listExams("mock-session"), (error) =>
    error.code === "FEATURE_UNAVAILABLE" && error.details.method === "listExams");
});

test("Teacher academic adapter returns assigned rows and excludes closed rows from Active", async () => {
  const app = {
    ApiError,
    config: { mode: "mock" },
    teacherAuth: { getSession: () => ({ identitySession: { access_token: "live" } }) },
    portalAcademicApi: {
      teacher: {
        listClasses: async () => [
          { classId: "active-class", assignmentId: "active-assignment", classStatus: "active", assignmentStatus: "active", subjectCode: "ENG101", subjectName: "Engineering Mathematics", section: "2A", program: "BSCpE", yearLevel: 2, academicYear: "2026-2027", semester: "first", codeActive: true },
          { classId: "closed-class", assignmentId: "closed-assignment", classStatus: "closed", assignmentStatus: "revoked" },
        ],
      },
    },
  };
  const context = { window: { ExamApp: app }, Promise, setTimeout, clearTimeout, Date, crypto: { getRandomValues: () => {} }, Uint8Array };
  vm.runInNewContext(fs.readFileSync(path.join(root, "teacher access/js/services/teacher-api.js"), "utf8"), context);
  vm.runInNewContext(fs.readFileSync(path.join(root, "teacher access/js/services/teacher-live-academic.js"), "utf8"), context);

  const active = await app.teacherApi.listClasses("teacher-token", { archived: false });
  assert.equal(active.length, 1);
  assert.equal(active[0].id, "active-class");
  assert.equal(active[0].subjectTitle, "Engineering Mathematics");
  const closed = await app.teacherApi.listClasses("teacher-token", { archived: true });
  assert.equal(closed.length, 1);
  assert.equal(closed[0].id, "closed-class");
});

test("Teacher live exam adapter delegates lifecycle and release calls to the authenticated RPC client", async () => {
  const calls = [];
  const app = {
    teacherApi: {
      registerPartialAdapter: (mode, adapter) => { app.adapter = adapter; },
    },
    portalAcademicApi: {
      teacher: {
        listExams: async (status) => { calls.push(["listExams", status]); return []; },
        releaseResults: async (examId) => { calls.push(["releaseResults", examId]); return { released: 2 }; },
      },
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, "teacher access/js/services/teacher-live-exams.js"), "utf8"), {
    window: { ExamApp: app },
  });

  await app.adapter.listExams("session", { status: "published" });
  const result = await app.adapter.releaseResults("session", "exam-1");
  assert.deepEqual(calls, [["listExams", "published"], ["releaseResults", "exam-1"]]);
  assert.deepEqual(result, { released: 2 });
});

test("Super Admin exam review adapter calls guarded review RPCs and validates the queue shape", async () => {
  const requests = [];
  const adapters = {};
  let invalidResponse = false;
  const app = {
    ApiError,
    adminAuth: { getSession: () => ({ token: "admin-token" }) },
    adminApi: { registerAdapter: (mode, adapter) => { adapters[mode] = adapter; } },
    supabaseConfig: { url: "https://example.supabase.co", anonKey: "public-anon-key" },
  };
  const context = {
    window: { ExamApp: app },
    Promise,
    fetch: async (url, options) => {
      requests.push({ url, options });
      return { ok: true, text: async () => invalidResponse ? "{}" : "[]" };
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, "Central management/js/admin-live.js"), "utf8"), context);

  const reviews = await adapters.live.listExamReviews("admin-token");
  assert.equal(Array.isArray(reviews), true);
  assert.equal(reviews.length, 0);
  await adapters.live.decideExam("admin-token", { examId: "exam-1", decision: "approve" });
  assert.equal(requests[0].url, "https://example.supabase.co/rest/v1/rpc/admin_list_exam_reviews");
  assert.equal(requests[1].url, "https://example.supabase.co/rest/v1/rpc/admin_decide_exam");
  assert.equal(JSON.stringify(JSON.parse(requests[1].options.body)), JSON.stringify({
    p_exam_id: "exam-1",
    p_decision: "approve",
    p_note: null,
  }));

  invalidResponse = true;
  await assert.rejects(adapters.live.listExamReviews("admin-token"), (error) =>
    error.code === "INVALID_RESPONSE");
});

test("live teacher class links with legacy IDs route to the live assignment list", async () => {
  let listCalled = false;
  let detailCalled = false;
  let page;
  const ui = {
    h: () => ({ innerHTML: "" }),
    page: (name, handler) => { if (name === "classes") page = handler; },
    param: () => "legacy-class-id",
    pageHead: () => ({}),
    chips: () => ({}),
    loadRegion: (box, label, load) => load(),
    empty: () => {},
  };
  const app = {
    teacherApi: {
      listClasses: async () => { listCalled = true; return []; },
      getClass: async () => { detailCalled = true; return {}; },
    },
    teacherUI: ui,
    teacherConfig: { routes: { classes: "classes.html" } },
    ui: {},
  };
  const context = { window: { ExamApp: app } };
  vm.runInNewContext(fs.readFileSync(path.join(root, "teacher access/js/pages/classes.js"), "utf8"), context);

  page({ session: { identitySession: { access_token: "live" } }, token: "session-token", root: { appendChild: () => {} } });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(listCalled, true);
  assert.equal(detailCalled, false);
});

test("teacher-auth exposes the verified profile on every live teacher page", async () => {
  const profile = {
    employeeId: "T-2026-0001",
    fullName: "Example Teacher",
    role: "teacher",
    status: "active",
  };
  const sessionStorage = {
    getItem: () => JSON.stringify({
      token: "supabase-access-token",
      employeeId: "T-2026-0001",
      identitySession: { access_token: "supabase-access-token" },
      identityProfile: profile,
    }),
    setItem: () => {},
    removeItem: () => {},
  };
  const app = {
    ApiError,
    config: { mode: "live" },
    teacherConfig: { sessionKey: "icct-exam.teacher-session", routes: { signIn: "main.html" } },
  };
  const window = { ExamApp: app, sessionStorage, location: { replace: () => {} } };
  const context = { window, sessionStorage, Promise, setTimeout, clearTimeout, fetch: async () => ({ ok: true }) };

  vm.runInNewContext(fs.readFileSync(path.join(root, "teacher access/js/services/teacher-api.js"), "utf8"), context);
  vm.runInNewContext(fs.readFileSync(path.join(root, "teacher access/js/teacher-auth.js"), "utf8"), context);

  assert.equal(app.teacherApi.isMock(), false);
  assert.equal((await app.teacherApi.getProfile("supabase-access-token")).employeeId, profile.employeeId);
  await assert.rejects(app.teacherApi.listClasses("supabase-access-token"), (error) =>
    error.code === "FEATURE_UNAVAILABLE" && error.details.method === "listClasses");
});

test("live class-code validation matches the database's 12-character alphabet", () => {
  const app = {
    ApiError,
    config: { mode: "mock", exams: { requestTimeoutMs: 100 } },
    auth: { getSession: () => ({ identitySession: { access_token: "live" } }) },
  };
  const context = { window: { ExamApp: app }, Promise, setTimeout, clearTimeout, Date };
  vm.runInNewContext(fs.readFileSync(path.join(root, "js/classroom/classroom-api.js"), "utf8"), context);

  assert.equal(app.classroom.codeError("ABCD-2345-6789"), "");
  assert.match(app.classroom.codeError("ABC234"), /12 characters/);
  assert.match(app.classroom.codeError("ABCD01234567"), /ambiguous/);
});
