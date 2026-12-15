"use strict";
// Central Management: the ten former "Soon" modules are open, on live data (20261227).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const KEYS = ["admins", "classes", "exams", "monitoring", "security", "incidents", "health", "backups", "settings", "reports"];

test("every module has a route, a page and no 'Soon' label", () => {
  const cfg = read("Central management/js/admin-config.js");
  const shell = read("Central management/js/admin-shell.js");
  assert.doesNotMatch(shell, /soon: "Phase/);
  for (const k of KEYS) {
    const m = cfg.match(new RegExp("\\b" + k + ': "([a-z-]+\\.html)"'));
    assert.ok(m, "route " + k);
    const html = read("Central management/" + m[1]);
    assert.match(html, new RegExp('<body data-module="' + k + '">'), k);
    const liveAt = html.indexOf('<script src="js/admin-live.js"'), pageAt = html.indexOf('<script src="js/pages/operations.js');
    assert.ok(liveAt > 0 && pageAt > liveAt, k + " loads the live adapter first");
    // Never the name of a Teacher or Student page (cross-portal return-to safety, tests/security Z7).
    assert.ok(!fs.existsSync(path.join(ROOT, "teacher access", m[1])) && !fs.existsSync(path.join(ROOT, "teacher access/student access", m[1])), k + " page name is unique");
    assert.match(read("Central management/js/pages/operations.js"), new RegExp("\\b" + k + ": " + k + "\\b"));
  }
});

test("API: every new method in the contract, the live adapter and the mock", () => {
  const api = read("Central management/js/admin-api.js"), live = read("Central management/js/admin-live.js"), mock = read("Central management/js/admin-mock.js");
  for (const m of ["addAdmin", "setAdminActive", "listAllClasses", "listAllExams", "getLiveMonitoring", "getSecurityOverview", "listIncidents", "getSystemHealth", "getReports"]) {
    assert.match(api, new RegExp('"' + m + '"'), "METHODS " + m);
    assert.match(live, new RegExp(m + ": function"), "live " + m);
    assert.match(mock, new RegExp('"' + m + '"'), "mock " + m);
  }
});

test("migration: Super Admin only, nothing for anon, old admin list fields kept", () => {
  const sql = read("supabase/migrations/20261227000000_admin_operations.sql");
  const fns = Array.from(sql.matchAll(/create or replace function public\.(admin_[a-z_]+)\(/g), (m) => m[1]);
  assert.equal(fns.length, 10);
  for (const f of fns) {
    assert.match(sql, new RegExp("grant execute on function public\\." + f + "\\([^)]*\\) to authenticated, service_role"), f);
    const body = sql.slice(sql.indexOf("function public." + f + "("));
    assert.match(body.slice(0, body.indexOf("$$;")), /public\.admin__me\(\)/, f + " checks the Super Admin");
  }
  assert.doesNotMatch(sql, /to anon/);
  for (const k of ["'adminId'", "'passwordSet'", "'passwordSetAt'", "'isMe'"]) assert.ok(sql.includes(k), "admin list keeps " + k);
  assert.match(sql, /You cannot turn off your own access/);
  assert.match(sql, /At least one Super Admin must stay active/);
  assert.doesNotMatch(sql.slice(sql.indexOf("admin_list_exams")), /'answer'/, "no answer keys in the exam list");
});
