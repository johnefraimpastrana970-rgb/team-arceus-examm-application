"use strict";
// Rate limiting (database API guard, sign-in) and the browser bot guard.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

function guard(clock) {
  const store = {};
  const window = { ExamApp: {} };
  const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  const Date = { now: () => clock.t };
  const document = { createElement: () => ({ attrs: {}, children: [], setAttribute(k, v) { this.attrs[k] = v; }, appendChild(c) { this.children.push(c); } }) };
  vm.runInNewContext(read("js/security/bot-guard.js"), { window, document, localStorage, Date, WeakMap, Math, JSON, Number, String, Array });
  return window.ExamApp.botGuard;
}
function fakeForm() {
  const kids = [];
  const attrs = {};
  return {
    kids,
    appendChild(n) { kids.push(n); },
    querySelector(sel) {
      if (sel === "[data-bot-trap]") return kids.find((k) => k.attrs && "data-bot-trap" in k.attrs) || null;
      if (sel === "[data-bot-trap-input]") { const w = kids[0]; return w ? w.children[0].children[0] : null; }
      return null;
    },
    setAttribute(k, v) { attrs[k] = v; }, getAttribute(k) { return attrs[k]; },
  };
}

test("bot guard: trap field, minimum time, growing lockout", () => {
  const clock = { t: 1_000_000 };
  const BG = guard(clock);
  const form = fakeForm();
  BG.protect(form);
  BG.protect(form);
  assert.equal(form.kids.length, 1, "one trap per form");
  assert.equal(BG.check(form, "s").code, "TOO_FAST");
  clock.t += BG.MIN_MS + 10;
  assert.equal(BG.check(form, "s"), null, "a person passes");
  form.kids[0].children[0].children[0].value = "http://spam";
  assert.equal(BG.check(form, "s").code, "BOT_SUSPECTED");
  form.kids[0].children[0].children[0].value = "";
  for (let i = 0; i < 4; i++) BG.failed("s");
  assert.equal(BG.check(form, "s"), null, "4 failures are fine");
  BG.failed("s");
  const locked = BG.check(form, "s");
  assert.equal(locked.code, "RATE_LIMITED");
  assert.match(locked.message, /30 seconds/);
  clock.t += 31_000;
  assert.equal(BG.check(form, "s"), null, "lock ends");
  BG.failed("s");
  assert.match(BG.check(form, "s").message, /60 seconds|1 minutes/, "the wait doubles");
  assert.equal(BG.check(form, "other"), null, "scopes are separate");
  BG.passed("s");
  assert.equal(BG.check(form, "s"), null, "success clears it");
});

test("sign-in pages load the guard before their page script and use it", () => {
  for (const [page, script] of [["Central management/main.html", "js/pages/sign-in.js"], ["teacher access/main.html", "js/pages/sign-in.js"],
    ["teacher access/student access/main.html", "js/login.js"]]) {
    const html = read(page);
    const g = html.indexOf("security/bot-guard.js"), s = html.indexOf(script + '"');
    assert.ok(g > 0 && s > g, page);
  }
  for (const f of ["js/login.js", "teacher access/js/pages/sign-in.js", "Central management/js/pages/sign-in.js"]) {
    const js = read(f);
    assert.match(js, /botGuard\.protect\(|BG\.protect\(/, f + " protects its form");
    assert.match(js, /BG\.check\(|botGuard\.check\(/, f + " checks before sending");
    assert.match(js, /BG\.failed\(/, f + " counts failures");
  }
  assert.match(read("teacher access/student access/css/base.css"), /\.bot-trap \{[^}]*left: -10000px/);
});

test("database guard: installed as the API pre-request, safe by design", () => {
  const sql = read("supabase/migrations/20261229000000_rate_limits.sql");
  assert.match(sql, /alter role authenticator set pgrst\.db_pre_request = ''app_private\.api_request_guard''/);
  assert.match(sql, /pg_notify\('pgrst', 'reload config'\)/);
  assert.match(sql, /current_setting\('transaction_read_only', true\) = 'on' then return/, "reads never counted");
  assert.match(sql, /v_role = 'service_role' then return/, "the server itself is never limited");
  assert.match(sql, /exception when others then\s+return;/, "its own errors never break the API");
  assert.match(sql, /raise sqlstate 'PT429'/);
  assert.match(sql, /'\[RATE_LIMITED\] Too many requests/);
  assert.match(sql, /revoke all on table app_private\.api_rate_buckets from public, anon, authenticated/);
  assert.match(sql, /grant execute on function public\.allow_identifier_auth_ip\(text\) to service_role/);
  const fn = read("supabase/functions/identifier-auth/index.ts");
  assert.match(fn, /allow_identifier_auth_ip/);
  assert.match(fn, /body\?\.website/);
});
