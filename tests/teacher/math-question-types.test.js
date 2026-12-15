"use strict";
// Math subjects: multiple choice and typed answer only (requested 2026-12-16).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

function config() {
  const window = { ExamApp: {} };
  vm.runInNewContext(read("teacher access/js/teacher-config.js"), { window });
  return window.ExamApp.teacherConfig.exams;
}

test("config: math classes offer multiple choice and typed answer", () => {
  const X = config();
  assert.deepEqual(Array.from(X.mathQuestionTypes), ["mcq", "identification"]);
  assert.equal(X.mathTypeLabels.identification, "Typed answer");
  assert.ok(X.mathSymbols.includes("√") && X.mathSymbols.includes("²"));
  assert.ok(X.questionTypes.math, "older Math solution questions stay readable");
});

test("editor: math types, symbol bar, space-free answer keys", () => {
  const js = read("teacher access/js/pages/exam-editor.js");
  assert.match(js, /function offeredTypes\(\)/);
  assert.match(js, /if \(mathClass && X\.mathQuestionTypes\) return X\.mathQuestionTypes\.slice\(\)/);
  assert.match(js, /return Object\.keys\(X\.questionTypes\)\.filter\(function \(k\) \{ return k !== "math"; \}\)/, "Math solution never offered for new questions");
  assert.match(js, /if \(mathClass && q\.type !== "math"\) li\.appendChild\(symbolBar\(li\)\)/);
  assert.match(js, /if \(mathClass\) p\.sections\.forEach/, "keys normalized on save");
  assert.match(js, /if \(mathClass && hasMath\(\)\)/, "symbol groups only for older Math solution questions");
});

test("student: typed math answers lose their spaces like the key", () => {
  const js = read("js/exam-take.js");
  assert.match(js, /mathExam = !!\(ExamApp\.mathSubject && ExamApp\.mathSubject\.is\(att\.subjectCode, att\.subject\)\)/);
  assert.match(js, /setAnswer\(q, mathText\(m\.input\.value\)\)/);
  const html = read("teacher access/student access/exam-take.html");
  assert.ok(html.indexOf("math-subject.js") > 0 && html.indexOf("math-subject.js") < html.indexOf("js/exam-take.js"));
  // Both sides normalize the same way.
  const norm = (s) => String(s || "").normalize("NFC").replace(/\s+/g, "");
  assert.equal(norm(" x + 1 "), "x+1");
  assert.equal(norm("√ 2"), "√2");
  assert.match(js, /function mathText\(s\) \{ return String\(s \|\| ""\)\.normalize\("NFC"\)\.replace\(\/\\s\+\/g, ""\); \}/);
  assert.match(read("teacher access/js/pages/exam-editor.js"), /function mathText\(s\) \{ return String\(s \|\| ""\)\.normalize\("NFC"\)\.replace\(\/\\s\+\/g, ""\); \}/);
});
