"use strict";
// 20261225: class panels (teacher design, student people) and secure-exam warnings.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const plain = (v) => JSON.parse(JSON.stringify(v));
const MIGRATION = "supabase/migrations/20261225000000_class_panels_secure_exams.sql";

function studentAdapter(student) {
  const registered = {};
  const window = { ExamApp: {
    ApiError: function (c, m) { this.code = c; this.message = m; },
    classroom: { registerPartialAdapter: (mode, a) => Object.assign(registered, a) },
    portalAcademicApi: { student },
  } };
  vm.runInNewContext(read("js/classroom/classroom-live-academic.js"), { window });
  vm.runInNewContext(read("js/classroom/classroom-live-exams.js"), { window });
  return registered;
}

test("student class page gets the teacher's design and a names-only People list", async () => {
  const calls = [];
  const a = studentAdapter({
    listClasses: () => Promise.resolve([{ id: "c1", title: "Statics", subjectCode: "CE301", section: "A", instructorName: "Maria Santos",
      description: "BSCE · Year 3", theme: "teal", glyph: "Δ", tagline: "Beams", about: "Line 1\nLine 2", joinedAt: "2026-12-01T00:00:00Z" }]),
    getClassPeople: (id) => { calls.push(id); return Promise.resolve({ total: 2,
      instructors: [{ name: "Engr. Maria Santos", role: "Instructor", department: "Civil" }],
      students: [{ name: "Cruz, Juan", isYou: true, studentId: "24-10001" }, { name: "Reyes, Ana", isYou: false, studentId: "24-10002" }] }); },
    reportIntegrity: (id, p) => { calls.push([id, p.kind]); return Promise.resolve({ recorded: true }); },
  });
  const cls = plain(await a.getClass("t", "c1"));
  assert.equal(cls.theme, "teal");
  assert.equal(cls.tagline, "Beams");
  assert.equal(cls.description, "Line 1\nLine 2", "teacher's description");
  assert.equal(cls.term, "BSCE · Year 3");
  assert.equal(cls.membership.role, "Student");
  const people = plain(await a.getPeople("t", "c1"));
  assert.equal(people.total, 2);
  assert.equal(people.instructors[0].email, "", "no e-mail shown");
  assert.equal(people.students[0].studentId, "24-10001");
  assert.equal(people.students[1].studentId, "", "a classmate's ID is never shown even if sent");
  await a.reportIntegrity("t", "att1", { kind: "screenshot", count: 1, idempotencyKey: "sec_0123456789" });
  assert.deepEqual(plain(calls), ["c1", ["att1", "screenshot"]]);
});

test("API maps only allowed design values", () => {
  const src = read("js/services/portal-academic-api.js");
  assert.match(src, /theme: CLASS_THEMES\.indexOf\(row\.theme\) !== -1 \? row\.theme : "orange"/);
  assert.match(src, /glyph: CLASS_GLYPHS\.indexOf\(row\.glyph\) !== -1 \? row\.glyph : "Σ"/);
  for (const rpc of ["teacher_get_class_panel", "teacher_save_class_profile", "teacher_list_exam_integrity", "student_get_class_people", "student_report_exam_integrity"]) {
    assert.ok(src.includes('"' + rpc + '"'), rpc);
  }
  // The same lists as the database checks.
  const sql = read(MIGRATION);
  const themes = src.match(/CLASS_THEMES = Object\.freeze\(\[([^\]]+)\]/)[1].replace(/"/g, "'");
  const glyphs = src.match(/CLASS_GLYPHS = Object\.freeze\(\[([^\]]+)\]/)[1].replace(/"/g, "'");
  assert.ok(sql.includes("theme in (" + themes + ")"), "theme list matches the database");
  assert.ok(sql.includes("glyph in (" + glyphs + ")"), "glyph list matches the database");
  const css = read("teacher access/student access/css/classroom.css");
  themes.replace(/'/g, "").split(/,\s*/).forEach((t) => assert.ok(t === "orange" || css.includes(".cr-banner--" + t), "banner colour " + t));
});

test("teacher class panel is wired into the Classes page", () => {
  const html = read("teacher access/classes.html");
  assert.ok(html.indexOf("class-panel-ui.js") > html.indexOf("live-transfer-ui.js"));
  const js = read("teacher access/js/pages/classes.js");
  assert.match(js, /ExamApp\.teacherClassPanel\.render\(ctx, id\)/);
  assert.match(js, /"Open class"/);
  const panel = read("teacher access/js/components/class-panel-ui.js");
  assert.match(panel, /saveClassProfile\(c\.classId, \{ theme: state\.theme, glyph: state\.glyph, tagline: tl, description: ds, baseVersion: p\.version \}\)/);
  assert.match(panel, /glyph\.textContent = p\.glyph/, "symbol set as text, never HTML");
  assert.match(read("teacher access/js/pages/grades.js"), /listExamIntegrity\(e\.id\)/);
});

test("migration: RLS on, no direct table access, helpers private", () => {
  const sql = read(MIGRATION);
  for (const t of ["academic_class_profiles", "academic_exam_integrity_events"]) {
    assert.match(sql, new RegExp("alter table public\\." + t + " enable row level security"));
    assert.match(sql, new RegExp("revoke all on table public\\." + t + " from public, anon, authenticated"));
  }
  assert.doesNotMatch(sql, /grant execute on function public\.academic__/);
  assert.match(sql, /grant execute on function public\.student_report_exam_integrity\(uuid, jsonb\) to authenticated, service_role/);
  assert.doesNotMatch(sql, /to anon/);
  const fnCount = (sql.match(/create or replace function public\./g) || []).length;
  assert.equal((sql.match(/^security definer\r?$/gm) || []).length, fnCount);
  assert.equal((sql.match(/^set search_path = ''\r?$/gm) || []).length, fnCount);
});
