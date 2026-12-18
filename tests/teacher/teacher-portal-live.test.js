"use strict";
// Teacher Portal on Supabase: every page method has a live adapter, every page
// loads it, math symbols only in math subjects, masterlist students accepted.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const MIGRATION = "supabase/migrations/20261223000000_teacher_portal_live.sql";

function loadAdapter() {
  const registered = {};
  const calls = [];
  const window = { ExamApp: {
    ApiError: function (code, message) { this.code = code; this.message = message; },
    teacherConfig: { pageSize: 20 },
    teacherApi: { registerPartialAdapter: (mode, a) => { assert.equal(mode, "live"); Object.assign(registered, a); } },
    portalAcademicApi: { teacher: { portal: (name, params) => { calls.push({ name, params }); return Promise.resolve(
      name === "teacherPortalListActivity" ? { items: [{ id: "l1", action: "exam.code.reveal", target: "Midterm", result: "success", at: "x" }], total: 1, page: 1, pageSize: 20 }
        : name === "teacherPortalMyAppeal" ? { reference: "TCH-APL-2026-000001", categoryLabel: "Masterlist discrepancy", history: [] }
          : /List|listExam/i.test(name) ? [] : {}); } } },
  } };
  vm.runInNewContext(read("teacher access/js/services/teacher-live-portal.js"), { window });
  return { registered, calls };
}

const PAGE_METHODS = ["listSubjects", "getSubject", "getDashboard", "getUnreadCount", "listNotifications", "markNotificationsRead",
  "listActivity", "listAnnouncements", "saveAnnouncement", "setAnnouncementPinned", "archiveAnnouncement", "deleteAnnouncement",
  "listStudents", "getStudent", "getReport", "getAppealOptions", "listAppeals", "getAppeal", "submitAppeal", "respondToAppeal", "requestAppealReopen",
  "listStudentAppeals", "getStudentAppeal", "actOnStudentAppeal", "uploadAppealFile", "getAppealFile",
  "listExamCodes", "generateExamCode", "revealExamCode", "setExamCodeActive", "revokeExamCode"];

test("every remaining Teacher page method has a live (Supabase) adapter", () => {
  const { registered } = loadAdapter();
  PAGE_METHODS.forEach((m) => assert.equal(typeof registered[m], "function", m));
  // Each name is also a declared Teacher API method (registerPartialAdapter rejects others).
  const api = read("teacher access/js/services/teacher-api.js");
  PAGE_METHODS.forEach((m) => assert.match(api, new RegExp('"' + m + '"'), m));
});

test("adapter calls only Teacher Portal RPCs and labels activity", async () => {
  const { registered, calls } = loadAdapter();
  const act = await registered.listActivity("t", { page: 2, action: "exam", result: "denied" });
  assert.equal(act.items[0].label, "Viewed exam code");
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].params)), { p_page: 2, p_page_size: 20, p_group: "exam", p_result: "denied" });
  await registered.markNotificationsRead("t", "all");
  assert.equal(calls[1].params.p_ids, "all");
  const appeal = await registered.getAppeal("t", "TCH-APL-2026-000001");
  assert.equal(appeal.categoryLabel, "Masterlist discrepancy");
  const api = read("js/services/portal-academic-api.js");
  new Set(calls.map((c) => c.name)).forEach((n) => assert.match(api, new RegExp(n + ': "')));
});

test("every Teacher page (except sign-in) loads the live scripts in order", () => {
  const dir = path.join(ROOT, "teacher access");
  fs.readdirSync(dir).filter((f) => f.endsWith(".html") && f !== "main.html").forEach((f) => {
    const html = fs.readFileSync(path.join(dir, f), "utf8");
    const order = ["../js/supabase-config.js", "../js/services/portal-academic-api.js", "js/services/teacher-api.js",
      "js/services/teacher-live-academic.js", "js/services/teacher-live-exams.js", "js/services/teacher-live-portal.js"]
      .map((s) => html.indexOf('<script src="' + s + '"'));
    order.forEach((i, k) => assert.ok(i > 0, f + " is missing script #" + k));
    assert.deepEqual(order.slice().sort((a, b) => a - b), order, f + " loads the scripts out of order");
  });
});

test("math symbols: only math subjects", () => {
  const window = {};
  vm.runInNewContext(read("js/math/math-subject.js"), { window });
  const is = window.ExamApp.mathSubject.is;
  [["MATH101", ""], ["OLMATH1", ""], ["CALC1", ""], ["", "Differential Equations"], ["CE201", "Engineering Mathematics 2"],
    ["STAT1", ""], ["X1", "Calculus 1"]].forEach(([c, t]) => assert.equal(is(c, t), true, c + " " + t));
  [["CE301", "Structural Theory"], ["OLIT01", "Introduction to Computing"], ["OLHCI1", "Human Computer Interaction"],
    ["FORMAT1", "Technical Writing"], ["OLHYD1", "Hydraulics"], ["MATSCI1", "Materials Science"]].forEach(([c, t]) => assert.equal(is(c, t), false, c + " " + t));
  const editor = read("teacher access/js/pages/exam-editor.js");
  // 2026-12-16: math subjects offer multiple choice + typed answer; the symbol
  // groups only appear for older "Math solution" questions.
  assert.match(editor, /if \(mathClass && hasMath\(\)\) \{\s*symbolsBox = /);
  assert.match(editor, /if \(mathClass && X\.mathQuestionTypes\) return X\.mathQuestionTypes\.slice\(\)/);
  assert.match(read("teacher access/exam-editor.html"), /js\/math\/math-subject\.js/);
});

test("migration: masterlist students are accepted; exam codes enforced on start", () => {
  const sql = read(MIGRATION);
  const fn = sql.slice(sql.indexOf("create or replace function public.teacher_import_class_access"));
  assert.doesNotMatch(fn, /v_problems := array_append\(v_problems, 'The Gmail in the file differs/);
  assert.doesNotMatch(fn, /v_problems := array_append\(v_problems, 'This student is "'/);
  assert.match(fn, /v_notes := array_append\(v_notes, 'The Gmail in the file differs from the masterlist; the masterlist Gmail is kept\.'\)/);
  assert.match(fn, /elsif v_dup then\s+v_action := 'already'/);
  assert.match(sql, /before insert on public\.academic_exam_attempts/);
  assert.match(sql, /\[EXAM_CODE_REQUIRED\]/);
  assert.doesNotMatch(sql.slice(sql.indexOf("function public.teacher_publish_exam")), /FEATURE_UNAVAILABLE/);
  // Helpers are never callable from the browser.
  (sql.match(/function public\.(academic__portal_\w+)\(/g) || []).forEach((m) => {
    const name = m.replace(/^function public\./, "").replace(/\($/, "");
    assert.match(sql, new RegExp("revoke all on function public\\." + name + "\\("), name);
  });
});

test("student start: code-protected examinations ask for the code, then start", () => {
  const take = read("js/exam-take.js");
  assert.match(take, /err\.code !== "EXAM_CODE_REQUIRED"/);
  assert.match(take, /live\.unlockExam\(examId, input\.value\)/);
  assert.match(read("js/services/portal-academic-api.js"), /studentUnlockExam: "student_unlock_exam"/);
});
