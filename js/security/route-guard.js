/* ==========================================================================
   Route guard — one implementation of docs/security/access-control.md §7,
   used by all three environments through their existing auth modules and
   shells (js/auth.js, teacher access/js/teacher-auth.js,
   Central management/js/admin-auth.js and the three shells).

   It decides where the user goes when a protected page cannot be shown:

     no session here, none anywhere      → index.html?reason=unauthenticated
                                           (+ remembers this page to return to)
     no session here, another env's one  → access-denied.html?reason=role
     server: session ended / expired     → access-denied.html?reason=expired
                                           (+ remembers this page)
     server: account restricted          → access-denied.html?reason=restricted
     server profile of the wrong role    → access-denied.html?reason=role

   This is the USER-FACING half. It cannot stop a determined user: the
   server/adapter refuses every request it is not entitled to.

   Return-to: stored in sessionStorage (this tab), bound to one environment,
   15-minute lifetime, read once. Never taken from the URL, so there is no
   open-redirect parameter. Only "<page>.html" names on that environment's
   route list, with a plain query string and a short #fragment, are accepted.

   Loaded on every page of every environment, after the environment config
   and before its auth module. Requires js/security/security-log.js and
   js/security/access-policy.js.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  /* Environments as seen from their own pages. `root` is the site root
     relative to a page of that environment. Session keys must equal the
     ones in each environment's config (checked by the test harness). */
  var ENVS = Object.freeze({
    student: Object.freeze({ root: "../../", sessionKey: "icct-exam.session", signIn: "main.html", dashboard: "dashboard.html" }),
    teacher: Object.freeze({ root: "../",    sessionKey: "icct-exam.teacher-session", signIn: "main.html", dashboard: "dashboard.html" }),
    admin:   Object.freeze({ root: "../",    sessionKey: "icct-exam.admin-session", signIn: "main.html", dashboard: "dashboard.html" }),
  });

  var RETURN_KEY = "icct-exam.return-to";
  var RETURN_TTL_MS = 15 * 60 * 1000;

  /* Server error code → access-denied reason. Anything else is NOT an
     authorization outcome (network, validation…) and is left to the page. */
  var REASON_BY_CODE = Object.freeze({
    SESSION_INVALID: "expired",
    ADMIN_SESSION_INVALID: "expired",
    STUDENT_SESSION_INVALID: "restricted",
    TEACHER_SESSION_INVALID: "restricted",
    ACCOUNT_INACTIVE: "restricted",
    ACCOUNT_RESTRICTED: "restricted",
  });

  /* Own keys only: "__proto__", "constructor", "toString"… are not codes. */
  function reasonFor(err) {
    var code = err && err.code;
    return typeof code === "string" && Object.prototype.hasOwnProperty.call(REASON_BY_CODE, code) ? REASON_BY_CODE[code] : "";
  }

  function log(event, data) { if (ExamApp.securityLog) ExamApp.securityLog.record(event, data); }

  /* First outcome wins: once this page is leaving, later errors from
     requests that were already in flight don't redirect again. */
  var leaving = false;
  function leave(url) {
    if (leaving) return;
    leaving = true;
    window.location.replace(url);
  }

  function storedSession(key) {
    try { var s = JSON.parse(sessionStorage.getItem(key) || "null"); return s && s.token ? s : null; } catch (e) { return null; }
  }

  function otherSessions(env) {
    return Object.keys(ENVS).filter(function (k) { return k !== env && !!storedSession(ENVS[k].sessionKey); });
  }

  function clearSession(env) {
    try { sessionStorage.removeItem(ENVS[env].sessionKey); } catch (e) { /* nothing to clear */ }
  }

  /* ---- return-to ---------------------------------------------------------- */

  function routesFor(env) {
    var c = env === "student" ? ExamApp.config : env === "teacher" ? ExamApp.teacherConfig : ExamApp.adminConfig;
    if (!c || !c.routes) return [];
    return Object.keys(c.routes).map(function (k) { return String(c.routes[k]).toLowerCase(); });
  }

  /* "<page>.html[?query][#fragment]" on env's route list, or "". */
  function safePage(env, raw) {
    if (!ENVS[env] || typeof raw !== "string" || raw.length > 300) return "";
    var m = /^([a-z0-9-]{1,40}\.html)(\?[A-Za-z0-9_.~=&%-]{0,200})?(#[A-Za-z0-9_-]{0,40})?$/i.exec(raw);
    if (!m) return "";
    var page = m[1].toLowerCase();
    if (page === ENVS[env].signIn || routesFor(env).indexOf(page) === -1) return "";
    return page + (m[2] || "") + (m[3] || "");
  }

  function currentPage() {
    var loc = window.location;
    var page = (loc.pathname.split("/").pop() || "");
    return page + (loc.search || "") + (/^#[A-Za-z0-9_-]{0,40}$/.test(loc.hash) ? loc.hash : "");
  }

  function rememberReturn(env) {
    var page = safePage(env, currentPage());
    try {
      if (page) sessionStorage.setItem(RETURN_KEY, JSON.stringify({ env: env, page: page, at: Date.now() }));
      else sessionStorage.removeItem(RETURN_KEY);
    } catch (e) { /* storage blocked: user lands on the dashboard */ }
  }

  /* For sign-in pages: the page to open after a successful sign-in to env
     (falls back to the dashboard). Always clears the stored value. */
  function takeReturn(env) {
    var raw = null, v = null;
    try { raw = sessionStorage.getItem(RETURN_KEY); sessionStorage.removeItem(RETURN_KEY); } catch (e) { return ENVS[env].dashboard; }
    try { v = JSON.parse(raw || "null"); } catch (e) { v = null; }
    if (!v || v.env !== env) return ENVS[env].dashboard;
    var age = Date.now() - Number(v.at);
    var page = age >= 0 && age <= RETURN_TTL_MS ? safePage(env, v.page) : "";
    if (!page && v.page) log("redirect.rejected", { env: env });
    return page || ENVS[env].dashboard;
  }

  /* ---- outcomes ------------------------------------------------------------ */

  function deny(env, reason, code) {
    if (leaving) return;
    log(reason === "role" ? "route.denied" : reason === "restricted" ? "account.restricted" :
        reason === "expired" ? "session.invalid" : "permission.denied", { env: env, reason: reason, code: code });
    leave(ENVS[env].root + "access-denied.html?reason=" + encodeURIComponent(reason));
  }

  /* Protected page opened without a session for env. */
  function missingSession(env) {
    if (leaving) return;
    if (otherSessions(env).length) { deny(env, "role"); return; }
    rememberReturn(env);
    log("route.unauthenticated", { env: env, reason: "unauthenticated" });
    leave(ENVS[env].root + "index.html?reason=unauthenticated");
  }

  /* An API error ended the session: true if handled (redirecting). */
  function endSession(env, err) {
    var reason = reasonFor(err);
    if (!reason) return false;
    clearSession(env);
    if (leaving) return true;
    if (reason === "expired") rememberReturn(env);
    deny(env, reason, err.code);
    return true;
  }

  function isAuthError(err) { return !!reasonFor(err); }

  /* After the server returned the profile: is it the right role, active?
     Deny-by-default: without the policy module nothing is admitted. */
  function admit(env, profile) {
    var policy = ExamApp.accessPolicy;
    if (policy && policy.canEnter(env, profile)) return true;
    var p = policy && policy.principalFrom(env, profile);
    var reason = p && p.role === policy.ENVIRONMENT_ROLE[env] && p.status !== "active" ? "restricted" : "role";
    clearSession(env);
    deny(env, reason);
    return false;
  }

  ExamApp.guard = Object.freeze({
    ENVS: ENVS,
    REASON_BY_CODE: REASON_BY_CODE,
    missingSession: missingSession,
    endSession: endSession,
    isAuthError: isAuthError,
    reasonFor: reasonFor,
    admit: admit,
    deny: deny,
    safePage: safePage,
    rememberReturn: rememberReturn,
    takeReturn: takeReturn,
  });
})((window.ExamApp = window.ExamApp || {}));
