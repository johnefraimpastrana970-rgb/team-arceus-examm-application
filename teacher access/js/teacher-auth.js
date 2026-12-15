/* ==========================================================================
   TEACHER ACCESS — session service.

   Separate from the student session (js/auth.js is not changed or reused
   for storage): a different sessionStorage key, so signing in as a teacher
   never signs anyone in to the Student Portal and vice versa.

   A verified Supabase identity session is kept only in sessionStorage for
   private profile-photo access.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var tcfg = ExamApp.teacherConfig;

  function read() {
    try { var raw = sessionStorage.getItem(tcfg.sessionKey); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  }

  function startSession(session) {
    if (!session || !session.identitySession || session.token !== session.identitySession.access_token) {
      throw new ExamApp.ApiError("SESSION_INVALID", "A verified Supabase session is required to sign in.");
    }
    var safe = { token: session.token, employeeId: session.employeeId, maskedEmail: session.maskedEmail,
      issuedAt: session.issuedAt, expiresAt: session.expiresAt };
    if (session.identitySession) {
      if (session.identityUserId) safe.identityUserId = session.identityUserId;
      safe.identitySession = session.identitySession;
      if (ExamApp.supabaseConfig) safe.identityConfig = ExamApp.supabaseConfig;
      if (session.identityProfile) {
        if (session.identityProfile.employeeId !== safe.employeeId) {
          throw new ExamApp.ApiError("BAD_RESPONSE", "The verified teacher profile does not match this session.");
        }
        safe.identityProfile = session.identityProfile;
      }
    }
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

  function updateIdentitySession(identitySession) {
    var session = read();
    if (!session || !session.identitySession || !identitySession || typeof identitySession.access_token !== "string") {
      throw new ExamApp.ApiError("SESSION_INVALID", "Your Supabase session is no longer available. Sign in again.");
    }
    session.identitySession = identitySession;
    try { sessionStorage.setItem(tcfg.sessionKey, JSON.stringify(session)); } catch (e) {
      throw new ExamApp.ApiError("STORAGE_BLOCKED", "Your browser blocked session storage. Allow site data and try again.");
    }
    return session;
  }

  /* signOut() = chosen logout; signOut(err) = the server ended the session
     → access-denied message via the route guard (js/security/route-guard.js). */
  function signOut(err) {
    var session = read();
    if (session && session.identitySession && session.identityConfig) {
      fetch(session.identityConfig.url.replace(/\/+$/, "") + "/auth/v1/logout", {
        method: "POST",
        headers: {
          apikey: session.identityConfig.anonKey,
          Authorization: "Bearer " + session.identitySession.access_token,
        },
        keepalive: true,
      }).then(function (response) {
        if (!response.ok) console.error("Could not revoke the Supabase teacher session during sign-out.", response.status);
      }).catch(function () { console.error("Could not revoke the Supabase teacher session during sign-out."); });
    }
    clear();
    if (err && ExamApp.guard && ExamApp.guard.endSession("teacher", err)) return;
    window.location.replace(tcfg.routes.signIn);
  }

  function isAuthError(err) {
    return ExamApp.guard ? ExamApp.guard.isAuthError(err)
      : !!(err && (err.code === "SESSION_INVALID" || err.code === "ACCOUNT_INACTIVE"));
  }

  /* Top of every protected teacher page: returns the session or redirects. */
  function requireSession() {
    var s = getSession();
    if (!s) {
      if (ExamApp.guard) ExamApp.guard.missingSession("teacher");
      else window.location.replace(tcfg.routes.signIn);
      return null;
    }
    return s;
  }

  ExamApp.teacherAuth = Object.freeze({
    startSession: startSession,
    updateIdentitySession: updateIdentitySession,
    getSession: getSession,
    signOut: signOut,
    isAuthError: isAuthError,
    clear: clear,
    requireSession: requireSession,
  });

  ExamApp.teacherApi.registerPartialAdapter("live", {
    getProfile: function (token) {
      var session = getSession();
      var profile = session && session.identityProfile;
      if (!session || session.token !== token || !session.identitySession ||
          session.token !== session.identitySession.access_token || !profile ||
          profile.employeeId !== session.employeeId || profile.role !== "teacher" || profile.status !== "active") {
        return Promise.reject(new ExamApp.ApiError("SESSION_INVALID", "Your verified teacher profile is unavailable. Sign in again."));
      }
      // No department approval or institution permission flags for database
      // sign-ins: every teacher feature is available. (These flags only show or
      // hide controls; the database checks ownership on every request.)
      var permissions = {};
      Object.keys((ExamApp.teacherPolicy && ExamApp.teacherPolicy.FLAGS) || {}).forEach(function (k) { permissions[k] = true; });
      return Promise.resolve(Object.assign({}, profile, { permissions: permissions }));
    },
  });
})(window.ExamApp);
