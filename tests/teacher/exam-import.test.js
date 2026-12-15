"use strict";
// Examination import checker (teacher access/js/components/exam-import.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const plain = (v) => JSON.parse(JSON.stringify(v));

const window = { ExamApp: {} };
vm.runInNewContext(read("teacher access/js/components/exam-import.js"), { window });
const X = window.ExamApp.examImport;

function exportFile(exam, extra) {
  return JSON.stringify(Object.assign({ format: "icct-exam", formatVersion: 1, exam }, extra || {}));
}
const MCQ = { id: "q1", type: "mcq", prompt: "Unit of force?", points: 1, options: [{ id: "a", label: "Joule" }, { id: "b", label: "Newton" }], answer: "b" };

test("a clean export imports with the same questions and no dates", () => {
  const r = X.fromJson(exportFile({ title: "Statics Quiz", type: "Quiz", durationMinutes: 45, attemptsAllowed: 2,
    availableAt: "2026-01-01T00:00:00Z", deadline: "2026-01-02T00:00:00Z",
    settings: { shuffleQuestions: false, shuffleChoices: true, tools: ["calculator", "calculator", "browser"] },
    sections: [{ id: "s1", title: "Part I", questions: [MCQ,
      { id: "q2", type: "tf", prompt: "Steel is an alloy.", points: 1, answer: true },
      { id: "q3", type: "identification", prompt: "Symbol of sodium", points: 2, answer: ["Na", " na "] },
      { id: "q4", type: "enumeration", prompt: "Two laws", points: 2, answer: { count: 2, items: [["First"], ["Second", "2nd"], ["Third"]] } },
      { id: "q5", type: "essay", prompt: "Explain.", points: 10, answer: null, guide: "Key points" }] }] }));
  assert.equal(r.problems.length, 0, JSON.stringify(r.problems));
  const d = plain(r.doc);
  assert.equal(d.title, "Statics Quiz");
  assert.equal(d.durationMinutes, 45);
  assert.equal(d.availableAt, "");
  assert.equal(d.deadline, "");
  assert.ok(r.notes.some((n) => /opening and closing times/.test(n)));
  assert.deepEqual(d.settings.tools, ["calculator"], "unknown and repeated tools dropped");
  assert.equal(d.settings.shuffleQuestions, false);
  assert.deepEqual(d.sections[0].questions.map((q) => q.id), ["q1", "q2", "q3", "q4", "q5"]);
  assert.equal(d.sections[0].questions[0].answer, "b");
  assert.deepEqual(d.sections[0].questions[2].answer, ["Na", "na"]);
  assert.deepEqual(d.sections[0].questions[3].answer, { count: 2, items: [["First"], ["Second", "2nd"], ["Third"]] });
  assert.deepEqual(X.summary(r.doc).byType.mcq, 1);
  assert.equal(X.summary(r.doc).points, 16);
});

