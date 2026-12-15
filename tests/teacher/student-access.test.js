"use strict";
// Upload Center → Student masterlist: file reading, database rules, student "no access" message.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const plain = (v) => JSON.parse(JSON.stringify(v));

function load() {
  const window = { ExamApp: {} };
  vm.runInNewContext(read("teacher access/js/components/student-access-ui.js"), { window });
  return window.ExamApp.teacherStudentAccess;
}

test("names: 'Last, First M.' and names without a comma", () => {
  const S = load();
  assert.deepEqual(plain(S.splitName("DELA CRUZ, JUAN P.")), { last: "DELA CRUZ", first: "JUAN", middle: "P.", guessed: false });
  assert.deepEqual(plain(S.splitName("Santos, Maria Bea")), { last: "Santos", first: "Maria Bea", middle: "", guessed: false });
  assert.deepEqual(plain(S.splitName("Juan Reyes")), { last: "Reyes", first: "Juan", middle: "", guessed: true });
});

test("a teacher's own class list: title rows, Name column, Subject Code + Section", () => {
  const S = load();
  const m = S.mapStudentSheet([
    { line: 1, cells: ["ICCT Colleges — Class list", "", "", "", ""] },
    { line: 2, cells: ["Student No.", "Name", "Gmail", "Subject Code", "Section"] },
    { line: 3, cells: ["24-10001", "Dela Cruz, Juan P.", "Juan.DC@Gmail.com", "OLIT01", "LFCA122M145/M146"] },
    { line: 4, cells: ["24-10002", "Ana Reyes", "", "OLHCI1", "LFCA222M023/M024"] },
    { line: 5, cells: ["", "", "", "", ""] },
  ]);
  assert.equal(m.error, undefined);
  assert.equal(m.hasClassColumns, true);
  assert.deepEqual(plain(m.rows[0]), { line: 3, studentId: "24-10001", lastName: "Dela Cruz", firstName: "Juan", middleName: "P.",
    email: "juan.dc@gmail.com", subjectCode: "OLIT01", section: "LFCA122M145/M146" });
  assert.equal(m.rows[1].lastName, "Reyes");
  assert.equal(m.rows[1].email, undefined);
  assert.match(m.hints[4][0], /no comma/);
  assert.equal(m.rows.length, 2);
});

test("a list without class columns needs one chosen class; no Student ID column is an error", () => {
  const S = load();
  const m = S.mapStudentSheet([{ line: 1, cells: ["ID Number", "Last Name", "First Name"] }, { line: 2, cells: ["24-1", "Go", "Dan"] }]);
  assert.equal(m.hasClassColumns, false);
  assert.match(S.mapStudentSheet([{ line: 1, cells: ["Name", "Gmail"] }]).error, /Student ID/);
});

test("class-access migration: teacher-scoped, never edits masterlist records, sorry message with instructor email", () => {
  const sql = read("supabase/migrations/20261222000000_class_access_masterlist.sql");
  assert.doesNotMatch(sql, /drop table|drop column|delete from|update public\.student_masterlist/i);
  for (const fn of ["teacher_import_class_access", "teacher_revoke_class_access", "teacher_list_access_uploads", "teacher_list_class_students"]) {
    const body = sql.slice(sql.indexOf("function public." + fn + "("));
    assert.match(body.slice(0, 700), /v_teacher text := public\.academic__teacher_id\(\);/, fn + " resolves the signed-in teacher");
  }
  assert.match(sql, /\[NO_CLASS_ACCESS\] Sorry, you don''t have access to this class\./);
  assert.match(sql, /'teacherEmail', v_row\.email/);
  assert.match(sql, /exists \(select 1 from public\.academic_class_access x\s+where x\.class_id = c\.id and x\.student_id = s\.student_id and x\.status = 'active'\)/);
  assert.match(sql, /revoke all on function public\.teacher_import_class_access\(jsonb, uuid, boolean, text, text\) from public, anon, authenticated;/);
});

test("student join dialog shows the sorry message and a Gmail appeal link", () => {
  const ui = read("js/classroom/classroom-ui.js");
  assert.match(ui, /NO_CLASS_ACCESS: 1/);
  assert.match(ui, /Sorry, you don't have access to this class\./);
  assert.match(ui, /https:\/\/mail\.google\.com\/mail\/\?view=cm&fs=1&to=/);
  assert.match(ui, /rel = "noopener noreferrer"/);
  const page = read("teacher access/js/pages/uploads.js");
  assert.match(page, /\["students", "Student masterlist"\]/);
  assert.match(read("teacher access/uploads.html"), /student-access-ui\.js/);
});
