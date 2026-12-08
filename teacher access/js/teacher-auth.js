/* ==========================================================================
   TEACHER ACCESS — session service.

   Separate from the student session (js/auth.js is not changed or reused
   for storage): a different sessionStorage key, so signing in as a teacher
   never signs anyone in to the Student Portal and vice versa.

   The stored object never holds secrets, codes or permissions. Permissions
   come from the server on every page load (teacherApi.getProfile). In live
   mode the token should be an HttpOnly cookie; this would then only cache
   the public part.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var tcfg = ExamApp.teacherConfig;

  function read() {
    try { var raw = sessionStorage.getItem(tcfg.sessionKey); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  }

  function startSession(session) {
    var safe = { token: session.token, employeeId: session.employeeId, maskedEmail: session.maskedEmail,
      issuedAt: session.issuedAt, expiresAt: session.expiresAt };
    try { sessionStorage.setItem(tcfg.sessionKey, JSON.stringify(safe)); } catch (e) {
      throw new ExamApp.ApiError("STORAGE_BLOCKED", "Your browser blocked session storage. Allow site data and try again.");
    }
    return safe;
  }

  function getSession() {
    var s = read();
    return s && s.token && s.employeeId ? s : null;
  }

  function clear() { try { sessionStorage.removeItem(tcfg.sessionKey); } catch (e) { /* nothing to clear */ } }

  function signOut() {
    clear();
    window.location.replace(tcfg.routes.signIn);
  }

  /* Top of every protected teacher page: returns the session or redirects. */
  function requireSession() {
    var s = getSession();
    if (!s) { window.location.replace(tcfg.routes.signIn); return null; }
    return s;
  }

  ExamApp.teacherAuth = Object.freeze({
    startSession: startSession,
    getSession: getSession,
    signOut: signOut,
    clear: clear,
    requireSession: requireSession,
  });
})(window.ExamApp);
