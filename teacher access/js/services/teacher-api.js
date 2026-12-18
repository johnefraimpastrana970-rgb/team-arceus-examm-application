/* ==========================================================================
   TEACHER ACCESS — API contract (frontend facade).

   Pages talk to a backend ONLY through ExamApp.teacherApi.<method>().
   Student/Teacher portals use the live adapter. Unmigrated methods reject
   instead of falling back to browser data:

     "live" → teacher-live-academic.js (academic class assignments and codes
              on pages that load that adapter)

   Rules for every adapter
     • The server derives the teacher from the session token. The browser
       never says whose data it wants: subject, class, exam and teacher IDs
       sent by a page are treated as untrusted lookups and re-authorized.
     • A resource the teacher may not access answers NOT_FOUND (it does not
       reveal that the resource exists). A missing institutional permission
       answers FORBIDDEN.
     • Failures reject with ExamApp.ApiError(code, message, details).
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var ApiError = ExamApp.ApiError;

  /* PROPOSED HTTP contract — documentation for the live adapter only.
     Nothing here is implemented on a server. */
  var ENDPOINTS = Object.freeze({
    startSignIn:     { method: "POST", path: "/api/teacher/auth/sign-in" },
    verifyOtp:       { method: "POST", path: "/api/teacher/auth/otp/verify" },
    resendOtp:       { method: "POST", path: "/api/teacher/auth/otp/resend" },
    getProfile:      { method: "GET",  path: "/api/teacher/me" },
    endSession:      { method: "POST", path: "/api/teacher/auth/sign-out" },
    listSubjects:    { method: "GET",  path: "/api/teacher/subjects" },
    getDashboard:    { method: "GET",  path: "/api/teacher/dashboard?subjectId=<optional>" },
    getUnreadCount:  { method: "GET",  path: "/api/teacher/notifications/unread-count" },
    getSubject:      { method: "GET",  path: "/api/teacher/subjects/:subjectId" },
    listClasses:     { method: "GET",  path: "/api/teacher/classes?archived=0|1" },
    getClass:        { method: "GET",  path: "/api/teacher/classes/:classId" },
    createClass:     { method: "POST", path: "/api/teacher/subjects/:subjectId/classes" },
    updateClass:     { method: "PATCH", path: "/api/teacher/classes/:classId" },
    setClassArchived:{ method: "PATCH", path: "/api/teacher/classes/:classId/archive" },
    listSchedules:   { method: "GET",  path: "/api/teacher/schedules" },
    saveSchedule:    { method: "PUT",  path: "/api/teacher/schedules/:scheduleId?" },
    cancelSchedule:  { method: "POST", path: "/api/teacher/schedules/:scheduleId/cancel" },
    listExams:       { method: "GET",  path: "/api/teacher/exams?status=" },
    getExam:         { method: "GET",  path: "/api/teacher/exams/:examId" },
    saveExam:        { method: "PUT",  path: "/api/teacher/exams/:examId?" },
    duplicateExam:   { method: "POST", path: "/api/teacher/exams/:examId/duplicate" },
    submitExam:      { method: "POST", path: "/api/teacher/exams/:examId/submit" },
    publishExam:     { method: "POST", path: "/api/teacher/exams/:examId/publish" },
    archiveExam:     { method: "POST", path: "/api/teacher/exams/:examId/archive" },
    listExamCodes:   { method: "GET",  path: "/api/teacher/exams/:examId/codes" },
    generateExamCode:{ method: "POST", path: "/api/teacher/exams/:examId/codes" },
    revealExamCode:  { method: "POST", path: "/api/teacher/exam-codes/:codeId/reveal" },
    setExamCodeActive:{ method: "PATCH", path: "/api/teacher/exam-codes/:codeId" },
    revokeExamCode:  { method: "POST", path: "/api/teacher/exam-codes/:codeId/revoke" },
    listUploads:     { method: "GET",  path: "/api/teacher/uploads?examId=" },
    uploadFile:      { method: "POST", path: "/api/teacher/exams/:examId/uploads  (multipart)" },
    replaceUpload:   { method: "PUT",  path: "/api/teacher/uploads/:uploadId  (multipart)" },
    removeUpload:    { method: "DELETE", path: "/api/teacher/uploads/:uploadId" },
    getUploadContent:{ method: "GET",  path: "/api/teacher/uploads/:uploadId/content  (authorized, short-lived)" },
    getClassMasterlist:{ method: "GET", path: "/api/teacher/classes/:classId/masterlist" },
    uploadClassMasterlist:{ method: "POST", path: "/api/teacher/classes/:classId/masterlist?preview=1|0" },
    removeClassMasterlist:{ method: "DELETE", path: "/api/teacher/classes/:classId/masterlist" },
    listExamPosts:   { method: "GET",  path: "/api/teacher/exam-posts?classId=" },
    postExam:        { method: "POST", path: "/api/teacher/classes/:classId/exam-posts  (multipart)" },
    revealExamPostCode:{ method: "POST", path: "/api/teacher/exam-posts/:postId/code/reveal" },
    regenerateExamPostCode:{ method: "POST", path: "/api/teacher/exam-posts/:postId/code" },
    closeExamPost:   { method: "POST", path: "/api/teacher/exam-posts/:postId/close" },
    listExamPostSubmissions:{ method: "GET", path: "/api/teacher/exam-posts/:postId/submissions" },
    getExamPostFile: { method: "GET",  path: "/api/teacher/exam-posts/:postId/file?studentNo=  (authorized, short-lived)" },
    gradeExamPostSubmission:{ method: "PUT", path: "/api/teacher/exam-posts/:postId/submissions/:studentNo/grade" },
    listAnnouncements:{ method: "GET", path: "/api/teacher/announcements" },
    saveAnnouncement:{ method: "PUT",  path: "/api/teacher/announcements/:id?" },
    setAnnouncementPinned:{ method: "PATCH", path: "/api/teacher/announcements/:id/pin" },
    archiveAnnouncement:{ method: "POST", path: "/api/teacher/announcements/:id/archive" },
    deleteAnnouncement:{ method: "DELETE", path: "/api/teacher/announcements/:id  (drafts only)" },
    getAnnouncementFile:{ method: "GET", path: "Storage: announcement-files/<announcement-id>/<file>" },
    setSubjectUnits: { method: "PUT",  path: "/api/teacher/subjects/units" },
    listStudents:    { method: "GET",  path: "/api/teacher/students?classId=&q=&status=&sort=&page=" },
    getStudent:      { method: "GET",  path: "/api/teacher/students/:studentNo" },
    listSubmissions: { method: "GET",  path: "/api/teacher/exams/:examId/submissions" },
    getSubmission:   { method: "GET",  path: "/api/teacher/submissions/:submissionId" },
    saveGrade:       { method: "PUT",  path: "/api/teacher/submissions/:submissionId/grade" },
    releaseResults:  { method: "POST", path: "/api/teacher/exams/:examId/release" },
    getReport:       { method: "GET",  path: "/api/teacher/reports?subjectId=&classId=" },
    listStudentAppeals:{ method: "GET", path: "/api/teacher/student-appeals?view=&kind=&q=&page=" },
    getStudentAppeal:{ method: "GET",  path: "/api/teacher/student-appeals/:reference" },
    actOnStudentAppeal:{ method: "POST", path: "/api/teacher/student-appeals/:reference/actions" },
    getAppealOptions:{ method: "GET",  path: "/api/teacher/appeals/options" },
    requestAppealReopen:{ method: "POST", path: "/api/teacher/appeals/:reference/reopen-request" },
    uploadAppealFile:{ method: "POST", path: "Storage: appeal-files/<appeal-id>/<file>" },
    getAppealFile:   { method: "GET",  path: "Storage: appeal-files/<appeal-id>/<file>" },
    listAppeals:     { method: "GET",  path: "/api/teacher/appeals" },
    getAppeal:       { method: "GET",  path: "/api/teacher/appeals/:reference" },
    submitAppeal:    { method: "POST", path: "/api/teacher/appeals" },
    respondToAppeal: { method: "POST", path: "/api/teacher/appeals/:reference/responses" },
    listNotifications:{ method: "GET", path: "/api/teacher/notifications?type=" },
    markNotificationsRead:{ method: "POST", path: "/api/teacher/notifications/read" },
    listActivity:    { method: "GET",  path: "/api/teacher/activity?page=&action=" },
  });

  /* Method signatures (every adapter must implement all of them).
     Writes take { idempotencyKey } (reused on retries) and, for edits,
     { baseVersion } — the server rejects a stale version with
     VERSION_CONFLICT instead of overwriting someone else's change. */
  var METHODS = [
    // Session
    "startSignIn",    // (employeeId) -> { signInId, maskedEmail, challenge: OtpChallenge }
    "verifyOtp",      // (challengeId, code) -> { purpose: "teacher-sign-in", session: TeacherSession }
    "resendOtp",      // (challengeId) -> OtpChallenge
    "getProfile",     // (token) -> TeacherProfile { employeeId, fullName, title, department, email, role, status, permissions, academicYear, semester }
    "endSession",     // (token) -> { ended: true }
    // Dashboard + subjects
    "listSubjects",   // (token) -> [SubjectSummary]  assigned subjects only
    "getDashboard",   // (token, { subjectId? }) -> Dashboard (every figure computed from the teacher's authorized data)
    "getUnreadCount", // (token) -> { unread }
    "getSubject",     // (token, subjectId) -> { subject, classes, schedules, exams, announcements }
    // Classes
    "listClasses",    // (token, { archived }) -> [ClassSummary]
    "getClass",       // (token, classId) -> { class, students, schedules, activity }
    "createClass",    // (token, { subjectId, section, description, idempotencyKey }) -> ClassSummary   needs createClass; rejects DUPLICATE
    "updateClass",    // (token, classId, { description, availability, baseVersion }) -> ClassSummary
    "setClassArchived", // (token, classId, archived, { baseVersion }) -> ClassSummary  needs archiveClass
    // Schedules
    "listSchedules",  // (token) -> [Schedule]
    "saveSchedule",   // (token, { id?, classId, days, start, end, mode, location, instructions, baseVersion?, idempotencyKey }) -> Schedule   rejects SCHEDULE_CONFLICT
    "cancelSchedule", // (token, scheduleId, { baseVersion }) -> Schedule
    // Examinations
    "listExams",      // (token, { status? }) -> [ExamSummary]
    "getExam",        // (token, examId) -> Exam (with sections, questions and answer keys — owner only)
    "saveExam",       // (token, ExamDraft) -> { exam, issues }   only draft / returned exams are editable
    "duplicateExam",  // (token, examId, { idempotencyKey }) -> ExamSummary (new draft)
    "submitExam",     // (token, examId, { baseVersion }) -> ExamSummary   rejects INVALID_EXAM with details.issues
    "publishExam",    // (token, examId, { baseVersion }) -> ExamSummary   rejects APPROVAL_REQUIRED
    "archiveExam",    // (token, examId, { baseVersion }) -> ExamSummary
    // Examination codes
    "listExamCodes",  // (token, examId) -> [ExamCode]  codes masked
    "generateExamCode", // (token, examId, { expiresAt, singleUse, maxUses, idempotencyKey }) -> { code: ExamCode, plain }
    "revealExamCode", // (token, codeId) -> { plain }   audited
    "setExamCodeActive", // (token, codeId, active) -> ExamCode
    "revokeExamCode", // (token, codeId) -> ExamCode
    // Uploads
    "listUploads",    // (token, { examId? }) -> [Upload]
    "uploadFile",     // (token, examId, { name, type, size, dataUrl, idempotencyKey }) -> Upload
    "replaceUpload",  // (token, uploadId, { name, type, size, dataUrl, baseVersion }) -> Upload
    "removeUpload",   // (token, uploadId) -> { removed: true }
    "getUploadContent", // (token, uploadId) -> { name, type, dataUrl }
    // Class masterlist (only listed students whose details match the registrar's masterlist may join)
    "getClassMasterlist",    // (token, classId) -> { classId, label, masterlist: { fileName, uploadedAt, count, version } | null, members: [{ studentNo, fullName, onList, enrollmentStatus }] }
    "uploadClassMasterlist", // (token, classId, { fileName, rows: [{ line, studentId, lastName, firstName, section?, email? }], apply, dropMissing, baseVersion, idempotencyKey })
                             //   -> { applied, matched: [{ line, studentNo, fullName, change }], rejected: [{ line, studentNo, problems }], notOnList: [{ studentNo, fullName }], masterlist }
                             //   apply: false = preview only (nothing changes). Problems name the field that differs, never the registrar's value.
    "removeClassMasterlist", // (token, classId, { baseVersion }) -> { removed: true }   lifts the restriction; enrollments are kept
    // Posted exams (attach a file, post to a class, students unlock with a code)
    "listExamPosts",  // (token, { classId? }) -> [ExamPost]  codes masked
    "postExam",       // (token, { classId, title, type, instructions, opensAt, closesAt, durationMinutes, answerMode, maxScore, file: { name, type, size, dataUrl }, idempotencyKey }) -> { post: ExamPost, code }   code: server-generated, ≥ 6 digits, unique, shown once
    "revealExamPostCode",     // (token, postId) -> { code }   audited
    "regenerateExamPostCode", // (token, postId, { idempotencyKey }) -> { post, code }   the old code stops working; unlocked students keep access
    "closeExamPost",  // (token, postId) -> ExamPost   no new unlocks or submissions
    "listExamPostSubmissions",// (token, postId) -> { post, rows: [PostSubmissionRow], summary }
    "getExamPostFile",// (token, postId, studentNo?) -> { name, type, dataUrl }   the attachment, or one student's answer file
    "gradeExamPostSubmission",// (token, postId, studentNo, { score, feedback, baseVersion }) -> PostSubmissionRow
    // Announcements
    "listAnnouncements", // (token) -> [Announcement]
    "saveAnnouncement",  // (token, { id?, classIds, title, body, publish: "draft"|"now"|"schedule", publishAt?, pinned, attachments, baseVersion?, idempotencyKey }) -> [Announcement]
    "setAnnouncementPinned", // (token, id, pinned) -> Announcement
    "archiveAnnouncement",   // (token, id) -> Announcement
    "deleteAnnouncement",    // (token, id) -> { deleted: true }   drafts only
    "getAnnouncementFile",   // (token, { path, name, type }) -> { name, type, blob }   own announcements only
    // Subject units (live: from My Subjects or the UNITS column of a load out)
    "setSubjectUnits",       // (token, [{ subjectId, units }]) -> { saved, cleared, skipped: [subjectId] }   units "" clears
    // Students
    "listStudents",   // (token, { classId?, q?, status?, sort?, page?, pageSize? }) -> { items, total, page, pageSize }
    "getStudent",     // (token, studentNo) -> { student, subjects: [SubjectHistory] }
    // Grades
    "listSubmissions",// (token, examId) -> { exam, submissions, summary }
    "getSubmission",  // (token, submissionId) -> Submission (answers, keys, auto grades, manual grades, history)
    "saveGrade",      // (token, submissionId, { points: {qid: n}, feedback, finalize, baseVersion }) -> Submission   rejects GRADE_FINALIZED
    "releaseResults", // (token, examId) -> { released }   assigned teacher only; rejects NOT_READY
    // Reports
    "getReport",      // (token, { subjectId, classId? }) -> Report
    // Appeals
    "listAppeals",    // (token) -> [Appeal]  own only
    "getAppeal",      // (token, reference) -> Appeal
    "getAppealOptions", // (token) -> { teacher, categories, classes, terms }
    "submitAppeal",   // (token, { category, classId?, unverifiedClass?, academicYear?, semester?, examId?, studentNo?, description, incidentDate, requestedAction?, separate?, idempotencyKey }) -> Appeal   rejects SIMILAR_OPEN
    "respondToAppeal",// (token, reference, { message, idempotencyKey }) -> { messageId }   while the appeal is open
    "requestAppealReopen", // (token, reference, reason) -> Appeal   only the Super Admin reopens
    // Student appeals assigned to this teacher
    "listStudentAppeals", // (token, { view, kind?, q?, page? }) -> { items, total, page, pages, counts }
    "getStudentAppeal",   // (token, reference) -> StudentAppeal (with can: { start, reply, ask, note, resolve, escalate, admin })
    "actOnStudentAppeal", // (token, { reference, action, message, version, idempotencyKey }) -> { appeal, messageId }   rejects ADMIN_REQUIRED, VERSION_CONFLICT
    "uploadAppealFile",   // (token, appealId, messageId | null, { name, blob }, idempotencyKey) -> file
    "getAppealFile",      // (token, { path, name }) -> { name, blob }
    // Notifications + activity
    "listNotifications",     // (token, { type? }) -> [Notification]
    "markNotificationsRead", // (token, ids[] | "all") -> { unread }
    "listActivity",   // (token, { page, pageSize, action? }) -> { items, total, page, pageSize }   read-only audit records
  ];

  var adapters = {};

  function activeMode() {
    var session = ExamApp.teacherAuth && ExamApp.teacherAuth.getSession && ExamApp.teacherAuth.getSession();
    var cloudSession = session && (session.identitySession || session.identityUserId || session.identityProfile);
    return ExamApp.config.mode === "live" || cloudSession ? "live" : ExamApp.config.mode;
  }

  function current(method) {
    var mode = activeMode();
    var adapter = adapters[mode];
    if (!adapter) {
      if (mode === "live") throw new ApiError("FEATURE_UNAVAILABLE", "This Teacher Portal feature has not been migrated to Supabase yet.", { method: method });
      throw new ApiError("NO_ADAPTER", "No teacher adapter registered for mode \"" + mode + "\".");
    }
    if (typeof adapter[method] !== "function") {
      throw new ApiError("FEATURE_UNAVAILABLE", "This Teacher Portal feature has not been migrated to Supabase yet.", { method: method });
    }
    return adapter;
  }

  /* Random key for one logical write operation (reuse it on every retry). */
  function idempotencyKey(prefix) {
    var b = new Uint8Array(16);
    crypto.getRandomValues(b);
    return (prefix || "op") + "_" + Array.prototype.map.call(b, function (x) { return ("0" + x.toString(16)).slice(-2); }).join("");
  }

  /* Outcome unknown or transient: safe to retry with the same key. */
  function isRetryable(err) {
    return !!err && (err.code === "NETWORK" || err.code === "TIMEOUT" || err.code === "SERVER_BUSY" || err.code === "SERVICE_UNAVAILABLE");
  }

  var REQUEST_TIMEOUT_MS = 12000;
  // Calls that move files take longer (each file upload has its own 2-minute limit).
  var LONG_TIMEOUT_MS = { saveAnnouncement: 600000, deleteAnnouncement: 60000, getAnnouncementFile: 130000,
    uploadAppealFile: 130000, getAppealFile: 130000 };

  var teacherApi = {
    ENDPOINTS: ENDPOINTS,
    idempotencyKey: idempotencyKey,
    isRetryable: isRetryable,
    registerAdapter: function (mode, adapter) {
      METHODS.forEach(function (m) {
        if (typeof adapter[m] !== "function") throw new Error("Teacher adapter \"" + mode + "\" is missing " + m + "()");
      });
      adapters[mode] = adapter;
    },
    registerPartialAdapter: function (mode, adapter) {
      if (mode !== "live" || !adapter || typeof adapter !== "object") {
        throw new Error("Partial teacher adapters may only be registered for live mode.");
      }
      Object.keys(adapter).forEach(function (name) {
        if (METHODS.indexOf(name) === -1 || typeof adapter[name] !== "function") {
          throw new Error("Invalid partial teacher adapter method: " + name);
        }
      });
      adapters[mode] = Object.assign({}, adapters[mode] || {}, adapter);
    },
    isMock: function () { return activeMode() === "mock"; },
  };

  /* Every call gets a timeout. TIMEOUT means "outcome unknown": pages
     re-read state (or retry with the same idempotency key) instead of
     assuming the operation failed. */
  METHODS.forEach(function (name) {
    teacherApi[name] = function () {
      var args = arguments;
      var call = Promise.resolve().then(function () {
        var adapter = current(name);
        return adapter[name].apply(adapter, args);
      });
      var timer;
      var timeout = new Promise(function (_, reject) {
        timer = setTimeout(function () {
          reject(new ApiError("TIMEOUT", "The server did not answer in time.", { outcome: "unknown", method: name }));
        }, LONG_TIMEOUT_MS[name] || REQUEST_TIMEOUT_MS);
      });
      return Promise.race([call, timeout]).then(function (v) { clearTimeout(timer); return v; },
        function (err) { clearTimeout(timer); throw err; });
    };
  });

  ExamApp.teacherApi = Object.freeze(teacherApi);
})(window.ExamApp);
