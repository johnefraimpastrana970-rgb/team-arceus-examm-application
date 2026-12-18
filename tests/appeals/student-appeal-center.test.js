"use strict";
// Appeal Center, Phase 1 (Student Portal): database safety rules and page wiring.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const sql = read("supabase/migrations/20261231000000_appeal_center.sql");
const functions = [...sql.matchAll(/create or replace function public\.(\w+)\([\s\S]*?\$\$;/g)].map((m) => ({ name: m[1], body: m[0] }));

test("every appeal table has RLS on and no browser access", () => {
  const tables = [...sql.matchAll(/create table if not exists public\.(\w+)/g)].map((m) => m[1]);
  assert.ok(tables.length >= 9);
  const revoke = /revoke all on (public\.appeal_categories[\s\S]*?);/.exec(sql)[1];
  for (const t of tables) {
    assert.ok(sql.includes(`alter table public.${t} enable row level security;`), t + " RLS");
    assert.match(revoke, new RegExp("public\\." + t + "\\b"), t + " revoked");
  }
  assert.doesNotMatch(sql, /grant (select|insert|update|delete|all)[^;]* to (anon|authenticated)/i);
});

test("every function is closed first; signed-out callers get none", () => {
  assert.ok(functions.length >= 20);
  for (const f of functions) {
    assert.ok(sql.includes(`revoke all on function public.${f.name}(`), f.name + " revoked");
    assert.match(f.body, /set search_path = ''/, f.name + " search_path");
  }
  assert.doesNotMatch(sql, /grant execute[^;]*\banon\b/);
  const helpers = [...sql.matchAll(/grant execute on function public\.(appeal__\w+)/g)].map((m) => m[1]).sort();
  assert.deepEqual(helpers, ["appeal__folder_uploadable", "appeal__object_readable", "appeal__object_registered"], "only what Storage rules need");
});

test("student functions take the student from the session, never from the page", () => {
  for (const f of functions.filter((x) => x.name.startsWith("student_"))) {
    assert.match(f.body, /academic__student_id\(\)/, f.name);
    assert.doesNotMatch(f.body, /p->>'student_?id'/i, f.name);
  }
});

test("student output never carries staff-only text", () => {
  const body = functions.find((f) => f.name === "appeal__student_json").body;
  assert.doesNotMatch(body, /\bh\.reason\b|'reason'/);
  assert.doesNotMatch(body, /admin_note|teacher_note|teacher_admin/);
});

test("the browser calls exactly the functions the migration grants", () => {
  const granted = [...sql.matchAll(/grant execute on function public\.(student_\w+)/g)].map((m) => m[1]);
  const api = read("js/services/portal-academic-api.js");
  assert.equal(granted.length, 11);
  for (const name of granted) assert.ok(api.includes(`"${name}"`), name);
});

test("before the migration is live, students get a calm message, not a setup error", () => {
  const api = read("js/services/portal-academic-api.js");
  const m = /if \((\/\^\(student.*?\/i)\.test\(rpc\)\) \{\s+return failure\("FEATURE_UNAVAILABLE"/.exec(api);
  assert.ok(m, "appeal and notification functions have their own message");
  const pattern = new RegExp(m[1].slice(1, -2), "i");
  for (const name of ["student_list_appeals", "student_submit_appeal", "student_list_notifications", "teacher_portal_student_appeals", "teacher_portal_my_appeal"]) assert.match(name, pattern);
  for (const name of ["student_list_exams", "student_list_academic_classes", "teacher_portal_dashboard"]) assert.doesNotMatch(name, pattern);
  assert.match(api, /body: JSON\.stringify\(params \|\| \{\}\),\s+\}, rpcName\);/, "the function name reaches the error mapping");
});

test("the page loads the live API before its controller and is in the sidebar", () => {
  const html = read("teacher access/student access/appeals.html");
  const api = html.indexOf("services/portal-academic-api.js"), page = html.indexOf("js/appeals-center.js");
  assert.ok(api > 0 && page > api);
  assert.match(read("js/config.js"), /appeals: "appeals\.html"/);
  assert.match(read("js/components/app-shell.js"), /key: "appeals",\s+label: "Help & Appeals"/);
  assert.doesNotMatch(read("js/appeals-center.js"), /localStorage|service_role/);
});
