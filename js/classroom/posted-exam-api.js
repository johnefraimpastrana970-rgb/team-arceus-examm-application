/* ==========================================================================
   POSTED EXAMS — Student API contract (frontend facade).

   A teacher posts an exam file to a class; the server generates a numeric
   code (at least 6 digits) for that one exam. The student enters the code
   to unlock the exam, opens the file, and submits a written answer and/or
   a file before their deadline.

   Pages talk to the future backend ONLY through ExamApp.postedExams.<method>().
     "mock" → js/classroom/posted-exam-mock.js  (browser simulation, NOT secure)
     "live" → to be written against the approved endpoints below

   Rules for every adapter
     • The server derives the student from the session token and decides
       eligibility (class roster), timing and what the student may see.
     • The code is never sent to the browser. Wrong codes are rate limited.
     • Failures reject with ExamApp.ApiError(code, message, details).
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var ApiError = ExamApp.ApiError;

  /* PROPOSED HTTP contract — documentation for the live adapter only. */
  var ENDPOINTS = Object.freeze({
    listPostedExams:   { method: "GET",  path: "/api/student/posted-exams" },
    redeemExamCode:    { method: "POST", path: "/api/student/posted-exams/redeem" },
    getPostedExam:     { method: "GET",  path: "/api/student/posted-exams/:postId" },
    getPostedExamFile: { method: "GET",  path: "/api/student/posted-exams/:postId/file  (authorized, short-lived)" },
    submitPostedExam:  { method: "POST", path: "/api/student/posted-exams/:postId/submission  (multipart)" },
  });

  var METHODS = [
    "listPostedExams",   // (token) -> [PostedExamSummary]   only exams posted to the student's classes; status: upcoming | locked | unlocked | submitted | graded | missed
    "redeemExamCode",    // (token, code) -> PostedExam   unlocks it; rejects INVALID_CODE / EXAM_NOT_OPEN / EXAM_CLOSED / RATE_LIMITED
    "getPostedExam",     // (token, postId) -> PostedExam  (instructions, file meta, deadline, submission, grade)   rejects LOCKED until the code is entered
    "getPostedExamFile", // (token, postId) -> { name, type, dataUrl }
    "submitPostedExam",  // (token, postId, { text, file: { name, type, size, dataUrl }, idempotencyKey }) -> PostedExam   one submission; rejects DEADLINE_PASSED / ALREADY_SUBMITTED
  ];

  var STATUS = Object.freeze({
    upcoming:  { label: "Opens later",    tone: "info" },
    locked:    { label: "Enter code",     tone: "warning" },
    unlocked:  { label: "Answering",      tone: "success" },
    submitted: { label: "Submitted",      tone: "neutral" },
    graded:    { label: "Graded",         tone: "info" },
    missed:    { label: "Missed",         tone: "error" },
  });

  /* Digits only; spaces and dashes are ignored ("1234 5678" = "12345678"). */
  function normalizeCode(raw) { return String(raw == null ? "" : raw).replace(/[\s-]+/g, ""); }
  function codeError(raw) {
    var c = normalizeCode(raw);
    if (!c) return "Enter the exam code from your instructor.";
    if (!/^\d+$/.test(c)) return "Exam codes contain numbers only.";
    if (c.length < 6 || c.length > 12) return "Exam codes are 6 to 12 digits long.";
    return "";
  }

  var adapters = {};
  function current() {
    var a = adapters[ExamApp.config.mode];
    if (!a) throw new ApiError("NO_ADAPTER", "No posted-exam adapter registered for mode \"" + ExamApp.config.mode + "\".");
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
    STATUS: STATUS,
    normalizeCode: normalizeCode,
    codeError: codeError,
    idempotencyKey: idempotencyKey,
    isRetryable: isRetryable,
    registerAdapter: function (mode, adapter) {
      METHODS.forEach(function (m) {
        if (typeof adapter[m] !== "function") throw new Error("Posted-exam adapter \"" + mode + "\" is missing " + m + "()");
      });
      adapters[mode] = adapter;
    },
    isMock: function () { return ExamApp.config.mode === "mock"; },
  };

  /* Every call has a timeout. TIMEOUT = outcome unknown: re-read, or retry a
     submit with the same idempotency key (never a second submission). */
  METHODS.forEach(function (name) {
    api[name] = function () {
      var args = arguments, timer;
      var call = Promise.resolve().then(function () { var a = current(); return a[name].apply(a, args); });
      var timeout = new Promise(function (_, reject) {
        timer = setTimeout(function () { reject(new ApiError("TIMEOUT", "The server did not answer in time.", { outcome: "unknown", method: name })); }, 12000);
      });
      return Promise.race([call, timeout]).then(function (v) { clearTimeout(timer); return v; }, function (e) { clearTimeout(timer); throw e; });
    };
  });

  ExamApp.postedExams = Object.freeze(api);
})(window.ExamApp);
