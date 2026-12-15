/* ==========================================================================
   CENTRAL MANAGEMENT — Super Admin session service.
   Own sessionStorage key, separate from the student and teacher sessions.
   Stores only the token and public identity — never codes or permissions
   (the server re-checks the Super Admin role on every call).
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var acfg = ExamApp.adminConfig;

  function read() {
    try { var raw = sessionStorage.getItem(acfg.sessionKey); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  }

  function startSession(session) {
    var safe = { token: session.token, adminId: session.adminId, maskedEmail: session.maskedEmail,
      refreshToken: session.refreshToken, issuedAt: session.issuedAt, expiresAt: session.expiresAt };
    try { sessionStorage.setItem(acfg.sessionKey, JSON.stringify(safe)); } catch (e) {
      throw new ExamApp.ApiError("STORAGE_BLOCKED", "Your browser blocked session storage. Allow site data and try again.");
    }
    return safe;
  }

  function getSession() {
    var s = read();
    if (!s || !s.token || !s.adminId) return null;
    if (s.expiresAt && Date.parse(s.expiresAt) < Date.now() && !s.refreshToken) { clear(); return null; }
    return s;
  }

  function updateTokens(session) {
    var current = read();
    if (!current || !current.token) throw new ExamApp.ApiError("ADMIN_SESSION_INVALID", "Your session has ended. Please sign in again.");
    current.token = session.token;
    if (session.refreshToken) current.refreshToken = session.refreshToken;
    current.expiresAt = session.expiresAt;
    try { sessionStorage.setItem(acfg.sessionKey, JSON.stringify(current)); } catch (e) {
      throw new ExamApp.ApiError("STORAGE_BLOCKED", "Your browser blocked session storage. Allow site data and try again.");
    }
    return current;
  }

  function clear() { try { sessionStorage.removeItem(acfg.sessionKey); } catch (e) { /* nothing to clear */ } }

  /* signOut() = chosen logout; signOut(err) = the server ended the session
     → access-denied message via the route guard (js/security/route-guard.js). */
  function signOut(err) {
    clear();
    if (err && ExamApp.guard && ExamApp.guard.endSession("admin", err)) return;
    window.location.replace(acfg.routes.signIn);
  }

  function requireSession() {
    var s = getSession();
    if (!s) {
      if (ExamApp.guard) ExamApp.guard.missingSession("admin");
      else window.location.replace(acfg.routes.signIn);
      return null;
    }
    return s;
  }

  ExamApp.adminAuth = Object.freeze({
    startSession: startSession,
    updateTokens: updateTokens,
    getSession: getSession,
    signOut: signOut,
    clear: clear,
    requireSession: requireSession,
  });
})(window.ExamApp);
