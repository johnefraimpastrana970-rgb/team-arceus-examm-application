/* ==========================================================================
   Test harness for the browser security modules (js/security/*.js).

   Loads the REAL browser files into an isolated Node `vm` context that
   pretends to be one page: a window, sessionStorage, location (with
   replace() recorded instead of navigating) and a controllable clock.
   No packages: Node 18+ built-ins only.

     const page = loadPage({ path: "/teacher%20access/student%20access/exams.html",
                             files: ["js/config.js", "js/security/route-guard.js"] });
     page.ExamApp.guard.missingSession("student");
     page.redirects   // ["../../index.html?reason=unauthenticated"]

   Run all security tests:   node --test tests/security/
   ========================================================================== */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");

const ROOT = path.resolve(__dirname, "..", "..");

class MemoryStorage {
  constructor() { this.map = new Map(); this.blocked = false; }
  check() { if (this.blocked) throw new Error("SecurityError: storage blocked"); }
  getItem(k) { this.check(); return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.check(); this.map.set(k, String(v)); }
  removeItem(k) { this.check(); this.map.delete(k); }
  clear() { this.check(); this.map.clear(); }
  get length() { return this.map.size; }
  key(i) { return [...this.map.keys()][i] ?? null; }
}

/* opts.path   page pathname, e.g. "/teacher%20access/exams.html"
   opts.search "?id=1", opts.hash "#x"
   opts.files  repo-relative scripts to load, in page order
   opts.now    starting clock (ms)                                            */
function loadPage(opts = {}) {
  const storage = opts.storage || new MemoryStorage();
  const redirects = [];
  const clock = { t: opts.now ?? Date.parse("2026-12-11T08:00:00Z") };
  const location = {
    pathname: opts.path || "/index.html",
    search: opts.search || "",
    hash: opts.hash || "",
    replace(url) { redirects.push(String(url)); },
    assign(url) { redirects.push(String(url)); },
  };
  const ctx = { console, location, sessionStorage: storage, crypto: webcrypto, ExamApp: {} };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext("Date.now = function () { return __clock.t; };", Object.assign(ctx, { __clock: clock }));
  for (const f of opts.files || []) {
    const file = path.join(ROOT, f);
    vm.runInContext(fs.readFileSync(file, "utf8"), ctx, { filename: file });
  }
  return {
    ExamApp: ctx.ExamApp,
    storage,
    redirects,
    location,
    advance(ms) { clock.t += ms; },
    get now() { return clock.t; },
    /* run code inside the page (e.g. to build objects with the page's own prototypes) */
    run(code) { return vm.runInContext(code, ctx); },
  };
}

/* Common script sets, in the order the pages load them. */
const FILES = {
  log: ["js/security/security-log.js"],
  policy: ["js/security/access-policy.js"],
  teacherPolicy: ["teacher access/js/permissions/policy.js"],
  guardAll: [
    "js/config.js",
    "teacher access/js/teacher-config.js",
    "Central management/js/admin-config.js",
    "js/security/security-log.js",
    "js/security/access-policy.js",
    "js/security/route-guard.js",
  ],
  handoff: ["js/security/gateway-handoff.js"],
};

/* Page paths per environment (as served). */
const PATHS = {
  student: "/teacher%20access/student%20access/",
  teacher: "/teacher%20access/",
  admin: "/Central%20management/",
};

module.exports = { loadPage, MemoryStorage, FILES, PATHS, ROOT };
