"use strict";
// Teacher import / export helpers (live portal) and the class-students migration.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..", "..");

function load() {
  const window = { ExamApp: { teacherUI: { h: () => ({}) }, ui: {}, ApiError: function (c, m) { this.code = c; this.message = m; } } };
  const code = fs.readFileSync(path.join(ROOT, "teacher access/js/components/live-transfer-ui.js"), "utf8");
  vm.runInNewContext(code, { window, URL, Blob: function () {}, setTimeout, document: {} });
  return window.ExamApp.teacherTransfer;
}

test("student CSV: loose headers, quoted fields, BOM, 'Last, First' names", () => {
  const X = load();
  const csv = "﻿Student No.,Name,Gmail,Section\r\n24-1,\"Reyes, Ana\",ana@gmail.com,BSCE - 3A\r\n\r\n\"24-2\",\"Cruz, \"\"JJ\"\" Juan\",jj@gmail.com,\n";
  const p = X.parseStudents(csv);
  assert.equal(p.error, undefined);
  assert.equal(p.rows.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(p.rows[0])), { line: 2, studentId: "24-1", email: "ana@gmail.com", section: "BSCE - 3A", lastName: "Reyes", firstName: "Ana" });
  assert.equal(p.rows[1].firstName, "\"JJ\" Juan");
});

test("student CSV: missing required columns and empty files are refused", () => {
  const X = load();
  assert.match(X.parseStudents("last_name,first_name\nA,B").error, /student_id/);
  assert.match(X.parseStudents("student_id,gmail\n1,a@gmail.com").error, /last_name/);
  assert.match(X.parseStudents("").error, /empty/);
  assert.match(X.parseStudents("student_id,last_name,first_name\n").error, /no student rows/);
});

test("CSV export guards against spreadsheet formulas and quotes commas", () => {
  const X = load();
  assert.equal(X.toCsv(["a", "b"], [["=SUM(A1)", "x,y"], ["-1", "@me"]]), "a,b\r\n'=SUM(A1),\"x,y\"\r\n'-1,'@me");
});

test("post step follows the database lifecycle", () => {
  const X = load();
  assert.equal(X.postStep({ status: "draft", requiresApproval: false }).verb, "post");
  assert.equal(X.postStep({ status: "returned", requiresApproval: true }).verb, "post");   // no department approval
  assert.equal(X.postStep({ status: "approved" }).verb, "publish");
  assert.equal(X.postStep({ status: "pending" }), null);
  assert.equal(X.postStep({ status: "published" }), null);
  assert.equal(X.postStep({ status: "draft", classArchived: true }), null);
});

test("class-students migration: teacher-scoped, never edits existing records, needs a key to apply", () => {
  const sql = fs.readFileSync(path.join(ROOT, "supabase/migrations/20261217000000_teacher_class_students.sql"), "utf8");
  assert.match(sql, /create or replace function public\.teacher_list_class_students\(p_class_id uuid\)/);
  assert.match(sql, /create or replace function public\.teacher_import_class_students\(/);
  // Both functions resolve the signed-in teacher and only touch that teacher's class.
  assert.equal((sql.match(/v_teacher text := public\.academic__teacher_id\(\);/g) || []).length, 2);
  assert.equal((sql.match(/where c\.id = p_class_id and a\.teacher_id = v_teacher;/g) || []).length, 2);
  // Existing masterlist rows are only read; upsert is used for new students only.
  assert.equal((sql.match(/admin__upsert_student\(/g) || []).length, 2);  // prerequisite check + create branch
  assert.match(sql, /if v_item\.value->>'action' = 'create' then\s+perform public\.admin__upsert_student/);
  assert.doesNotMatch(sql, /update public\.student_masterlist/);
  // Apply is idempotent.
  assert.match(sql, /academic_exam__idempotency_get\('teacher', v_teacher, p_idempotency_key, 'importClassStudents'/);
  // Browser access: authenticated only.
  assert.match(sql, /revoke all on function public\.teacher_import_class_students\(uuid, jsonb, boolean, text\) from public, anon, authenticated;/);
  assert.match(sql, /grant execute on function public\.teacher_import_class_students\(uuid, jsonb, boolean, text\) to authenticated, service_role;/);
  assert.doesNotMatch(sql, /drop table|drop column|delete from/i);
});
