/* ==========================================================================
   Session service — stores the session produced by a COMPLETED login
   transaction (see js/login.js + ExamApp.api.completeLogin) and guards
   protected pages.

   The session object never contains secrets, OTP codes or biometric data.
   In live mode the token should be an HttpOnly cookie set by the server;
   this module would then only cache the public profile.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var config = ExamApp.config;

  var store = {
    get: function () {
      try {
        var raw = window.sessionStorage.getItem(config.sessionKey);
        return raw ? JSON.parse(raw) : null;
      } catch (e) {
        return null;
      }
    },
    set: function (value) {
      try {
        window.sessionStorage.setItem(config.sessionKey, JSON.stringify(value));
        return true;
      } catch (e) {
        return false;
      }
    },
    clear: function () {
      try {
        window.sessionStorage.removeItem(config.sessionKey);
      } catch (e) { /* nothing to clear */ }
    },
  };

  /* Persist a session returned by api.completeLogin(). */
  function startSession(session) {
    var safe = {
      studentId: session.studentId,
      maskedEmail: session.maskedEmail,
      factors: session.factors || [],
      assurance: session.assurance,
      token: session.token,
      issuedAt: session.issuedAt,
    };
    if (!store.set(safe)) {
      throw new ExamApp.ApiError("STORAGE_BLOCKED", "Your browser blocked session storage. Allow site data and try again.");
    }
    return safe;
  }

  function getSession() {
    var s = store.get();
    return s && s.studentId && s.token ? s : null;
  }

  function signOut() {
    store.clear();
    window.location.replace(config.routes.login);
  }

  /* Call at the top of any protected page. Returns the session or redirects. */
  function requireSession() {
    var session = getSession();
    if (!session) {
      window.location.replace(config.routes.login);
      return null;
    }
    return session;
  }

  ExamApp.auth = Object.freeze({
    startSession: startSession,
    signOut: signOut,
    getSession: getSession,
    requireSession: requireSession,
  });
})(window.ExamApp);