test("untrusted extras are stripped: unknown keys, __proto__, scripts in images", () => {
  const evil = JSON.parse(JSON.stringify(MCQ));
  evil.html = "<script>alert(1)</script>";
  evil.image = { name: "x.svg", dataUrl: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=", alt: "" };
  const raw = '{"format":"icct-exam","exam":{"title":"T est","__proto__":{"polluted":true},"evil":1,' +
    '"math":{"approved":true,"groups":[{"__proto__":{"x":1},"name":"g"}]},' +
    '"sections":[{"questions":[' + JSON.stringify(evil) + ']}]}}';
  const r = X.fromJson(raw);
  assert.equal(r.problems.length, 0);
  const q = r.doc.sections[0].questions[0];
  assert.equal("html" in q, false);
  assert.equal("image" in q, false, "SVG picture dropped");
  assert.ok(r.notes.some((n) => /picture was left out/.test(n)));
  assert.equal("evil" in r.doc, false);
  assert.equal({}.polluted, undefined);
  assert.equal(r.doc.math.approved, false, "symbols need approval again");
  assert.equal(Object.keys(r.doc.math.groups[0]).join(), "name");
});

test("a real PNG picture is kept", () => {
  const q = Object.assign({}, MCQ, { image: { name: "fig.png", dataUrl: "data:image/png;base64,iVBORw0KGgo=", alt: "Figure 1" } });
  const r = X.fromJson(exportFile({ title: "Pics", sections: [{ questions: [q] }] }));
  assert.equal(r.doc.sections[0].questions[0].image.alt, "Figure 1");
});

test("broken questions are reported, not silently changed", () => {
  const r = X.fromJson(exportFile({ title: "Bad", sections: [{ questions: [
    Object.assign({}, MCQ, { answer: "z" }),
    { id: "q2", type: "tf", prompt: "x", points: 1, answer: "maybe" },
    { id: "q3", type: "code", prompt: "x", points: 1 },
    { id: "q4", type: "essay", prompt: "  ", points: 1 },
    { id: "q5", type: "essay", prompt: "x", points: 0 },
    { id: "q6", type: "enumeration", prompt: "x", points: 1, answer: { count: 3, items: [["a"]] } },
  ] }] }));
  const msgs = r.problems.map((p) => p.message).join("\n");
  assert.match(msgs, /question 1 has no correct choice/);
  assert.match(msgs, /question 2 needs True or False/);
  assert.match(msgs, /question 3 has an unsupported type/);
  assert.match(msgs, /question 4 has no question text/);
  assert.match(msgs, /question 5 needs points/);
  assert.match(msgs, /question 6 asks for 3 items but lists only 1/);
});

test("duplicate or unsafe question IDs get fresh ones; text is cleaned", () => {
  const r = X.fromJson(exportFile({ title: "Ids", sections: [{ questions: [
    Object.assign({}, MCQ, { id: "same" }), Object.assign({}, MCQ, { id: "same" }), Object.assign({}, MCQ, { id: "../x" }),
    Object.assign({}, MCQ, { id: "q9", prompt: "Hidden‮text\u0000 SAÑEZ" })] }] }));
  const ids = r.doc.sections[0].questions.map((q) => q.id);
  assert.equal(new Set(ids).size, 4);
  assert.equal(ids[0], "same");
  ids.forEach((id) => assert.match(id, /^[A-Za-z0-9_-]{1,40}$/));
  assert.equal(r.doc.sections[0].questions[3].prompt, "Hiddentext SAÑEZ");
});

test("limits: 200 questions, 20 parts, not an export, bad JSON", () => {
  const many = Array.from({ length: 201 }, (_, i) => Object.assign({}, MCQ, { id: "q" + i }));
  assert.match(X.fromJson(exportFile({ title: "Big", sections: [{ questions: many }] })).problems.map((p) => p.message).join(), /at most 200 questions/);
  const parts = Array.from({ length: 21 }, () => ({ questions: [MCQ] }));
  assert.match(X.fromJson(exportFile({ title: "Parts", sections: parts })).problems[0].message, /at most 20 parts/);
  assert.match(X.fromJson('{"exam":{}}').problems[0].message, /not an examination exported/);
  assert.match(X.fromJson("{oops").problems[0].message, /not valid JSON/);
});

const row = (line, cells) => ({ line, cells });

test("question sheet: template round-trips into a valid draft", () => {
  // Same parsing as ExamApp.adminImportFile.readCsvText for this simple template.
  const lines = X.template().replace(/^﻿/, "").split("\r\n");
  const rows = lines.map((l, i) => row(i + 1, l.match(/("([^"]|"")*"|[^,]*)(,|$)/g).slice(0, 11).map((c) => c.replace(/,$/, "").replace(/^"|"$/g, "").replace(/""/g, '"'))));
  const r = X.fromSheet(rows);
  assert.equal(r.problems.length, 0, JSON.stringify(r.problems));
  const s = X.summary(r.doc);
  assert.equal(s.questions, 5);
  assert.equal(s.sections, 3);
  const qs = r.doc.sections.flatMap((x) => x.questions);
  assert.equal(qs[0].answer, "b");
  assert.equal(qs[0].options[1].label, "Newton");
  assert.equal(qs[1].answer, true);
  assert.deepEqual(plain(qs[3].answer), { count: 2, items: [["First law", "law of energy conservation"], ["Second law"], ["Third law"], ["Zeroth law"]] });
  assert.equal(qs[4].guide, "Definition, purpose, one example");
  assert.equal(r.doc.examType, "mixed");
});

test("question sheet: answers by text, friendly type names, row numbers in problems", () => {
  const r = X.fromSheet([
    row(1, ["Type", "Question", "Points", "Option A", "Option B", "Correct Answer"]),
    row(2, ["Multiple Choice", "Pick B", "2", "Alpha", "Beta", "beta"]),
    row(3, ["True or False", "Yes?", "", "", "", "T"]),
    row(4, ["multiple choice", "No key", "1", "A1", "B1", "C"]),
    row(5, ["", "", "", "", "", ""]),
  ]);
  assert.equal(r.problems.length, 1);
  assert.equal(r.problems[0].line, 4);
  assert.match(r.problems[0].message, /^Row 4 has no correct choice/);
  assert.match(X.fromSheet([row(1, ["question", "points"]), row(2, ["x", "1"])]).problems[0].message, /Missing column: type/);
});

test("dialog wiring: checked file, new dates, scripts loaded", () => {
  const ui = read("teacher access/js/components/live-transfer-ui.js");
  assert.match(ui, /ExamApp\.examImport/);
  assert.match(ui, /result\.problems\.length \|\| !result\.doc/);
  assert.match(ui, /Dates are never copied from a file/);
  for (const page of ["teacher access/exams.html", "teacher access/exam-post.html"]) {
    const html = read(page);
    const a = html.indexOf("admin-import-file.js"), b = html.indexOf("exam-import.js"), c = html.indexOf("live-transfer-ui.js");
    assert.ok(a > 0 && a < b && b < c, page + " loads the reader and checker before the dialog");
  }
});
