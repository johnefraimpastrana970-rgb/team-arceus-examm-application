/* ==========================================================================
   CENTRAL MANAGEMENT (Super Admin) — API contract (frontend facade).

   Pages talk to adapters ONLY through ExamApp.adminApi.<method>().
     "mock" → Central management/js/admin-mock.js (browser simulation, NOT secure)
     "live" → Supabase Auth plus guarded admin_* database functions

   Rules for every adapter
     • The server derives the administrator from the session token and
       checks the Super Admin role on every call.
     • Every change to the central masterlist is validated on the server and
       recorded in an append-only audit log.
     • Failures reject with ExamApp.ApiError(code, message, details). An
       ended session answers ADMIN_SESSION_INVALID.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var ApiError = ExamApp.ApiError;

  /* HTTP-equivalent contract documentation; the live adapter uses Supabase RPCs. */
  var ENDPOINTS = Object.freeze({
    checkAccount:         { method: "POST", path: "/api/admin/auth/account" },
    setInitialPassword:   { method: "POST", path: "/api/admin/auth/password/initial" },
    signIn:               { method: "POST", path: "/api/admin/auth/sign-in" },
    changePassword:       { method: "POST", path: "/api/admin/auth/password" },
    listAdmins:           { method: "GET",  path: "/api/admin/admins" },
    resetAdminPassword:   { method: "POST", path: "/api/admin/admins/:adminId/password-reset" },
    getProfile:           { method: "GET",  path: "/api/admin/me" },
    endSession:           { method: "POST", path: "/api/admin/auth/sign-out" },
    getOverview:          { method: "GET",  path: "/api/admin/overview" },
    listMasterlist:       { method: "GET",  path: "/api/admin/masterlist?q=&status=&program=&account=&page=" },
    getStudent:           { method: "GET",  path: "/api/admin/masterlist/:studentId" },
    saveStudent:          { method: "PUT",  path: "/api/admin/masterlist/:studentId" },
    importMasterlist:     { method: "POST", path: "/api/admin/masterlist/import?preview=1|0" },
    exportMasterlist:     { method: "GET",  path: "/api/admin/masterlist/export  (audited)" },
    listTeachers:         { method: "GET",  path: "/api/admin/teachers?q=&status=&department=&page=" },
    getTeacher:           { method: "GET",  path: "/api/admin/teachers/:employeeId" },
    saveTeacher:          { method: "PUT",  path: "/api/admin/teachers/:employeeId" },
    importTeachers:       { method: "POST", path: "/api/admin/teachers/import?preview=1|0" },
    exportTeachers:       { method: "GET",  path: "/api/admin/teachers/export  (audited)" },
    listClassMasterlists: { method: "GET",  path: "/api/admin/class-masterlists" },
    getClassMasterlist:   { method: "GET",  path: "/api/admin/class-masterlists/:classId" },
    listActivity:         { method: "GET",  path: "/api/admin/activity?page=" },
  });

  var METHODS = [
    "checkAccount",  // (email) -> { email, passwordSet }   unknown e-mails answer passwordSet: true (no enumeration)
    "setInitialPassword", // (email, password) -> { session }   only while the account has no password yet
    "signIn",        // (email, password) -> { session }
    "changePassword",// (token, currentPassword, newPassword) -> { changed: true }
    "completePasswordRecovery", // (accessToken, newPassword) -> { changed: true }
    "listAdmins",    // (token) -> [{ adminId, email, passwordSet, passwordSetAt, isMe }]
    "resetAdminPassword", // (token, adminId) -> { reset: true }   another admin only; they create a new password at next sign-in
    "getProfile",    // (token) -> { adminId, fullName, office, role, maskedEmail }
    "endSession",    // (token) -> { ended: true }
    "getOverview",   // (token) -> { totals, programs, classMasterlists, activity }
    "listMasterlist",// (token, { q, status, program, account, page, pageSize }) -> { items, total, page, pages, pageSize, programs }
    "getStudent",    // (token, studentId) -> Student (with account status and class masterlists)   audited
    "saveStudent",   // (token, { create, studentId, lastName, firstName, program, yearLevel, section, status, gclassEmail, baseVersion }) -> { student, warnings }
    "importMasterlist", // (token, { fileName, rows, apply, idempotencyKey }) -> { applied, added, updated, unchanged, errors, warnings }   apply: false = preview
    "exportMasterlist", // (token) -> { fileName, csv }   audited
    "listTeachers",  // (token, { q, status, department, page, pageSize }) -> { items, total, page, pages, pageSize, departments }
    "getTeacher",    // (token, employeeId) -> Teacher (with portal sign-in status and class masterlists)   audited
    "saveTeacher",   // (token, { create, employeeId, honorific, lastName, firstName, title, department, status, email, baseVersion }) -> { teacher, warnings }
    "importTeachers",// (token, { fileName, rows, apply, idempotencyKey }) -> { applied, added, updated, unchanged, errors, warnings }
    "exportTeachers",// (token) -> { fileName, csv }   audited
    "listClassMasterlists", // (token) -> [ClassMasterlist]
    "getClassMasterlist",   // (token, classId) -> { masterlist, students: [{ studentId, fullName, status }] }
    "listActivity",  // (token, { page, pageSize }) -> { items, total, page, pages }
  ];

  var adapters = {};
  function mode() { return ExamApp.adminConfig.mode || ExamApp.config.mode; }
  function current() {
    var selectedMode = mode();
    var a = adapters[selectedMode];
    if (!a) throw new ApiError("NO_ADAPTER", "No Super Admin adapter registered for mode \"" + selectedMode + "\".");
    return a;
  }

  function idempotencyKey(prefix) {
    var b = new Uint8Array(16);
    crypto.getRandomValues(b);
    return (prefix || "op") + "_" + Array.prototype.map.call(b, function (x) { return ("0" + x.toString(16)).slice(-2); }).join("");
  }
  function isRetryable(err) { return !!err && (err.code === "NETWORK" || err.code === "TIMEOUT" || err.code === "SERVER_BUSY"); }

  var api = {
    ENDPOINTS: ENDPOINTS,
    idempotencyKey: idempotencyKey,
    isRetryable: isRetryable,
    registerAdapter: function (mode, adapter) {
      METHODS.forEach(function (m) {
        if (typeof adapter[m] !== "function") throw new Error("Super Admin adapter \"" + mode + "\" is missing " + m + "()");
      });
      adapters[mode] = adapter;
    },
    isMock: function () { return mode() === "mock"; },
  };

  METHODS.forEach(function (name) {
    api[name] = function () {
      var args = arguments, timer;
      var call = Promise.resolve().then(function () { var a = current(); return a[name].apply(a, args); });
      var timeout = new Promise(function (_, reject) {
        timer = setTimeout(function () { reject(new ApiError("TIMEOUT", "The server did not answer in time.", { outcome: "unknown", method: name })); }, 15000);
      });
      return Promise.race([call, timeout]).then(function (v) { clearTimeout(timer); return v; }, function (e) { clearTimeout(timer); throw e; });
    };
  });

  ExamApp.adminApi = Object.freeze(api);
})(window.ExamApp);
