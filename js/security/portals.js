/* ==========================================================================
   Portal registry — the three environments as seen from the site root
   (index.html, access-denied.html). Session keys and routes come from each
   portal's own config, so nothing is duplicated:
     js/config.js                          → ExamApp.config        (Student)
     teacher access/js/teacher-config.js   → ExamApp.teacherConfig (Teacher)
     Central management/js/admin-config.js → ExamApp.adminConfig   (Super Admin)

   signedIn() only reads what is stored in THIS tab, to offer a "continue"
   link. It is display-only: it is never an authorization decision. The
   portal re-checks the session with its server when the page opens.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var config = ExamApp.config, tcfg = ExamApp.teacherConfig, acfg = ExamApp.adminConfig;

  function read(key) {
    try { return JSON.parse(sessionStorage.getItem(key) || "null"); } catch (e) { return null; }
  }

  /* The same "looks like a session" rules each portal's auth module uses. */
  var ENVIRONMENTS = [
    {
      key: "student", label: "Student Portal",
      base: "teacher%20access/student%20access/",
      sessionKey: config.sessionKey, signIn: config.routes.login, dashboard: config.routes.dashboard,
      who: function (s) { return s && s.token && s.studentId ? String(s.studentId) : ""; },
    },
    {
      key: "teacher", label: "Teacher Access",
      base: "teacher%20access/",
      sessionKey: tcfg.sessionKey, signIn: tcfg.routes.signIn, dashboard: tcfg.routes.dashboard,
      who: function (s) { return s && s.token && s.employeeId ? String(s.employeeId) : ""; },
    },
    {
      key: "admin", label: "Central Management",
      base: "Central%20management/",
      sessionKey: acfg.sessionKey, signIn: acfg.routes.signIn, dashboard: acfg.routes.dashboard,
      who: function (s) {
        if (!s || !s.token || !s.adminId) return "";
        if (s.expiresAt && Date.parse(s.expiresAt) < Date.now() && !s.refreshToken) return "";
        return String(s.maskedEmail || "Super Admin");
      },
    },
  ];

  function get(key) {
    for (var i = 0; i < ENVIRONMENTS.length; i++) if (ENVIRONMENTS[i].key === key) return ENVIRONMENTS[i];
    return null;
  }

  function url(env, page) { return env.base + page; }

  /* [{ env, who }] for every environment with a stored session in this tab. */
  function signedIn() {
    return ENVIRONMENTS.map(function (env) {
      return { env: env, who: env.who(read(env.sessionKey)) };
    }).filter(function (x) { return !!x.who; });
  }

  ExamApp.portals = Object.freeze({
    list: ENVIRONMENTS.slice(),
    get: get,
    url: url,
    signedIn: signedIn,
    gateway: "index.html",
    accessDenied: "access-denied.html",
  });
})(window.ExamApp);
