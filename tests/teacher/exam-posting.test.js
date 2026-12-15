"use strict";
// Friendlier exam / quiz posting, announcement composer and exam delivery (20261226).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

function transfer(confirmAnswer) {
  const calls = [];
  const window = { ExamApp: {
    teacherUI: { h: () => ({}), dayTime: (s) => "DAY(" + s + ")", announce: (m) => calls.push(["announce", m]),
      confirm: (o) => { calls.push(["confirm", o.message]); return Promise.resolve(confirmAnswer !== false); } },
    ui: {}, ApiError: function (c, m) { this.code = c; this.message = m; },
    portalAcademicApi: { teacher: {
      submitExam: (id, v) => { calls.push(["submit", id, v]); return Promise.resolve({ id, version: v + 1, status: "approved" }); },
      publishExam: (id, v) => { calls.push(["publish", id, v]); return Promise.resolve({ id, status: "published" }); },
    } },
  } };
  vm.runInNewContext(read("teacher access/js/components/live-transfer-ui.js"), { window, URL, Blob: function () {}, setTimeout, document: {} });
  return { X: window.ExamApp.teacherTransfer, calls };
}

const soon = (h) => new Date(Date.now() + h * 3600e3).toISOString();
const EXAM = { id: "e1", status: "draft", version: 3, title: "Quiz 1", subjectCode: "CE301", section: "A",
  availableAt: soon(1), deadline: soon(3), durationMinutes: 30, questionCount: 10, totalPoints: 10, codeRequired: false };

test("post: draft is submitted then published in one step, with a plain summary", async () => {
  const { X, calls } = transfer();
  const res = await X.postExam({}, EXAM);
  assert.equal(res.status, "published");
  assert.deepEqual(calls.filter((c) => c[0] !== "confirm" && c[0] !== "announce").map((c) => c[0]), ["submit", "publish"]);
  const msg = calls.find((c) => c[0] === "confirm")[1];
  assert.match(msg, /Classwork right away/);
  assert.match(msg, /30 minutes each/);
  assert.match(msg, /10 questions · 10 points/);
  assert.match(msg, /secure full-screen/);
  assert.equal(X.postStep({ status: "approved" }).label, "Post to class", "no 'Publish' jargon");
});

test("post: refused early, in plain words, when times or questions are missing", async () => {
  const { X, calls } = transfer();
  assert.match(X.postProblem(Object.assign({}, EXAM, { availableAt: "" })), /Set when it opens and when it closes/);
  assert.match(X.postProblem(Object.assign({}, EXAM, { deadline: soon(-1) })), /already passed/);
  assert.match(X.postProblem(Object.assign({}, EXAM, { questionCount: 0 })), /no questions/);
  assert.equal(X.postProblem(EXAM), "");
  await assert.rejects(X.postExam({}, Object.assign({}, EXAM, { deadline: "" })), (e) => e.code === "LOCAL" && /Set when it opens/.test(e.message));
  assert.equal(calls.length, 0, "nothing sent, no confirm shown");
});

test("post: cancelling the confirmation sends nothing", async () => {
  const { X, calls } = transfer(false);
  assert.equal(await X.postExam({}, EXAM), null);
  assert.equal(calls.filter((c) => c[0] === "submit" || c[0] === "publish").length, 0);
});

test("editor: readiness checklist and one-step Save and post", () => {
  const js = read("teacher access/js/pages/exam-editor.js");
  assert.match(js, /function readiness\(\)/);
  assert.match(js, /"Save and post to class"/);
  for (const rule of ["mark the correct choice", "choose True or False", "add at least one accepted answer", "Set when it opens and when it closes",
    "at least \" \\+ d \\+ \" minutes", "Add at least one question"]) assert.match(js, new RegExp(rule), rule);
  assert.match(js, /closing time set to|Closing time set to/, "closing time suggested from opening + duration");
  assert.match(js, /T\.param\("type"\)/, "new quiz / examination type comes from the dialog");
  assert.ok(read("teacher access/exam-editor.html").indexOf("live-transfer-ui.js") > 0, "posting module loaded on the editor");
  const list = read("teacher access/js/pages/exams.js");
  assert.match(list, /"Ready to post"/);
  assert.match(list, /New quiz/);
  assert.match(list, /function when\(e\)/);
});

test("announcements: all classes, exam reminder, early checks", () => {
  const js = read("teacher access/js/pages/announcements.js");
  assert.match(js, /All my classes/);
  assert.match(js, /Reminder: /);
  assert.match(js, /Choose at least one class/);
  assert.match(js, /Choose a time in the future/);
  assert.match(js, /c\.classId && c\.classStatus === "active"/, "live: only real active classes");
  assert.match(read("teacher access/student access/css/classroom.css"), /\.cr-post__body \{[^}]*white-space: pre-line/);
});

test("student: question pictures only as inline PNG/JPEG, part titles shown", () => {
  const ui = read("js/classroom/classroom-ui.js");
  assert.match(ui, /\^data:image\\\/\(png\|jpeg\);base64,/);
  assert.match(read("js/exam-take.js"), /exam-q__part/);
  const sql = read("supabase/migrations/20261226000000_exam_delivery.sql");
  assert.match(sql, /student_questions\(v_exam\.document, v_attempt\.id::text\)/, "per-attempt order");
  assert.match(sql, /showUnit\}'\) = 'true'::jsonb/, "unit only when the teacher shows it");
  assert.doesNotMatch(sql, /grant execute/);
});
