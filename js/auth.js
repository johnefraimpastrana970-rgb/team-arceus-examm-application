/* ==========================================================================
   Session service — stores the session produced by a COMPLETED login
   transaction (see js/login.js + ExamApp.api.completeLogin) and guards
   protected pages.

   A verified Supabase identity session is kept only in sessionStorage for
   private profile-photo access.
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
    if (!session || !session.identitySession || session.token !== session.identitySession.access_token) {
      throw new ExamApp.ApiError("SESSION_INVALID", "A verified Supabase session is required to sign in.");
    }
    var safe = {
      studentId: session.studentId,
      maskedEmail: session.maskedEmail,
      factors: session.factors || [],
      assurance: session.assurance,
      token: session.token,
      issuedAt: session.issuedAt,
    };
    if (session.identitySession) {
      if (session.identityUserId) safe.identityUserId = session.identityUserId;
      safe.identitySession = session.identitySession;
      if (session.identityProfile) safe.identityProfile = session.identityProfile;
      if (ExamApp.supabaseConfig) safe.identityConfig = ExamApp.supabaseConfig;
    }
    if (!store.set(safe)) {
      throw new ExamApp.ApiError("STORAGE_BLOCKED", "Your browser blocked session storage. Allow site data and try again.");
    }
    return safe;
  }

  function updateIdentitySession(identitySession) {
    var session = store.get();
    if (!session || !session.identitySession || !identitySession || typeof identitySession.access_token !== "string") {
      throw new ExamApp.ApiError("SESSION_INVALID", "Your Supabase session is no longer available. Sign in again.");
    }
    session.identitySession = identitySession;
    if (!store.set(session)) {
      throw new ExamApp.ApiError("STORAGE_BLOCKED", "Your browser blocked session storage. Allow site data and try again.");
    }
    return session;
  }

  function getSession() {
    var s = store.get();
    return s && s.studentId && s.token ? s : null;
  }

  /* signOut()    — the student chose to log out → sign-in page.
     signOut(err) — the server ended the session (expired, revoked, account
                    restricted): the route guard shows the matching
                    access-denied message (js/security/route-guard.js). */
  function signOut(err) {
    var session = store.get();
    if (session && session.identitySession && session.identityConfig) {
      fetch(session.identityConfig.url.replace(/\/+$/, "") + "/auth/v1/logout", {
        method: "POST",
        headers: {
          apikey: session.identityConfig.anonKey,
          Authorization: "Bearer " + session.identitySession.access_token,
        },
        keepalive: true,
      }).then(function (response) {
        if (!response.ok) console.error("Could not revoke the Supabase student session during sign-out.", response.status);
      }).catch(function () { console.error("Could not revoke the Supabase student session during sign-out."); });
    }
    store.clear();
    if (err && ExamApp.guard && ExamApp.guard.endSession("student", err)) return;
    window.location.replace(config.routes.login);
  }

  /* Errors that mean "this session may no longer be used". */
  function isAuthError(err) {
    return ExamApp.guard ? ExamApp.guard.isAuthError(err) : !!(err && err.code === "SESSION_INVALID");
  }

  /* Call at the top of any protected page. Returns the session or redirects. */
  function requireSession() {
    var session = getSession();
    if (!session) {
      if (ExamApp.guard) ExamApp.guard.missingSession("student");
      else window.location.replace(config.routes.login);
      return null;
    }
    return session;
  }

  ExamApp.auth = Object.freeze({
    startSession: startSession,
    updateIdentitySession: updateIdentitySession,
    signOut: signOut,
    isAuthError: isAuthError,
    getSession: getSession,
    requireSession: requireSession,
  });

  ExamApp.api.registerPartialAdapter("live", {
    getProfile: function (token) {
      var session = getSession();
      if (!session || session.token !== token || !session.identitySession ||
          session.token !== session.identitySession.access_token || !session.identityProfile ||
          session.identityProfile.studentId !== session.studentId) {
        return Promise.reject(new ExamApp.ApiError("SESSION_INVALID", "Your verified student profile is unavailable. Sign in again."));
      }
      return Promise.resolve(session.identityProfile);
    },
    endSession: function (token) {
      var session = getSession();
      if (!session || session.token !== token || !session.identitySession) {
        return Promise.reject(new ExamApp.ApiError("SESSION_INVALID", "Your Student Portal session is no longer valid."));
      }
      return Promise.resolve({ ended: true });
    },
  });
})(window.ExamApp);
