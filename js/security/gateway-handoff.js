/* ==========================================================================
   Unified gateway hand-off — pre-fills a portal's sign-in field with the
   identifier typed on the gateway (index.html), so it isn't typed twice.

   • Convenience only: it never signs anyone in and never chooses a role.
     The portal's own sign-in still authenticates against its server.
   • Holds no secret (an ID or Gmail the user just typed), in sessionStorage
     (this tab only), for at most TTL_MS.
   • One-shot and portal-bound: take(portal) always deletes the hint and
     returns it only if it was written for that same portal.
   No dependencies; safe to load on any page.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var KEY = "icct-exam.gateway-hint";
  var TTL_MS = 2 * 60 * 1000;
  var PORTALS = ["student", "teacher", "admin"];
  var MAX_LENGTH = 120;

  function give(portal, identifier) {
    if (PORTALS.indexOf(portal) === -1) return false;
    var value = String(identifier || "").trim();
    if (!value || value.length > MAX_LENGTH) return false;
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ portal: portal, identifier: value, at: Date.now() }));
      return true;
    } catch (e) {
      return false;   // storage blocked: the user simply types it again
    }
  }

  /* Returns the identifier for `portal`, or "" — and always clears the hint. */
  function take(portal) {
    var raw = null, hint = null;
    try {
      raw = sessionStorage.getItem(KEY);
      sessionStorage.removeItem(KEY);   // before parsing: a corrupt hint is cleared too
    } catch (e) {
      return "";
    }
    try { hint = JSON.parse(raw || "null"); } catch (e) { return ""; }
    if (!hint || hint.portal !== portal || typeof hint.identifier !== "string") return "";
    var age = Date.now() - Number(hint.at);
    if (!(age >= 0 && age <= TTL_MS)) return "";
    return hint.identifier.length <= MAX_LENGTH ? hint.identifier : "";
  }

  ExamApp.gatewayHandoff = Object.freeze({ give: give, take: take });
})((window.ExamApp = window.ExamApp || {}));
