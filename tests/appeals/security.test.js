"use strict";
// Appeal Center, Phase 5: rules that must hold across all four appeal migrations.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const DIR = path.resolve(__dirname, "..", "..", "supabase", "migrations");
const FILES = ["20261231000000_appeal_center.sql", "20270101000000_appeal_center_teacher.sql", "20270102000000_appeal_center_admin.sql", "20270103000000_appeal_center_monitoring.sql"];
const sql = FILES.map((f) => fs.readFileSync(path.join(DIR, f), "utf8").replace(/\r\n/g, "\n")).join("\n");
// The last definition of a function is the one that counts.
const functions = new Map([...sql.matchAll(/create or replace function public\.(\w+)\([\s\S]*?\$\$;/g)].map((m) => [m[1], m[0]]));
const granted = [...new Set([...sql.matchAll(/grant execute on function public\.(\w+)/g)].map((m) => m[1]))];

test("every function a browser can call first checks who is calling", () => {
  const check = { student: "academic__student_id", teacher: "academic__teacher_id", admin: "admin__me" };
  for (const name of granted) {
    const role = /^(student|teacher|admin)_/.exec(name);
    if (!role) { assert.match(name, /^appeal__(object_readable|folder_uploadable|object_registered)$/); continue; }
    assert.ok(functions.get(name), name);
    assert.ok(functions.get(name).includes(`public.${check[role[1]]}()`), name);
  }
});

test("every table is closed to the browser", () => {
  for (const [, t] of sql.matchAll(/create table if not exists public\.(\w+)/g)) {
    assert.match(sql, new RegExp(`alter table public\\.${t} enable row level security|'${t}'`), t + " RLS");
    assert.match(sql, new RegExp(`revoke all on (table )?[^;]*\\b${t}\\b|'${t}'`), t + " revoked");
  }
});

test("every change locks the appeal before it reads the state", () => {
  for (const name of ["student_respond_appeal_invitation", "student_reply_appeal", "student_request_appeal_reopen", "student_register_appeal_file",
    "teacher_portal_student_appeal_action", "teacher_portal_reply_my_appeal", "teacher_portal_reopen_my_appeal", "teacher_portal_appeal_file",
    "admin_respond_appeal", "admin_investigate_appeal", "admin_assign_appeal", "admin_attach_appeal_file"]) {
    assert.match(functions.get(name), /from public\.appeals a\s[\s\S]{0,200}?for update/, name);
  }
});

test("a message or appeal that is sent twice is stored once", () => {
  for (const name of ["student_submit_appeal", "student_reply_appeal", "teacher_portal_student_appeal_action", "teacher_portal_send_my_appeal", "teacher_portal_reply_my_appeal"]) {
    assert.match(functions.get(name), /idempotency_get[\s\S]*idempotency_save/, name);
  }
  for (const name of ["admin_respond_appeal", "admin_save_appeal_incident", "admin_reply_appeal_incident"]) assert.match(functions.get(name), /appeal__admin_once\([\s\S]*appeal__admin_once_save/, name);
});

test("files that are never attached are limited", () => {
  assert.match(functions.get("appeal__folder_uploadable"), /not exists \(select 1 from public\.appeal_attachments f where f\.object_path = o\.name\)\) < 20/);
});

test("the related-appeal check cannot hold up a busy hour", () => {
  const alert = functions.get("appeal__alert_related");
  assert.match(alert, /limit 300\) q\) = 300/);
  assert.match(alert, /interval '10 seconds'/);
  assert.match(alert, /order by q\.key loop/, "one order, so two checks cannot block each other");
});
