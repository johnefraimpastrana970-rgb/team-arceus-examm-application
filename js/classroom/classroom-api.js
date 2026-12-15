/* ==========================================================================
   CLASSROOM — API contract (frontend facade) for the Student Panel

   Classes, class codes, stream posts, people, examinations, attempts,
   results, notifications and activity. Pages talk to a backend ONLY through
   ExamApp.classroom.<method>(). Verified Supabase sessions use the live
   adapter; demo sessions use the configured mock adapter.

     "mock" → js/classroom/classroom-mock.js  (browser simulation, NOT secure)
     "live" → js/classroom/classroom-live-academic.js (classes and enrollment;
              remaining methods reject until their live equivalents exist)

   Rules for every adapter
     • The SERVER decides membership, eligibility, exam status, timing and
       what a student may see. The browser only renders what it is given.
     • Answer keys and grading material are NEVER sent to the browser.
       Questions arrive without keys; results arrive only after release.
     • Every method takes the session token first; the server derives the
       student from it. The browser never chooses whose records it reads.
     • Failures reject with ExamApp.ApiError(code, message, details).
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var ApiError = ExamApp.ApiError;

  /* PROPOSED HTTP contract — documentation for the live adapter only. */
  var ENDPOINTS = Object.freeze({
    listClasses:        { method: "GET",    path: "/api/student/classes?archived=0|1" },
    getClass:           { method: "GET",    path: "/api/student/classes/:classId" },
    getStream:          { method: "GET",    path: "/api/student/classes/:classId/stream" },
    getClasswork:       { method: "GET",    path: "/api/student/classes/:classId/exams" },
    getPeople:          { method: "GET",    path: "/api/student/classes/:classId/people" },
    getExam:            { method: "GET",    path: "/api/student/exams/:examId" },
    listExams:          { method: "GET",    path: "/api/student/exams?scope=all|upcoming|history" },
    listRecentPosts:    { method: "GET",    path: "/api/student/stream/recent?limit=n" },
    findClassByCode:    { method: "POST",   path: "/api/student/classes/lookup" },
    joinClass:          { method: "POST",   path: "/api/student/classes/join" },
    leaveClass:         { method: "DELETE", path: "/api/student/classes/:classId/membership" },
    setClassArchived:   { method: "PATCH",  path: "/api/student/classes/:classId/membership" },
    startAttempt:       { method: "POST",   path: "/api/student/exams/:examId/attempts" },
    getAttempt:         { method: "GET",    path: "/api/student/attempts/:attemptId" },
    getAttemptStatus:   { method: "GET",    path: "/api/student/attempts/:attemptId/status" },
    saveAnswers:        { method: "PATCH",  path: "/api/student/attempts/:attemptId/answers" },
    submitAttempt:      { method: "POST",   path: "/api/student/attempts/:attemptId/submit" },
    listResults:        { method: "GET",    path: "/api/student/results" },
    listNotifications:  { method: "GET",    path: "/api/student/notifications" },
    markNotificationsRead: { method: "POST", path: "/api/student/notifications/read" },
    listActivity:       { method: "GET",    path: "/api/student/activity?limit=n" },
  });

  /* Method signatures (every adapter must implement all of them). */
  var METHODS = [
    "listClasses",      // (token, { archived }) -> [ClassSummary]
    "getClass",         // (token, classId) -> ClassDetail
    "getStream",        // (token, classId) -> [Post]  newest first
    "getClasswork",     // (token, classId) -> [Exam]
    "getPeople",        // (token, classId) -> { instructors, students, total }
    "getExam",          // (token, examId) -> Exam (with instructions, tools, eligibility)
    "listExams",        // (token, { scope: "all" | "upcoming" | "history" }) -> [Exam]
    "listRecentPosts",  // (token, { limit }) -> [Post] across active classes
    "findClassByCode",  // (token, code) -> ClassPreview   (validates, does not join)
    "joinClass",        // (token, code) -> ClassSummary
    "leaveClass",       // (token, classId) -> { left: true, code, title }
    "setClassArchived", // (token, classId, archived) -> ClassSummary
    /* Exam operations are IDEMPOTENT: the client sends an idempotencyKey per
       logical operation and reuses it on every retry. The server returns the
       stored result for a repeated key (same operation + payload) and rejects
       a reused key with a different payload (IDEMPOTENCY_MISMATCH).
       Answers carry VERSIONS: each saved answer has a version number; a save
       states the version it was based on (baseVersion). If the server holds a
       newer version (another tab/device), that answer is NOT overwritten and
       is returned in `conflicts` for the student to resolve.               */
    "startAttempt",     // (token, examId, { idempotencyKey }) -> Attempt   (resumes an open attempt; may reject STEP_UP_REQUIRED / ADMISSIONS_PAUSED)
    "getAttempt",       // (token, attemptId) -> Attempt  { answers, versions, flags, revision, endsAt, serverNow, … }
    "getAttemptStatus", // (token, attemptId) -> { status, submittedAt, reason, endsAt, serverNow, revision }  — cheap check before retrying a submit
    "saveAnswers",      // (token, attemptId, { idempotencyKey, answers: {qid: {value, baseVersion}}, flags: {qid: bool} })
                        //   -> { savedAt, endsAt, serverNow, revision, versions: {qid: n}, conflicts: [{ questionId, serverValue, serverVersion, serverSavedAt }] }
    "submitAttempt",    // (token, attemptId, { idempotencyKey, answers: {qid: {value, baseVersion}}, flags, reason: "manual" | "timeout" })
                        //   -> { submittedAt, reason, notReceived: [qid] }   manual submit rejects ANSWER_CONFLICT (details.conflicts) before finalizing
    "reportIntegrity",  // (token, attemptId, { kind, count, idempotencyKey }) -> { recorded }   secure-mode warning (exam-lockdown.js)
    "listResults",      // (token) -> { released: [Result], pending: [Pending] }   released results only carry scores
    "listNotifications",// (token) -> [Notification]  newest first
    "markNotificationsRead", // (token, ids[] | "all") -> { unread }
    "listActivity",     // (token, { limit }) -> [Activity]  newest first
  ];

  /* Exam statuses. The server computes them; the UI only labels them. */
  var EXAM_STATUS = Object.freeze({
    "upcoming":    { label: "Upcoming",         tone: "info" },
    "available":   { label: "Available",        tone: "success" },
    "in-progress": { label: "In Progress",      tone: "warning" },
    "submitted":   { label: "Submitted",        tone: "neutral" },
    "released":    { label: "Results Released", tone: "info" },
    "expired":     { label: "Missed",           tone: "error" },
  });

  /* Question types the exam interface can render. */
  var QUESTION_TYPES = Object.freeze({
    "mcq":            "Multiple choice",
    "tf":             "True or false",
    "identification": "Identification",
    "enumeration":    "Enumeration",
    "problem":        "Problem solving",
    "essay":          "Essay",
    "equation":       "Mathematical equation",
    "programming":    "Programming",
    "image":          "Image-based",
  });

  /* Tools an exam may permit. The server lists the allowed ones per exam;
     the UI shows nothing else. */
  var TOOLS = Object.freeze({
    calculator: "Scientific calculator",
    formulas:   "Formula reference",
  });

  /* Class codes: letters and digits; spaces and hyphens are ignored so
     "ENGMATH-101" and "engmath 101" both mean ENGMATH101. */
  function normalizeCode(raw) {
    return String(raw || "").toUpperCase().replace(/[\s-]+/g, "");
  }

  function codeError(raw) {
    var c = normalizeCode(raw);
    if (!c) return "Enter the class code from your instructor.";
    if (!classroom.isMock()) {
      return /^[A-HJ-NP-Z2-9]{12}$/.test(c) ? "" : "Live class codes are 12 characters and do not use ambiguous letters or digits.";
    }
    if (!/^[A-Z0-9]+$/.test(c)) return "Class codes contain only letters and numbers.";
    if (c.length < 6 || c.length > 12) return "Class codes are 6 to 12 characters long.";
    return "";
  }

  var adapters = {};

  function activeMode() {
    var session = ExamApp.auth && ExamApp.auth.getSession && ExamApp.auth.getSession();
    var cloudSession = session && (session.identitySession || session.identityUserId || session.identityProfile);
    return ExamApp.config.mode === "live" || cloudSession ? "live" : ExamApp.config.mode;
  }

  function current(method) {
    var mode = activeMode();
    var adapter = adapters[mode];
    if (!adapter) {
      if (mode === "live") throw new ApiError("FEATURE_UNAVAILABLE", "This classroom feature has not been migrated to Supabase yet.", { method: method });
      throw new ApiError("NO_ADAPTER", "No classroom adapter registered for mode \"" + mode + "\".");
    }
    if (typeof adapter[method] !== "function") {
      throw new ApiError("FEATURE_UNAVAILABLE", "This classroom feature has not been migrated to Supabase yet.", { method: method });
    }
    return adapter;
  }

  /* Random key for one logical operation (reuse it on every retry). */
  function idempotencyKey(prefix) {
    var b = new Uint8Array(16);
    crypto.getRandomValues(b);
    return (prefix || "op") + "_" + Array.prototype.map.call(b, function (x) { return ("0" + x.toString(16)).slice(-2); }).join("");
  }

  /* Errors whose outcome is unknown or transient: safe to retry with the same key. */
  function isRetryable(err) {
    return !!err && (err.code === "NETWORK" || err.code === "TIMEOUT" || err.code === "SERVER_BUSY");
  }

  var classroom = {
    ENDPOINTS: ENDPOINTS,
    idempotencyKey: idempotencyKey,
    isRetryable: isRetryable,
    EXAM_STATUS: EXAM_STATUS,
    QUESTION_TYPES: QUESTION_TYPES,
    TOOLS: TOOLS,
    normalizeCode: normalizeCode,
    codeError: codeError,
    registerAdapter: function (mode, adapter) {
      METHODS.forEach(function (m) {
        if (typeof adapter[m] !== "function") throw new Error("Classroom adapter \"" + mode + "\" is missing " + m + "()");
      });
      adapters[mode] = adapter;
    },
    registerPartialAdapter: function (mode, adapter) {
      if (mode !== "live" || !adapter || typeof adapter !== "object") {
        throw new Error("Partial classroom adapters may only be registered for live mode.");
      }
      Object.keys(adapter).forEach(function (name) {
        if (METHODS.indexOf(name) === -1 || typeof adapter[name] !== "function") {
          throw new Error("Invalid partial classroom adapter method: " + name);
        }
      });
      adapters[mode] = Object.assign({}, adapters[mode] || {}, adapter);
    },
    isMock: function () { return activeMode() === "mock"; },
  };

  /* Exam-attempt calls only (used by the exam-taking page) get a timeout and
     telemetry. A TIMEOUT means the outcome is UNKNOWN — the server may have
     processed the request — so the exam page retries with the same
     idempotency key or checks status; it never assumes it failed.
     All other classroom calls are plain pass-throughs. */
  var EXAM_CALLS = { startAttempt: 1, getAttempt: 1, getAttemptStatus: 1, saveAnswers: 1, submitAttempt: 1 };

  METHODS.forEach(function (name) {
    if (!EXAM_CALLS[name]) {
      classroom[name] = function () {
        var args = arguments;
        return Promise.resolve().then(function () {
          var adapter = current(name);
          return adapter[name].apply(adapter, args);
        });
      };
      return;
    }
    classroom[name] = function () {
      var args = arguments;
      var started = Date.now();
      var ms = (ExamApp.config.exams && ExamApp.config.exams.requestTimeoutMs) || 10000;
      var call = Promise.resolve().then(function () {
        var adapter = current(name);
        return adapter[name].apply(adapter, args);
      });
      var timer;
      var timeout = new Promise(function (_, reject) {
        timer = setTimeout(function () {
          reject(new ApiError("TIMEOUT", "The server did not answer in time.", { outcome: "unknown", method: name }));
        }, ms);
      });
      return Promise.race([call, timeout]).then(function (v) {
        clearTimeout(timer);
        if (ExamApp.telemetry) ExamApp.telemetry.request(name, Date.now() - started, null);
        return v;
      }, function (err) {
        clearTimeout(timer);
        if (ExamApp.telemetry) ExamApp.telemetry.request(name, Date.now() - started, err && err.code);
        throw err;
      });
    };
  });

  ExamApp.classroom = Object.freeze(classroom);
})(window.ExamApp);
