"use strict";
// Appeal Center, Phase 2 (Teacher Portal): database safety rules and page wiring.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const sql = read("supabase/migrations/20270101000000_appeal_center_teacher.sql");
const functions = [...sql.matchAll(/create or replace function public\.(\w+)\([\s\S]*?\$\$;/g)].map((m) => ({ name: m[1], body: m[0] }));
const body = (name) => functions.find((f) => f.name === name).body;

test("every function is closed first and resolves the teacher from the session", () => {
  for (const f of functions) {
    assert.ok(sql.includes(`revoke all on function public.${f.name}(`), f.name + " revoked");
    assert.match(f.body, /set search_path = ''/, f.name);
    if (f.name.startsWith("teacher_portal_")) assert.match(f.body, /academic__teacher_id\(\)/, f.name);
  }
  assert.doesNotMatch(sql, /grant execute[^;]*\banon\b/);
  assert.deepEqual([...sql.matchAll(/grant execute on function public\.((?:appeal|academic)__\w+)/g)].map((m) => m[1]), ["appeal__folder_uploadable"]);
});

test("a teacher can never decide an appeal the Super Admin is responsible for", () => {
  const act = body("teacher_portal_student_appeal_action");
  assert.match(act, /a\.assigned_teacher_id = v_teacher and a\.kind <> 'teacher' for update/);
  assert.match(act, /if v_a\.needs_admin and v_action in \('start', 'ask', 'resolve', 'escalate'\) then\s+raise exception '\[ADMIN_REQUIRED\]/);
  assert.doesNotMatch(sql, /needs_admin = false/);
  assert.doesNotMatch(act, /'approved'|'rejected'|'reopened'/);
});

test("teacher output never carries private student messages or Super Admin notes", () => {
  for (const name of ["appeal__teacher_json", "appeal__own_json"]) {
    assert.doesNotMatch(body(name), /student_admin|admin_note|h\.reason/, name);
  }
});

test("existing teacher appeals are copied; the old table is never changed", () => {
  assert.match(sql, /where not exists \(select 1 from public\.appeals a where a\.legacy_reference = t\.reference\)/);
  assert.doesNotMatch(sql, /(update|delete from|insert into|alter table|drop table|truncate)\s+(if exists\s+)?public\.academic_teacher_appeals/i);
  for (const f of ["teacher_portal_submit_appeal", "teacher_portal_respond_appeal"]) assert.match(body(f), /\[PAGE_UPDATED\]/);
});

test("the browser calls exactly the new functions", () => {
  const granted = [...sql.matchAll(/grant execute on function public\.(teacher_portal_\w+)/g)].map((m) => m[1])
    .filter((n) => !["teacher_portal_submit_appeal", "teacher_portal_respond_appeal"].includes(n));
  const api = read("js/services/portal-academic-api.js");
  assert.equal(granted.length, 10);
  for (const n of granted) assert.ok(api.includes(`"${n}"`), n);
  for (const n of ["teacher_portal_submit_appeal", "teacher_portal_respond_appeal"]) assert.ok(!api.includes(`"${n}"`), n + " is no longer called");
});

test("student appeals and own appeals are two separate pages", () => {
  const config = read("teacher access/js/teacher-config.js"), shell = read("teacher access/js/components/teacher-shell.js");
  assert.match(config, /studentAppeals: "student-appeals\.html"/);
  assert.match(shell, /key: "studentAppeals", label: "Student Appeals"/);
  assert.match(shell, /key: "appeals",\s+label: "My Appeals"/);
  assert.match(shell, /^    studentAppeals: '/m, "sidebar icon");
  for (const [page, script] of [["student-appeals.html", "js/pages/student-appeals.js"], ["appeals.html", "js/pages/appeals.js"]]) {
    const html = read("teacher access/" + page);
    const shared = html.indexOf("js/components/teacher-appeal-ui.js"), own = html.indexOf(`"${script}"`);
    assert.ok(shared > 0 && own > shared, page);
  }
  assert.doesNotMatch(read("teacher access/js/pages/student-appeals.js"), /submitAppeal/);
  assert.doesNotMatch(read("teacher access/js/pages/appeals.js"), /StudentAppeal/);
});

test("links from other pages name categories that exist", () => {
  const keys = [...sql.matchAll(/^  \('([a-z-]+)',\s+'teacher', '[^']+',\s+'[^']*', true/gm)].map((m) => m[1]);
  assert.equal(keys.length, 14);
  for (const f of ["classes", "grades", "students", "subjects"]) {
    for (const m of read("teacher access/js/pages/" + f + ".js").matchAll(/R\.appeals \+ "\?new=([a-z-]+)/g)) {
      assert.ok(keys.includes(m[1]) || keys.includes("teacher-" + m[1]), f + ": " + m[1]);
    }
  }
});
