"use strict";
// Appeal Center, Phase 3 (Central Management): database safety rules and page wiring.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const sql = read("supabase/migrations/20270102000000_appeal_center_admin.sql");
const functions = [...sql.matchAll(/create or replace function public\.(\w+)\([\s\S]*?\$\$;/g)].map((m) => ({ name: m[1], body: m[0] }));
const body = (name) => functions.find((f) => f.name === name).body;
const granted = [...sql.matchAll(/grant execute on function public\.(admin_\w+)/g)].map((m) => m[1]).filter((n) => n !== "admin_review_teacher_appeal");

test("every function is closed first; every admin function checks the Super Admin", () => {
  for (const f of functions) {
    assert.ok(sql.includes(`revoke all on function public.${f.name}(`), f.name + " revoked");
    assert.match(f.body, /set search_path = ''/, f.name);
    if (/^admin_/.test(f.name)) assert.match(f.body, /(:= |perform )public\.admin__me\(\);/, f.name);
  }
  assert.doesNotMatch(sql, /grant execute[^;]*\banon\b/);
  for (const t of ["appeal_investigations", "admin_notifications", "admin_notification_reads"]) {
    assert.match(sql, new RegExp(`alter table public\\.${t} enable row level security`));
  }
  assert.doesNotMatch(sql, /grant (select|insert|update|delete|all)/i);
});

test("names stay outside the strict /rpc/admin_%admin% and import limits", () => {
  for (const n of granted) assert.doesNotMatch(n, /^admin_.*admin|import/, n);
});

test("decisions are recorded, explained and never based on an unverified problem", () => {
  const respond = body("admin_respond_appeal");
  assert.ok(respond.indexOf("insert into public.appeal_messages") > 0, "every response is a message");
  assert.match(respond, /v_found in \('unverified', 'further-investigation'\)/);
  assert.match(respond, /length\(v_body\) < 20/);
  assert.match(respond, /when v_type = 'note' then 'admin_note'/);
  assert.match(sql, /before update or delete on public\.appeal_investigations/);
  assert.doesNotMatch(sql, /needs_admin = false/);
});

test("a complaint about a teacher is never given to a teacher", () => {
  assert.match(body("appeal__helper_teachers"), /a\.category <> 'teacher-related'/);
  assert.match(body("admin_assign_appeal"), /v_a\.category = 'teacher-related' then raise exception '\[NOT_ALLOWED\]/);
  assert.match(body("admin_save_appeal_category"), /v_key = 'teacher-related' then v_route := 'admin'/);
});

test("appeals never change grades, enrollments or the old appeal table", () => {
  assert.doesNotMatch(sql, /(update|delete from|insert into|alter table|drop table)\s+(if exists\s+)?public\.(academic_|student_masterlist|teacher_masterlist)/i);
});

test("the browser calls exactly the new functions", () => {
  const live = read("Central management/js/admin-live.js");
  assert.equal(granted.length, 12);
  for (const n of granted) assert.ok(live.includes(`"${n}"`), n);
  assert.doesNotMatch(live, /admin_review_teacher_appeal/);
});

test("every audited appeal action has a readable name", () => {
  const live = read("Central management/js/admin-live.js");
  const types = /if v_type not in \(([^)]+)\)/.exec(body("admin_respond_appeal"))[1].match(/[a-z-]+/g);
  const actions = types.concat([...sql.matchAll(/'appeal\.([a-z.-]+[a-z])'/g)].map((m) => m[1]));
  for (const a of actions) assert.ok(live.includes(`"appeal.${a}": "`), a);
});

test("the page loads its parts in order, under the new name", () => {
  const html = read("Central management/appeals.html");
  const at = (s) => html.indexOf(`src="${s}"`);
  const order = [at("js/admin-live.js"), at("js/ops/admin-ops-api.js"), at("js/admin-shell.js"), at("../teacher%20access/js/components/teacher-appeal-ui.js"), at("js/pages/appeals.js")];
  assert.ok(order[0] > 0);
  order.reduce((a, b) => { assert.ok(b > a); return b; });
  assert.match(html, /<title>Appeal Management/);
  assert.match(html, /css\/appeals\.css/);
});

test("the bell uses the live adapter when it is loaded", () => {
  const ExamApp = { ApiError: Error, adminLiveOps: { mode: "live", listNotifications() {}, markNotificationRead() {}, markAllNotificationsRead() {} } };
  vm.runInNewContext(read("Central management/js/ops/admin-ops-api.js"), { window: { ExamApp } });
  assert.equal(ExamApp.adminOpsApi.mode(), "live");
});

test("a page opened before the session was renewed keeps working", async () => {
  const calls = [];
  let session = { token: "old", refreshToken: "r", adminId: "a@gmail.com", expiresAt: new Date(Date.now() + 1000).toISOString() };
  let adapter = null;
  const ExamApp = {
    ApiError: class extends Error { constructor(code, m) { super(m); this.code = code; } },
    supabaseConfig: { url: "https://x.test", anonKey: "k" }, adminCsv: {}, adminConfig: { pageSize: 25, routes: {} },
    adminAuth: { getSession: () => session, updateTokens: (s) => { session = Object.assign({}, session, s); } },
    adminApi: { registerAdapter: (_, a) => { adapter = a; } },
  };
  const fetch = async (url, o) => {
    calls.push([url.replace("https://x.test", ""), o.headers.Authorization]);
    const out = url.includes("grant_type=refresh_token") ? { access_token: "new", refresh_token: "r2", expires_in: 3600 } : {};
    return { ok: true, status: 200, text: async () => JSON.stringify(out) };
  };
  vm.runInNewContext(read("Central management/js/admin-live.js"), { window: { ExamApp, location: { href: "https://x.test/" } }, fetch, URL, Promise, Date, console });
  await Promise.all([adapter.getProfile("old"), adapter.getAppeal("old", "X")]);
  await adapter.getProfile("old");
  assert.equal(calls.filter((c) => c[0].includes("refresh_token")).length, 1, "renewed once");
  assert.deepEqual(calls.filter((c) => c[0].includes("/rpc/")).map((c) => c[1]), ["Bearer new", "Bearer new", "Bearer new"]);
});
