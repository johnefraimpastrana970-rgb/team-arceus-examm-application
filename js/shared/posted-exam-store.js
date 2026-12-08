/* ==========================================================================
   ⚠ MOCK ONLY — shared "posted exam" records.

   Stands in for the examination server's posted-exam table, which BOTH the
   Teacher Portal (posts, codes, grading) and the Student Portal (enter code,
   answer, submit) would read through their own authorized APIs. In mock mode
   both portals run in the same browser, so the record lives in localStorage
   under one key. Nothing here is a real backend, and nothing here is secure:

     • Exam codes are stored in plain text so the mock can reveal them. The
       live server stores only a keyed hash and compares in constant time.
     • Eligibility is a snapshot of the class roster taken when the teacher
       posts. The live server checks the roster at redemption time.

   Pages never use this file directly: the teacher mock
   (teacher access/js/services/teacher-mock-posts.js) and the student mock
   (js/classroom/posted-exam-mock.js) are its only callers.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var KEY = "icct-exam.shared.posted-exams.v1";
  var FILE_PREFIX = "icct-exam.shared.posted-exams.file.";

  /* Shared server rules for posted-exam files (attachments + answers). */
  var ACCEPT = Object.freeze({
    "application/pdf": { ext: ["pdf"], label: "PDF", magic: "%PDF" },
    "image/png": { ext: ["png"], label: "PNG image", magic: "\u0089PNG" },
    "image/jpeg": { ext: ["jpg", "jpeg"], label: "JPEG image", magic: "ÿØÿ" },
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { ext: ["docx"], label: "Word document", magic: "PK" },
  });
  var MAX_BYTES = 20 * 1024 * 1024;        // live limit
  var MOCK_MAX_BYTES = 2 * 1024 * 1024;    // MOCK ONLY: browser storage is small

  var CODE_LENGTH = 8;                     // requirement: at least 6 digits
  var CODE_MIN = 6;
  var JOIN_MAX_FAILURES = 5;
  var JOIN_WINDOW_MS = 15 * 60 * 1000;
  var SUBMIT_GRACE_MS = 60 * 1000;         // network grace after a personal deadline

  var memory = null;

  function empty() { return { rev: 0, posts: [], joinFails: {} }; }

  function load() {
    var s = null;
    try { var raw = localStorage.getItem(KEY); if (raw) s = JSON.parse(raw); } catch (e) { /* storage blocked */ }
    if (!s || !Array.isArray(s.posts)) s = memory ? JSON.parse(JSON.stringify(memory)) : empty();
    if (!s.joinFails) s.joinFails = {};
    return s;
  }

  function write(s) {
    try { localStorage.setItem(KEY, JSON.stringify(s)); }
    catch (e) {
      throw new ExamApp.ApiError("STORAGE_FULL", "The mock store in this browser is full. Nothing was saved. Remove files or reset the mock data.");
    }
    memory = s;
    try { window.dispatchEvent(new CustomEvent("mock:changed")); } catch (e2) { /* old browsers */ }
  }

  /* Read-modify-write. If another tab saved in between, the change is
     re-applied to the newer state instead of overwriting it. fn may throw:
     then nothing is saved. */
  function mutate(fn) {
    for (var i = 0; i < 5; i++) {
      var s = load(), base = s.rev;
      var result = fn(s);
      var now = load();
      if (now.rev !== base) continue;
      s.rev = base + 1;
      write(s);
      return result;
    }
    throw new ExamApp.ApiError("SERVER_BUSY", "The record changed several times while saving. Nothing was saved — try again.");
  }

  function putFile(id, dataUrl) {
    try { localStorage.setItem(FILE_PREFIX + id, dataUrl); }
    catch (e) { throw new ExamApp.ApiError("STORAGE_FULL", "The mock file store in this browser is full. Nothing was saved — remove a file or reset the mock data."); }
  }
  function getFile(id) { try { return localStorage.getItem(FILE_PREFIX + id); } catch (e) { return null; } }
  function removeFile(id) { try { localStorage.removeItem(FILE_PREFIX + id); } catch (e) { /* ignore */ } }

  function reset() {
    memory = null;
    try {
      var keys = [];
      for (var i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i));
      keys.forEach(function (k) { if (k === KEY || (k && k.indexOf(FILE_PREFIX) === 0)) localStorage.removeItem(k); });
    } catch (e) { /* ignore */ }
  }

  /* Server-side file checks: declared type, extension, size and the file's
     first bytes must all agree. Never trusts the name or type alone. */
  function checkFile(f) {
    var E = ExamApp.ApiError;
    f = f || {};
    var name = String(f.name == null ? "" : f.name).trim().slice(0, 150).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_");
    var ext = (name.split(".").pop() || "").toLowerCase();
    var rule = ACCEPT[f.type];
    if (!name || !rule || rule.ext.indexOf(ext) === -1) {
      throw new E("FILE_TYPE", "This file type is not allowed. Allowed: " + Object.keys(ACCEPT).map(function (k) { return ACCEPT[k].label; }).join(", ") + ".");
    }
    if (!(f.size > 0)) throw new E("FILE_EMPTY", "The file is empty.");
    if (f.size > MAX_BYTES) throw new E("FILE_TOO_LARGE", "Files must be 20 MB or smaller.");
    if (f.size > MOCK_MAX_BYTES) throw new E("FILE_TOO_LARGE", "In mock mode files must be 2 MB or smaller (browser storage limit). The live limit is 20 MB.");
    var m = /^data:([^;]+);base64,(.*)$/.exec(f.dataUrl || "");
    if (!m) throw new E("FILE_UNREADABLE", "The file could not be read. Nothing was saved.");
    var head = "";
    try { head = atob(m[2].slice(0, 16)); } catch (e) { /* bad data */ }
    if (head.indexOf(rule.magic) !== 0) throw new E("FILE_CONTENT", "The file's contents do not match its type (" + rule.label + "). Nothing was saved.");
    return { name: name, type: f.type, size: f.size, dataUrl: f.dataUrl };
  }

  /* Codes are digits only. Spaces and dashes typed by people are ignored. */
  function normalizeCode(raw) { return String(raw == null ? "" : raw).replace(/[\s-]/g, ""); }

  /* A student's personal deadline: the earlier of the closing time and
     (unlock time + time limit). */
  function personalDeadline(post, unlockedAtIso) {
    var close = Date.parse(post.closesAt);
    if (!unlockedAtIso || !(post.durationMinutes > 0)) return close;
    return Math.min(close, Date.parse(unlockedAtIso) + post.durationMinutes * 60000);
  }

  ExamApp.postedExamStore = Object.freeze({
    isMock: true,
    KEY: KEY,
    ACCEPT: ACCEPT,
    MOCK_MAX_BYTES: MOCK_MAX_BYTES,
    CODE_LENGTH: CODE_LENGTH,
    CODE_MIN: CODE_MIN,
    JOIN_MAX_FAILURES: JOIN_MAX_FAILURES,
    JOIN_WINDOW_MS: JOIN_WINDOW_MS,
    SUBMIT_GRACE_MS: SUBMIT_GRACE_MS,
    ANSWER_MODES: Object.freeze({ text: "Written answer", file: "File upload", both: "Written answer and file" }),
    load: load,
    mutate: mutate,
    putFile: putFile,
    getFile: getFile,
    removeFile: removeFile,
    reset: reset,
    checkFile: checkFile,
    normalizeCode: normalizeCode,
    personalDeadline: personalDeadline,
  });
})(window.ExamApp);
