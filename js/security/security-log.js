/* ==========================================================================
   Security event log — CLIENT BUFFER (docs/security/access-control.md §10).

   Records access-control events the browser sees (route denied, session
   ended by the server, account restricted…) so they can be reviewed in
   development and, later, forwarded to an approved endpoint.

   • Never records passwords, codes, tokens, e-mail addresses, names,
     answers, IDs typed by the user or query strings: record() keeps only
     whitelisted fields, and `path` is reduced to the page file name.
   • Kept in sessionStorage (this tab), ring buffer of MAX entries, so an
     event survives the redirect that usually follows it.
   • Not a source of truth: the authoritative log is server-side (the live
     admin_activity table for Central Management; the security_events table
     is drafted in supabase/drafts/security_events.sql, ON HOLD until the
     database change is approved). A browser log can be edited by the user,
     so it is never used for decisions. In mock mode the dev panel lists it.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var KEY = "icct-exam.security-events";
  var MAX = 50;
  var EVENTS = ["route.denied", "route.unauthenticated", "session.invalid", "account.restricted",
                "permission.denied", "redirect.rejected", "network.unverified"];
  var ENVS = ["student", "teacher", "admin", "gateway"];
  var REASON = /^[a-z][a-z-]{0,30}$/;
  var CODE = /^[A-Z][A-Z_]{0,40}$/;

  function read() {
    try { var v = JSON.parse(sessionStorage.getItem(KEY) || "[]"); return Array.isArray(v) ? v : []; } catch (e) { return []; }
  }

  function randomId() {
    var a = new Uint8Array(8);
    (window.crypto || window.msCrypto).getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
  }

  function pageName() {
    var last = (window.location.pathname.split("/").pop() || "").toLowerCase();
    return /^[a-z0-9-]{1,40}\.html$/.test(last) ? last : "";
  }

  /* record("route.denied", { env: "teacher", reason: "role", code: "SESSION_INVALID" }) */
  function record(event, data) {
    if (EVENTS.indexOf(event) === -1) return null;
    data = data || {};
    var entry = {
      id: randomId(),
      at: new Date().toISOString(),
      event: event,
      env: ENVS.indexOf(data.env) !== -1 ? data.env : "",
      reason: typeof data.reason === "string" && REASON.test(data.reason) ? data.reason : "",
      code: typeof data.code === "string" && CODE.test(data.code) ? data.code : "",
      path: pageName(),
    };
    var list = read();
    list.push(entry);
    if (list.length > MAX) list = list.slice(list.length - MAX);
    try { sessionStorage.setItem(KEY, JSON.stringify(list)); } catch (e) { /* storage blocked: drop */ }
    return entry;
  }

  ExamApp.securityLog = Object.freeze({
    EVENTS: EVENTS.slice(),
    record: record,
    list: function () { return read(); },
    clear: function () { try { sessionStorage.removeItem(KEY); } catch (e) { /* nothing */ } },
  });
})((window.ExamApp = window.ExamApp || {}));
