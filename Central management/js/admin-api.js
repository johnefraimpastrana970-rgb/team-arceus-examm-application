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
    listAcademicAssignments: { method: "GET", path: "/api/admin/academic-assignments?status=&q=&page=" },
    listExamReviews:      { method: "GET", path: "/api/admin/exams/review-queue" },
    decideExam:           { method: "POST", path: "/api/admin/exams/:examId/review" },
    saveAcademicAssignment: { method: "POST", path: "/api/admin/academic-assignments" },
    setAcademicAssignmentStatus: { method: "PATCH", path: "/api/admin/academic-assignments/:assignmentId/status" },
    retryAcademicProvisioning: { method: "POST", path: "/api/admin/academic-assignments/:assignmentId/provision" },
    previewAcademicAssignments: { method: "POST", path: "/api/admin/academic-assignments/import/preview" },
    importAcademicAssignments: { method: "POST", path: "/api/admin/academic-assignments/import" },
    listClassMasterlists: { method: "GET",  path: "/api/admin/class-masterlists" },
    getClassMasterlist:   { method: "GET",  path: "/api/admin/class-masterlists/:classId" },
    listActivity:         { method: "GET",  path: "/api/admin/activity?page=" },
    listAppeals:          { method: "GET",  path: "/api/admin/appeals?view=&status=&kind=&category=&q=&page=" },
    getAppealFilters:     { method: "GET",  path: "/api/admin/appeals/filters" },
    getAppeal:            { method: "GET",  path: "/api/admin/appeals/:reference  (audited)" },
    getAppealRecords:     { method: "GET",  path: "/api/admin/appeals/:reference/records" },
    respondAppeal:        { method: "POST", path: "/api/admin/appeals/:reference/responses" },
    investigateAppeal:    { method: "POST", path: "/api/admin/appeals/:reference/investigations" },
    assignAppeal:         { method: "POST", path: "/api/admin/appeals/:reference/assignments" },
    uploadAppealFile:     { method: "POST", path: "/api/admin/appeals/:reference/files" },
    getAppealFile:        { method: "GET",  path: "/api/admin/appeals/:reference/files/:id" },
    listAppealCategories: { method: "GET",  path: "/api/admin/appeal-categories" },
    saveAppealCategory:   { method: "PUT",  path: "/api/admin/appeal-categories/:key" },
    listRelatedAppeals:   { method: "GET",  path: "/api/admin/appeals/related?key=" },
    dismissRelatedAppeals:{ method: "POST", path: "/api/admin/appeals/related/dismissals" },
    saveAppealMonitor:    { method: "PUT",  path: "/api/admin/appeals/related/settings" },
    listAppealIncidents:  { method: "GET",  path: "/api/admin/appeal-incidents?status=&page=" },
    getAppealIncident:    { method: "GET",  path: "/api/admin/appeal-incidents/:reference" },
    saveAppealIncident:   { method: "PUT",  path: "/api/admin/appeal-incidents/:reference" },
    linkAppealIncident:   { method: "POST", path: "/api/admin/appeal-incidents/:reference/links" },
    replyAppealIncident:  { method: "POST", path: "/api/admin/appeal-incidents/:reference/messages" },
    getAppealRelated:     { method: "GET",  path: "/api/admin/appeals/:reference/related" },
    getAppealSections:    { method: "GET",  path: "/api/admin/appeals/sections?from=&to=" },
    getAppealReport:      { method: "GET",  path: "/api/admin/appeals/report?from=&to=&category=&program=" },
    importPreview:        { method: "POST", path: "/api/admin/imports  (validate + stage; saves nothing)" },
    importCommit:         { method: "POST", path: "/api/admin/imports/:batchId/commit" },
    importCancel:         { method: "POST", path: "/api/admin/imports/:batchId/cancel" },
    listImports:          { method: "GET",  path: "/api/admin/imports?kind=&status=&from=&to=&page=" },
    getImport:            { method: "GET",  path: "/api/admin/imports/:batchId?filter=&page=" },
    listColumnTemplates:  { method: "GET",  path: "/api/admin/import-templates?kind=" },
    saveColumnTemplate:   { method: "PUT",  path: "/api/admin/import-templates" },
    deleteColumnTemplate: { method: "DELETE", path: "/api/admin/import-templates/:id" },
    // 20261227: operations modules
    addAdmin:             { method: "POST", path: "/api/admin/admins" },
    setAdminActive:       { method: "PATCH", path: "/api/admin/admins/:email" },
    listAllClasses:       { method: "GET",  path: "/api/admin/classes?q=&status=&page=" },
    listAllExams:         { method: "GET",  path: "/api/admin/exams?q=&status=&page=" },
    getLiveMonitoring:    { method: "GET",  path: "/api/admin/monitoring" },
    getSecurityOverview:  { method: "GET",  path: "/api/admin/security" },
    listIncidents:        { method: "GET",  path: "/api/admin/incidents?days=" },
    getSystemHealth:      { method: "GET",  path: "/api/admin/health" },
    getReports:           { method: "GET",  path: "/api/admin/reports" },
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
    "listAcademicAssignments", // (token, { status?, q?, page?, pageSize? }) -> paged AcademicAssignment list
    "listExamReviews", // (token) -> [FormalExamReview]
    "decideExam",      // (token, { examId, decision: "approve"|"return", note? }) -> updated review
    "saveAcademicAssignment", // (token, assignment fields) -> pending assignment
    "setAcademicAssignmentStatus", // (token, assignmentId, status) -> status and provisioning result
    "retryAcademicProvisioning", // (token, assignmentId) -> idempotent provisioning result
    "previewAcademicAssignments", // (token, rows[]) -> validated rows; changes nothing
    "importAcademicAssignments", // (token, rows[], idempotencyKey) -> imported / duplicate / invalid counts
    "listClassMasterlists", // (token) -> [ClassMasterlist]
    "getClassMasterlist",   // (token, classId) -> { masterlist, students: [{ studentId, fullName, status }] }
    "listActivity",  // (token, { page, pageSize }) -> { items, total, page, pages }
    // Appeal Management: every student and teacher appeal (20270102)
    "listAppeals",         // (token, { view, status, kind, category, program, yearLevel, section, subject, teacher, term, from, to, handledBy, q, page }) -> { items, total, page, pages, counts }
    "getAppealFilters",    // (token) -> { categories, programs, sections, subjects, teachers, terms }   values that exist in appeals
    "getAppeal",           // (token, reference) -> Appeal (messages, files, history, investigations, can)   audited
    "getAppealRecords",    // (token, reference) -> the academic records around the appeal (no examination answers)
    "respondAppeal",       // (token, { reference, type, to, message, version, idempotencyKey }) -> { messageId, appeal }   always a message in the history
    "investigateAppeal",   // (token, { reference, verification, findings, …, baseRevision }) -> Appeal   each save is a new revision
    "assignAppeal",        // (token, { reference, role: "admin"|"teacher", to, reason, version }) -> Appeal
    "uploadAppealFile",    // (token, appealId, messageId, { name, blob }) -> File
    "getAppealFile",       // (token, File) -> { name, blob }
    "listAppealCategories",// (token) -> [Category]
    "saveAppealCategory",  // (token, Category) -> [Category]   switched off, never deleted
    // Related appeals, incidents and reports (20270103)
    "listRelatedAppeals",    // (token, { key? }) -> { settings, items } or one suggestion with its appeals   calculated; changes nothing
    "dismissRelatedAppeals", // (token, { key, reason })   shown again after a newer report
    // Examination violation reports (20270104): records are never changed; reviews are separate
    "listViolations",          // (token, { examId, classId, teacherId, q, studentId, kind, from, to, review, sort, dir, page, pageSize, all }) -> { rows, total, page, pageSize, pages, maxId, serverNow }
    "getViolationSummary",     // (token, { from, to }) -> { total, students, exams, reviewed, appealed, kinds, byExam }   default: last 30 days
    "getStudentViolationHistory", // (token, examId, studentId) -> { student, events, appeals }
    "reviewViolation",         // (token, { eventId, decision, note }) -> the record with its reviews   note 5-2000 characters; logged
    "logViolationReport",      // (token, { action: "view"|"export", format, scope, rows })   logged
    "getAppealViolations",     // (token, reference) -> recorded events the student attached to the appeal
    "saveAppealMonitor",     // (token, { minPeople, days })
    "listAppealIncidents",   // (token, { status, page }) -> { items, total, page, pages }
    "getAppealIncident",     // (token, reference) -> Incident (items, possible, events)
    "saveAppealIncident",    // (token, Incident) -> Incident   new ones need two appeals and how the relation was verified
    "linkAppealIncident",    // (token, { reference, add | remove, reason }) -> Incident   the appeals do not change
    "replyAppealIncident",   // (token, { reference, type, message, seenAt, idempotencyKey }) -> { sent, skipped, incident }
    "getAppealRelated",      // (token, reference) -> { incident, openIncidents, suggestion }
    "getAppealSections",     // (token, { from, to }) -> [{ section, category, people, students, … }]
    "getAppealReport",       // (token, { from, to, category, program }) -> { totals, trend, by }   figures only
    // Masterlist imports (two steps; preview stores a batch, commit applies it once)
    "importPreview", // (token, { kind, rows, fileName, fileSha256, mapping }) -> Batch + { warnings }
    "importCommit",  // (token, batchId) -> Batch + { alreadyCommitted }   safe to retry
    "importCancel",  // (token, batchId) -> Batch
    "listImports",   // (token, { kind, status, from, to, page, pageSize }) -> { items: [Batch], total, page, pages }
    "getImport",     // (token, batchId, { filter, page, pageSize }) -> { batch, rows, total, page, pages }
    // Operations modules (20261227): Super Admin only, read-only except the two role changes
    "addAdmin",            // (token, email) -> { email, active }   logged
    "setAdminActive",      // (token, email, active) -> { email, active }   never yourself; logged
    "listAllClasses",      // (token, { q, status, page, pageSize }) -> paged classes of every teacher
    "listAllExams",        // (token, { q, status, page, pageSize }) -> paged examinations of every class (no answer keys)
    "getLiveMonitoring",   // (token) -> { serverNow, exams, attempts }
    "getSecurityOverview", // (token) -> { signIns24h, rateLimitedNow, warnings7d, topWarnings, accounts, … }
    "listIncidents",       // (token, days) -> { days, items: [{ at, source, severity, title, detail }] }
    "getSystemHealth",     // (token) -> { serverNow, postgres, latestMigration, counts, buckets, checks }
    "getReports",          // (token) -> { totals, byProgram, examStatus, bySubject, submissionsByMonth }
    "listColumnTemplates",  // (token, kind) -> [{ id, kind, name, mapping, createdBy, updatedAt }]
    "saveColumnTemplate",   // (token, { kind, name, mapping }) -> Template   same name replaces
    "deleteColumnTemplate", // (token, id) -> { deleted: true }
  ];

  // Large files take longer on the server; commit is safe to retry.
  var TIMEOUTS = {
    importPreview: 120000,
    importCommit: 120000,
    previewAcademicAssignments: 120000,
    importAcademicAssignments: 120000,
    uploadAppealFile: 130000,
    getAppealFile: 130000,
    replyAppealIncident: 60000,
  };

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
        timer = setTimeout(function () { reject(new ApiError("TIMEOUT", "The server did not answer in time.", { outcome: "unknown", method: name })); }, TIMEOUTS[name] || 15000);
      });
      return Promise.race([call, timeout]).then(function (v) { clearTimeout(timer); return v; }, function (e) { clearTimeout(timer); throw e; });
    };
  });

  ExamApp.adminApi = Object.freeze(api);
})(window.ExamApp);
