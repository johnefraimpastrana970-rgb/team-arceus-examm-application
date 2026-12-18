"use strict";
// Appeal Center, Phase 4: related appeals, incidents and reports.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const sql = read("supabase/migrations/20270103000000_appeal_center_monitoring.sql");
const functions = [...sql.matchAll(/create or replace function public\.(\w+)\([\s\S]*?\$\$;/g)].map((m) => ({ name: m[1], body: m[0] }));
const body = (name) => functions.find((f) => f.name === name).body;
const granted = [...sql.matchAll(/grant execute on function public\.(\w+)/g)].map((m) => m[1]);
const live = read("Central management/js/admin-live.js");
const page = read("Central management/js/pages/appeals-monitor.js");

test("every function is closed first; only Super Admin functions are opened", () => {
  for (const f of functions) {
    assert.ok(sql.includes(`revoke all on function public.${f.name}(`), f.name + " revoked");
    assert.match(f.body, /set search_path = ''/, f.name);
    if (/^admin_/.test(f.name)) assert.match(f.body, /:= public\.admin__me\(\);/, f.name);
  }
  for (const n of granted) {
    assert.match(n, /^admin_/, n);
    assert.doesNotMatch(n, /^admin_.*admin|import/, n);
  }
  assert.doesNotMatch(sql, /grant execute[^;]*\banon\b/);
  assert.doesNotMatch(sql, /grant (select|insert|update|delete|all)/i);
  for (const [, t] of sql.matchAll(/create table if not exists public\.(\w+)/g)) assert.match(sql, new RegExp(`alter table public\\.${t} enable row level security`), t);
});

test("grouping never edits, merges or closes an appeal, or an academic record", () => {
  assert.doesNotMatch(sql, /(update|delete from|insert into)\s+public\.(appeals|appeal_messages|appeal_participants|appeal_status_history)\b/i);
  assert.doesNotMatch(sql, /(update|delete from|insert into|alter table|drop table)\s+(if exists\s+)?public\.(academic_|student_masterlist|teacher_masterlist)/i);
  assert.match(body("admin_reply_appeal_incident"), /public\.admin_respond_appeal\(/, "answers follow the rules of each appeal");
});

test("a Super Admin explains the relation before an incident exists", () => {
  const save = body("admin_save_appeal_incident");
  assert.match(save, /length\(v_why\) < 20/);
  assert.match(save, /at least two appeals/);
  for (const t of ["appeal_incident_events", "appeal_incidents", "appeal_incident_links"]) assert.match(sql, new RegExp(`before (update or )?delete on public\\.${t}`), t);
  assert.doesNotMatch(body("appeal__suggest"), /insert|update/i, "a suggestion only reads");
});

test("a failed check can never stop an appeal", () => {
  const alert = body("appeal__alert_related");
  assert.match(alert, /exception when others then/);
  // An expression in the declare part would run outside the protected block.
  assert.doesNotMatch(/declare([\s\S]*?)\nbegin/.exec(alert)[1], /select/);
  assert.match(sql, /constraint trigger appeals_related [\s\S]*?initially deferred/, "runs after the subject is filled in");
});

test("the report has figures only", () => {
  assert.doesNotMatch(body("admin_appeal_report"), /last_name|first_name|student_id|teacher_name|'reference'|description/);
});

test("the browser calls exactly the new functions, in every adapter", () => {
  const api = read("Central management/js/admin-api.js"), mock = read("Central management/js/admin-mock.js");
  for (const n of granted) assert.ok(live.includes(`"${n}"`), n);
  for (const [, m] of page.matchAll(/ctx\.call\((?:to \? )?"(\w+)"/g)) {
    assert.ok(api.includes(`"${m}",`), m + " in admin-api.js");
    assert.match(live, new RegExp(`\\b${m}: function`), m);
    assert.ok(mock.includes(`"${m}"`), m + " in admin-mock.js");
  }
});

test("every audited action has a readable name", () => {
  for (const [, a] of sql.matchAll(/'(appeal\.[a-z]+-[a-z]+)'/g)) assert.ok(live.includes(`"${a}": "`), a);
});

test("the page loads the new part before the page that uses it", () => {
  const html = read("Central management/appeals.html");
  const a = html.indexOf('src="js/pages/appeals-monitor.js"'), b = html.indexOf('src="js/pages/appeals.js"');
  assert.ok(a > 0 && a < b);
});

test("nothing is ticked in advance, and text is never inserted as HTML", () => {
  assert.doesNotMatch(page, /innerHTML = [^"]/);
  assert.doesNotMatch(page, /checked: true/);
  assert.doesNotThrow(() => new vm.Script(page));
});
