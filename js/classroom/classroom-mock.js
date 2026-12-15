/* ==========================================================================
   ⚠ CLASSROOM MOCK ADAPTER — FRONTEND SIMULATION ONLY. NOT SECURITY.

   Simulates the Student Panel backend so the UI can be built and tested:
   class codes, joining, duplicate-enrolment checks, leaving, archiving,
   stream, people, exam eligibility, attempts (server-timed, autosaved,
   auto-submitted at timeout), result release, notifications and activity.

   • Fixed DEMO content comes from js/classroom/classroom-demo-data.js.
   • Per-student state lives in this browser's localStorage under
     CLASSROOM_KEY. It is not a database. "Reset mock data" in the dev
     panel restores the seed (every student starts in the demo class).
   • Answer keys never leave this file: question views are stripped.
     Grading only happens when a SIMULATED INSTRUCTOR releases results
     from the dev panel (ExamApp.mockClassroomTools.releaseResults).
   • Sessions and Gmail re-verification are checked through
     ExamApp.mockAuthority (js/services/mock-api.js).
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  if (ExamApp.config.mode !== "mock" || !ExamApp.mockAuthority || !ExamApp.classroom || !ExamApp.mockClassroomData) return;

  var ApiError = ExamApp.ApiError;
  var authority = ExamApp.mockAuthority;
  var C = ExamApp.classroom;
  var D = ExamApp.mockClassroomData;
  var ecfg = ExamApp.config.exams;
  var CLASSROOM_KEY = "icct-exam.classroom.mock.v2";
  var HOUR = 3600 * 1000;
  var DAY = 24 * HOUR;
  var FAILED_CODE_LIMIT = 5;
  var FAILED_CODE_WINDOW_MS = 10 * 60 * 1000;
  var MAX_TEXT = 10000, MAX_CODE = 20000;

  var CLASSES = D.classes, ROSTER = D.roster, EXAMS = D.exams, POSTS = D.posts;
  var offline = false;                      // dev-panel "simulate connection loss"
  var dropResponses = false;                // dev-panel "server processes, reply is lost"
  var IDEM_TTL_MS = 24 * 3600 * 1000, IDEM_MAX = 400;

  /* ---- helpers ---------------------------------------------------------- */

  function now() { return Date.now(); }
  function iso(t) { return new Date(t).toISOString(); }
  function anchor() { var d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); }
  function at(h) { return anchor() + h * HOUR; }
  function delay(value, fast) {
    var ms = fast ? 120 + Math.floor(Math.random() * 120) : 280 + Math.floor(Math.random() * 280);
    return new Promise(function (resolve) { setTimeout(function () { resolve(value); }, ms); });
  }
  function fail(code, message, details) { return delay().then(function () { throw new ApiError(code, message, details); }); }
  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function rid(p) { var b = new Uint8Array(6); crypto.getRandomValues(b); return p + Array.prototype.map.call(b, function (x) { return ("0" + x.toString(16)).slice(-2); }).join(""); }
  function examById(id) { return EXAMS.filter(function (e) { return e.id === id; })[0] || null; }
  function totalPoints(e) { return e.questions.reduce(function (s, q) { return s + q.points; }, 0); }

  /* ---- persisted per-student state --------------------------------------- */

  /* Optimistic concurrency on the mock store itself: every write checks that
     nobody (another tab) wrote since this request read the state; if they
     did, the request is re-run on fresh state (see guard()). A real backend
     does this with database transactions and constraints instead. */
  var memoryState = null;
  function StoreConflict() { this.storeConflict = true; }
  function blank() { return { students: {}, ops: { admissionsPaused: false, log: [] }, _rev: 0 }; }
  function readRaw() {
    try { var raw = localStorage.getItem(CLASSROOM_KEY); return raw ? JSON.parse(raw) : null; } catch (e) { return undefined; }
  }
  function load() {
    var s = readRaw();
    s = s || memoryState || blank();
    if (!s.ops) s.ops = { admissionsPaused: false, log: [] };
    if (typeof s._rev !== "number") s._rev = 0;
    return s;
  }
  function save(state) {
    var stored = readRaw();
    if (stored && typeof stored._rev === "number" && stored._rev !== state._rev) throw new StoreConflict();
    state._rev = (state._rev || 0) + 1;
    memoryState = state;
    try { localStorage.setItem(CLASSROOM_KEY, JSON.stringify(state)); } catch (e) { /* memory only */ }
    try { window.dispatchEvent(new CustomEvent("mock:changed")); } catch (e) { /* old browsers */ }
  }
  /* Run a read-modify-write on fresh state, retrying on a concurrent write. */
  function withState(fn) {
    for (var i = 0; i < 5; i++) {
      try { return fn(load()); } catch (e) { if (!e || !e.storeConflict) throw e; }
    }
    throw new ApiError("SERVER_BUSY", "The server is busy. Please try again.");
  }

  function opsLog(state, action, details) {
    state.ops.log.unshift({ at: iso(now()), action: action, actor: "simulated administrator", details: details || {} });
    if (state.ops.log.length > 100) state.ops.log.length = 100;
  }

  /* Authorized time extension for this student + exam (minutes), if any. */
  function deadlineFor(me, e) {
    var m = me.extensions && me.extensions[e.id];
    return at(e.deadlineH) + (m ? m * 60000 : 0);
  }

  /* Small stable fingerprint of a request payload (for idempotency checks). */
  function fingerprint(obj) {
    var s = JSON.stringify(obj || null), h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return String(h >>> 0) + ":" + s.length;
  }

  /* Idempotency: same key + same op + same payload → stored result. */
  function idemLookup(me, key, op, fp) {
    if (!key) return null;
    me.idem = me.idem || {};
    var r = me.idem[key];
    if (!r) return null;
    if (r.op !== op || r.fp !== fp) throw new ApiError("IDEMPOTENCY_MISMATCH", "This request key was already used for a different request.");
    return r;
  }
  function idemStore(me, key, op, fp, result) {
    if (!key) return;
    me.idem = me.idem || {};
    me.idem[key] = { op: op, fp: fp, result: clone(result), at: now() };
    var keys = Object.keys(me.idem);
    var cutoff = now() - IDEM_TTL_MS;
    keys.forEach(function (k) { if (me.idem[k].at < cutoff) delete me.idem[k]; });
    keys = Object.keys(me.idem);
    if (keys.length > IDEM_MAX) {
      keys.sort(function (a, b) { return me.idem[a].at - me.idem[b].at; })
        .slice(0, keys.length - IDEM_MAX).forEach(function (k) { delete me.idem[k]; });
    }
  }

  /* Dev-panel simulation: the operation is applied, but the reply never
     arrives (the client times out with an unknown outcome). */
  function reply(value, fast) {
    if (dropResponses) return new Promise(function () {});
    return delay(value, fast);
  }

  function log(me, type, text, link, t) {
    me.activity.unshift({ id: rid("act_"), type: type, text: text, link: link || null, at: iso(t || now()) });
    if (me.activity.length > 60) me.activity.length = 60;
  }

  /* First visit: enrol in the DEMO class and apply each exam's seed. */
  function student(state, sid) {
    var me = state.students[sid];
    if (me) return me;
    var t = now();
    var cid = D.demoClassId;
    var cls = CLASSES[cid];
    me = state.students[sid] = { enrollments: {}, failedCodes: [], attempts: {}, results: {}, notifications: [], activity: [], readIds: [], idem: {}, extensions: {} };
    var joined = at(-20 * 24 + 7);
    if (!rosterAllows(cid, sid)) return me;     // not on the demo class's masterlist
    me.enrollments[cid] = { joinedAt: iso(joined), via: "pre-enrolled (demo)", archived: false };
    log(me, "enrolled", "Enrolled in " + cls.title, { kind: "class", classId: cid }, joined);

    EXAMS.forEach(function (e) {
      var s = e.seed;
      if (!s) return;
      if (s.kind === "released") {
        var a = { id: rid("att_"), examId: e.id, startedAt: at(s.startedH), endsAt: at(s.startedH) + e.durationMinutes * 60000,
          answers: {}, flags: {}, status: "submitted", submittedAt: at(s.submittedH), reason: "manual", seeded: true };
        me.attempts[a.id] = a;
        var rel = at(-3 * 24 + 10);
        me.results[e.id] = { examId: e.id, attemptId: a.id, score: s.score, total: totalPoints(e), feedback: s.feedback, releasedAt: iso(rel), completedAt: iso(a.submittedAt) };
        log(me, "submitted", "Submitted " + e.title, { kind: "exam", examId: e.id }, a.submittedAt);
        log(me, "result", "Result released: " + e.title, { kind: "results", examId: e.id }, rel);
      } else if (s.kind === "in-progress") {
        var start = t - s.minutesAgo * 60000;
        var att = { id: rid("att_"), examId: e.id, startedAt: start, endsAt: Math.min(start + e.durationMinutes * 60000, at(e.deadlineH)),
          answers: { q1: "b", q2: true }, flags: { q2: true }, versions: { q1: 1, q2: 1 }, savedAtQ: { q1: start + 4 * 60000, q2: start + 4 * 60000 },
          revision: 2, status: "in-progress", savedAt: start + 4 * 60000 };
        me.attempts[att.id] = att;
        log(me, "started", "Started " + e.title, { kind: "exam", examId: e.id }, start);
      }
    });
    me.activity.sort(function (a, b) { return b.at.localeCompare(a.at); });
    return me;
  }

  /* Server-side timeout: any attempt past its end time is submitted with
     what was saved. Runs before every request. */
  function finalize(me, t) {
    Object.keys(me.attempts).forEach(function (k) {
      var a = me.attempts[k];
      if (a.status === "in-progress" && t >= a.endsAt) {
        a.status = "submitted";
        a.submittedAt = a.endsAt;
        a.reason = "timeout";
        var e = examById(a.examId);
        log(me, "submitted", "Automatically submitted " + (e ? e.title : "an examination") + " (time ended)", { kind: "exam", examId: a.examId }, a.endsAt);
      }
    });
  }

  var activeOps = { admissionsPaused: false };   // ops flags of the state being served

  function auth(token) {
    try {
      var s = authority.resolveSession(token);
      var state = load();
      activeOps = state.ops;
      var me = student(state, s.studentId);
      if (!me.idem) me.idem = {};
      if (!me.extensions) me.extensions = {};
      finalize(me, now());
      return { state: state, studentId: s.studentId, session: s, me: me };
    } catch (e) {
      return { error: delay().then(function () { throw e; }) };
    }
  }

  function membership(ctx, classId) {
    if (!CLASSES[classId]) throw new ApiError("CLASS_NOT_FOUND", "This class does not exist or was removed.");
    var m = ctx.me.enrollments[classId];
    if (!m) throw new ApiError("NOT_ENROLLED", "You are not enrolled in this class. Join it with the class code from your instructor.", { classId: classId });
    return m;
  }

  /* ---- exam state --------------------------------------------------------- */

  function attemptsFor(me, examId) {
    return Object.keys(me.attempts).map(function (k) { return me.attempts[k]; })
      .filter(function (a) { return a.examId === examId; })
      .sort(function (a, b) { return a.startedAt - b.startedAt; });
  }

  function examState(me, e, t) {
    var list = attemptsFor(me, e.id);
    var active = list.filter(function (a) { return a.status === "in-progress"; })[0] || null;
    var submitted = list.filter(function (a) { return a.status === "submitted"; });
    var result = me.results[e.id] || null;
    var m = me.enrollments[e.classId];
    var open = t >= at(e.availableH), closed = t > deadlineFor(me, e);
    var status;
    if (active) status = "in-progress";
    else if (!open) status = "upcoming";
    else if (result) status = "released";
    else if (!closed && list.length < e.attemptsAllowed) status = "available";
    else if (submitted.length) status = "submitted";
    else status = "expired";

    var block = null;
    if (m && m.archived) block = { code: "CLASS_ARCHIVED", message: "Restore this class to take its examinations." };
    else if (active) block = null;
    else if (!open) block = { code: "NOT_OPEN", message: "This examination opens on " + new Date(at(e.availableH)).toLocaleString() + "." };
    else if (closed) block = { code: "CLOSED", message: "The deadline has passed." };
    else if (list.length >= e.attemptsAllowed) block = { code: "NO_ATTEMPTS_LEFT", message: "You have used all " + e.attemptsAllowed + " attempt" + (e.attemptsAllowed === 1 ? "" : "s") + "." };
    else if (activeOps.admissionsPaused) block = { code: "ADMISSIONS_PAUSED", message: "New examination starts are paused by the examination office. Your time has not started. Please try again shortly." };

    return { status: status, active: active, submitted: submitted, used: list.length, result: result, block: block };
  }

  function examView(me, e, details) {
    var t = now();
    var cls = CLASSES[e.classId];
    var st = examState(me, e, t);
    var last = st.submitted[st.submitted.length - 1];
    var v = {
      id: e.id, classId: e.classId, title: e.title, type: e.type,
      subject: cls.title, subjectCode: cls.subjectCode, section: cls.section, instructor: cls.instructor.name,
      availableAt: iso(at(e.availableH)), deadline: iso(deadlineFor(me, e)),
      durationMinutes: e.durationMinutes, questionCount: e.questions.length, totalPoints: totalPoints(e),
      attemptsAllowed: e.attemptsAllowed, attemptsUsed: st.used,
      status: st.status, hasSubmission: st.submitted.length > 0,
      activeAttempt: st.active ? { id: st.active.id, startedAt: iso(st.active.startedAt), endsAt: iso(st.active.endsAt) } : null,
      lastSubmittedAt: last ? iso(last.submittedAt) : null,
      lastSubmitReason: last ? last.reason : null,
      verificationRequired: !!e.verificationRequired,
      tools: e.tools.slice(),
      result: st.result ? resultSummary(st.result) : null,
      canStart: !st.block && (st.status === "available" || st.status === "in-progress"),
      startBlock: st.block,
      archivedClass: !!(me.enrollments[e.classId] && me.enrollments[e.classId].archived),
      demo: !!cls.demo,
    };
    if (details) {
      v.instructions = e.instructions.slice();
      v.coverage = e.coverage.slice();
      v.questionTypes = e.questions.map(function (q) { return q.type; }).filter(function (x, i, a) { return a.indexOf(x) === i; });
    }
    return v;
  }

  function resultSummary(r) {
    return { score: r.score, total: r.total, percentage: Math.round((r.score / r.total) * 1000) / 10, releasedAt: r.releasedAt };
  }

  /* Question as the student sees it: NO key, no grading data. */
  function questionView(q) {
    var v = { id: q.id, type: q.type, points: q.points, prompt: clone(q.prompt) };
    if (q.options) v.options = clone(q.options);
    if (q.type === "enumeration") v.count = q.count;
    if (q.type === "problem") v.answerUnit = q.answerUnit || "";
    if (q.type === "programming") { v.language = q.language; v.starter = q.starter || ""; }
    return v;
  }

  function attemptView(e, a) {
    var cls = CLASSES[e.classId];
    return {
      id: a.id, examId: e.id, classId: e.classId, title: e.title, type: e.type,
      subject: cls.title, subjectCode: cls.subjectCode, instructor: cls.instructor.name,
      status: a.status, startedAt: iso(a.startedAt), endsAt: iso(a.endsAt), serverNow: iso(now()),
      submittedAt: a.submittedAt ? iso(a.submittedAt) : null, reason: a.reason || null,
      durationMinutes: e.durationMinutes, totalPoints: totalPoints(e),
      tools: e.tools.slice(),
      formulas: e.tools.indexOf("formulas") !== -1 ? clone(e.formulas || []) : [],
      questions: e.questions.map(questionView),
      answers: clone(a.answers), flags: clone(a.flags),
      versions: clone(a.versions || {}), revision: a.revision || 0,
      savedAt: a.savedAt ? iso(a.savedAt) : null,
      demo: !!cls.demo,
    };
  }

  function statusView(a) {
    return { attemptId: a.id, status: a.status, submittedAt: a.submittedAt ? iso(a.submittedAt) : null, reason: a.reason || null,
      endsAt: iso(a.endsAt), serverNow: iso(now()), revision: a.revision || 0 };
  }

  /* ---- answer validation (server side) ------------------------------------ */

  function validAnswer(q, v) {
    if (v === null || v === undefined || v === "") return true;   // clearing an answer
    switch (q.type) {
      case "mcq": case "image": return typeof v === "string" && q.options.some(function (o) { return o.id === v; });
      case "tf": return v === true || v === false;
      case "identification": case "equation": return typeof v === "string" && v.length <= 500;
      case "essay": return typeof v === "string" && v.length <= MAX_TEXT;
      case "programming": return typeof v === "string" && v.length <= MAX_CODE;
      case "enumeration": return Array.isArray(v) && v.length <= q.count && v.every(function (x) { return typeof x === "string" && x.length <= 200; });
      case "problem": return v && typeof v === "object" && typeof (v.final || "") === "string" && typeof (v.work || "") === "string" && (v.work || "").length <= MAX_TEXT;
      default: return false;
    }
  }

  /* Versioned write. answers: { qid: { value, baseVersion } }.
     An answer is applied only if baseVersion equals the server's current
     version for that question; otherwise it is reported as a conflict and
     the newer server copy is kept. Validation runs on the whole batch first,
     so a malformed batch changes nothing.  -> { applied: [qid], conflicts } */
  function applyVersioned(e, a, answers, flags, opts) {
    opts = opts || {};
    a.versions = a.versions || {};
    a.savedAtQ = a.savedAtQ || {};
    var byId = {};
    e.questions.forEach(function (q) { byId[q.id] = q; });
    var ids = Object.keys(answers || {});
    ids.forEach(function (qid) {
      var q = byId[qid], it = answers[qid];
      if (!q) throw new ApiError("BAD_QUESTION", "Unknown question.");
      if (!it || typeof it !== "object" || !("value" in it) || typeof it.baseVersion !== "number") {
        throw new ApiError("BAD_REQUEST", "Each answer must include its value and the version it was based on.", { questionId: qid });
      }
      if (!validAnswer(q, it.value)) throw new ApiError("BAD_ANSWER", "One answer is in an unexpected format.", { questionId: qid });
    });
    var t = now(), applied = [], conflicts = [];
    ids.forEach(function (qid) {
      var it = answers[qid], cur = a.versions[qid] || 0;
      if (it.baseVersion !== cur) {
        conflicts.push({ questionId: qid, serverValue: a.answers[qid] === undefined ? null : clone(a.answers[qid]),
          serverVersion: cur, serverSavedAt: a.savedAtQ[qid] ? iso(a.savedAtQ[qid]) : null });
        return;
      }
      if (it.value === null || it.value === "") delete a.answers[qid]; else a.answers[qid] = clone(it.value);
      a.versions[qid] = cur + 1;
      a.savedAtQ[qid] = t;
      applied.push(qid);
    });
    Object.keys(flags || {}).forEach(function (qid) {
      if (!byId[qid]) return;
      if (flags[qid]) a.flags[qid] = true; else delete a.flags[qid];
    });
    if (applied.length || Object.keys(flags || {}).length) { a.revision = (a.revision || 0) + 1; a.savedAt = t; }
    return { applied: applied, conflicts: conflicts };
  }

  /* ---- grading (only on simulated release) -------------------------------- */

  function norm(s) { return String(s || "").toLowerCase().replace(/\s+/g, " ").trim(); }
  function normEq(s) {
    return String(s || "").toLowerCase().replace(/²/g, "^2").replace(/³/g, "^3").replace(/[−–]/g, "-")
      .replace(/[\s*·×]/g, "");
  }
  function num(s) {
    var v = String(s || "").replace(/,/g, "").trim();
    var f = v.match(/^(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
    if (f) return parseFloat(f[1]) / parseFloat(f[2]);
    var n = v.match(/-?\d+(?:\.\d+)?/);
    return n ? parseFloat(n[0]) : NaN;
  }

  function gradeQuestion(q, v) {
    if (v === undefined || v === null || v === "") return 0;
    switch (q.type) {
      case "mcq": case "image": case "tf": return v === q.key ? q.points : 0;
      case "identification": return q.key.some(function (k) { return norm(k) === norm(v); }) ? q.points : 0;
      case "equation": return q.key.some(function (k) { return normEq(k) === normEq(v); }) ? q.points : 0;
      case "problem": var n = num(v.final); return !isNaN(n) && Math.abs(n - q.key.value) <= q.key.tol ? q.points : 0;
      case "enumeration":
        var used = [], hits = 0;
        (v || []).forEach(function (ans) {
          var i = q.key.findIndex(function (group, gi) { return used.indexOf(gi) === -1 && group.some(function (k) { return norm(k) === norm(ans); }); });
          if (i !== -1) { used.push(i); hits++; }
        });
        return Math.round((q.points * Math.min(hits, q.count) / q.count) * 10) / 10;
      case "essay": case "programming":   // simulated instructor marking
        var text = String(v || "").trim();
        if (!text || (q.starter && text === q.starter.trim())) return 0;
        return Math.round(q.points * (text.length > 120 ? 0.8 : 0.6) * 10) / 10;
      default: return 0;
    }
  }

  function feedbackFor(pct) {
    if (pct >= 90) return "Excellent work. Your solutions are complete and well organised.";
    if (pct >= 75) return "Good work. Review the items you missed and the instructor notes in class.";
    if (pct >= 60) return "Fair. Please attend consultation hours to go over the topics you found difficult.";
    return "Needs improvement. Review the coverage list and attend consultation before the next examination.";
  }

  /* ---- other views --------------------------------------------------------- */

  function classSummary(me, cls, m) {
    var t = now();
    var exams = EXAMS.filter(function (e) { return e.classId === cls.id; });
    var withState = exams.map(function (e) { return { e: e, s: examState(me, e, t).status }; });
    var open = withState.filter(function (x) { return x.s === "available" || x.s === "in-progress"; });
    var next = open.concat(withState.filter(function (x) { return x.s === "upcoming"; }))
      .sort(function (a, b) { return a.e.deadlineH - b.e.deadlineH; })[0];
    return {
      id: cls.id, code: cls.code, title: cls.title, subjectCode: cls.subjectCode, section: cls.section,
      description: cls.description, instructorName: cls.instructor.name,
      theme: cls.theme, glyph: cls.glyph, demo: !!cls.demo,
      archived: !!(m && m.archived), joinedAt: m ? m.joinedAt : null,
      openExamCount: open.length,
      nextExam: next ? { id: next.e.id, title: next.e.title, status: next.s,
        availableAt: iso(at(next.e.availableH)), deadline: iso(deadlineFor(me, next.e)) } : null,
    };
  }

  function classPreview(cls) {
    return {
      id: cls.id, title: cls.title, subjectCode: cls.subjectCode, section: cls.section,
      description: cls.description, instructorName: cls.instructor.name,
      theme: cls.theme, glyph: cls.glyph, demo: !!cls.demo,
      memberCount: (ROSTER[cls.id] || []).length + 1,
    };
  }

  function postView(p) {
    var cls = CLASSES[p.classId];
    return {
      id: p.id, classId: p.classId, classTitle: cls.title, subjectCode: cls.subjectCode,
      type: p.type, title: p.title, body: p.body, examId: p.examId || null,
      author: cls.instructor.name, postedAt: iso(at(p.offsetH)), demo: !!cls.demo,
    };
  }

  function byCode(code) {
    return Object.keys(CLASSES).map(function (k) { return CLASSES[k]; }).filter(function (c) { return c.code === code; })[0] || null;
  }

  function enrolledIds(me, includeArchived) {
    return Object.keys(me.enrollments).filter(function (id) {
      return CLASSES[id] && (includeArchived || !me.enrollments[id].archived);
    });
  }

  function recentFailures(me) {
    var cutoff = now() - FAILED_CODE_WINDOW_MS;
    me.failedCodes = (me.failedCodes || []).filter(function (t) { return t > cutoff; });
    return me.failedCodes;
  }

  function checkCode(ctx, raw) {
    var err = C.codeError(raw);
    if (err) return new ApiError("CODE_FORMAT", err, { field: "code" });
    var fails = recentFailures(ctx.me);
    if (fails.length >= FAILED_CODE_LIMIT) {
      var wait = Math.ceil((fails[0] + FAILED_CODE_WINDOW_MS - now()) / 60000);
      return new ApiError("JOIN_RATE_LIMITED", "Too many incorrect class codes. Try again in " + wait + " minute" + (wait === 1 ? "" : "s") + ".");
    }
    var cls = byCode(C.normalizeCode(raw));
    if (!cls) {
      fails.push(now());
      save(ctx.state);
      var left = FAILED_CODE_LIMIT - fails.length;
      return new ApiError("CLASS_NOT_FOUND", "No class uses this code. Check it with your instructor." +
        (left > 0 && left < 3 ? " " + left + " attempt" + (left === 1 ? "" : "s") + " left before a short wait." : ""), { field: "code" });
    }
    var m = ctx.me.enrollments[cls.id];
    if (m) {
      return new ApiError("ALREADY_ENROLLED", m.archived
        ? "You are already enrolled in " + cls.title + ". It is in your Archived classes."
        : "You are already enrolled in " + cls.title + ".", { classId: cls.id, archived: !!m.archived });
    }
    /* Class masterlist uploaded by the instructor: only students on it whose
       details matched the registrar's masterlist may join. */
    if (!rosterAllows(cls.id, ctx.studentId)) {
      return new ApiError("NOT_ON_CLASS_MASTERLIST", "You are not on the class masterlist for " + cls.title +
        ". Your instructor admits only students whose details match the registrar's masterlist. If you belong in this class, contact your instructor.", { field: "code" });
    }
    return cls;
  }

  function rosterAllows(classId, studentId) {
    var CM = ExamApp.centralMasterlist;
    return !CM || CM.classAllows(classId, studentId).allowed;
  }

  /* Deadline reminders are generated, not stored: open exams due within 48 h. */
  /* Notifications are examination-only, built from the exam schedule:
       exam-date    — possible (tentative) date of an upcoming exam
       special-exam — a special examination is scheduled
       f2f-lab      — the exam is held face-to-face in a computer laboratory
     Read state lives in me.readIds. Notices stored by older versions of this
     mock (enrollment, results, …) are no longer shown.                     */
  function fmtWhen(t) {
    return new Date(t).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  }

  function notificationsFor(me, studentId) {
    var t = now();
    var list = [];
    function add(id, type, title, body, e, when) {
      list.push({ id: id, type: type, title: title, body: body, link: { kind: "exam", examId: e.id },
        at: iso(Math.min(when, t)), read: me.readIds.indexOf(id) !== -1 });
    }
    /* Exams a teacher posted to this student's class (shared mock store;
       see js/shared/posted-exam-store.js). Still open ones only. */
    var PS = ExamApp.postedExamStore;
    if (PS && studentId) {
      PS.load().posts.forEach(function (p) {
        if (p.eligible.indexOf(studentId) === -1 || !rosterAllows(p.classId, studentId) || p.status === "closed" || Date.parse(p.closesAt) <= t || p.submissions[studentId]) return;
        var nid = "posted-" + p.id;
        list.push({ id: nid, type: "exam-date", title: "Exam posted: " + p.title,
          body: p.subjectCode + " · " + p.teacherName + ". Opens " + fmtWhen(Date.parse(p.opensAt)) + ", closes " + fmtWhen(Date.parse(p.closesAt)) +
            ". Enter the exam code from your instructor to answer it.",
          link: { kind: "posted", postId: p.id }, at: iso(Math.min(Date.parse(p.createdAt), t)), read: me.readIds.indexOf(nid) !== -1 });
      });
    }
    EXAMS.forEach(function (e) {
      var m = me.enrollments[e.classId];
      if (!m || m.archived) return;
      var opens = at(e.availableH);
      if (examState(me, e, t).status === "upcoming" && opens - t <= 21 * DAY) {
        add("date-" + e.id, "exam-date", "Possible exam date: " + e.title,
          "Tentatively scheduled for " + fmtWhen(opens) + ". Your instructor will confirm the final date.", e, Math.min(opens - 7 * DAY, at(-2)));
      }
      if (e.special && at(e.special.availableH) > t) {
        var sp = at(e.special.availableH);
        add("special-" + e.id, "special-exam", "Special examination: " + e.title,
          "Scheduled for " + fmtWhen(sp) + ". " + (e.special.note || ""), e, Math.min(sp - 5 * DAY, at(-20)));
      }
      if (e.delivery && e.delivery.mode === "f2f" && deadlineFor(me, e) > t) {
        add("f2f-" + e.id, "f2f-lab", "Face-to-face in the computer laboratory: " + e.title,
          "Held in person at " + e.delivery.venue + " on " + fmtWhen(opens) + ". Bring your student ID and arrive 15 minutes early.", e, Math.min(opens - 10 * DAY, at(-30)));
      }
    });
    return list.sort(function (a, b) { return b.at.localeCompare(a.at); }).map(function (n) {
      var v = clone(n);
      if (v.link && v.link.examId) { var e = examById(v.link.examId); if (e) v.link.classId = e.classId; }
      return v;
    });
  }

  /* ---- calendar --------------------------------------------------------------- */

  function calendarEvents(me, fromISO, toISO) {
    var from = fromISO ? Date.parse(fromISO) : now() - 31 * DAY;
    var to = toISO ? Date.parse(toISO) : now() + 62 * DAY;
    var out = [];
    var active = enrolledIds(me, false);
    function inRange(t) { return t >= from && t < to; }

    EXAMS.forEach(function (e) {
      if (active.indexOf(e.classId) === -1) return;
      var cls = CLASSES[e.classId];
      [["opens", e.availableH, "Opens"], ["due", e.deadlineH, "Due"]].forEach(function (p) {
        var t = at(p[1]);
        if (!inRange(t)) return;
        out.push({ id: e.id + "-" + p[0], type: "exam-" + p[0], title: p[2] + ": " + e.title, start: iso(t), end: null,
          location: cls.subjectCode + " · " + cls.section, classId: cls.id, examId: e.id, demo: !!cls.demo,
          description: e.type + " · " + e.durationMinutes + " min · " + e.questions.length + " questions" });
      });
    });

    active.forEach(function (cid) {
      var cls = CLASSES[cid];
      (cls.sessions || []).forEach(function (s, si) {
        for (var d = new Date(from); d.getTime() < to; d.setDate(d.getDate() + 1)) {
          if (d.getDay() !== s.dow) continue;
          var hm = s.start.split(":"), he = s.end.split(":");
          var st = new Date(d.getFullYear(), d.getMonth(), d.getDate(), +hm[0], +hm[1]).getTime();
          var en = new Date(d.getFullYear(), d.getMonth(), d.getDate(), +he[0], +he[1]).getTime();
          if (!inRange(st)) continue;
          out.push({ id: cid + "-s" + si + "-" + st, type: "class", title: cls.title + " — class session", start: iso(st), end: iso(en),
            location: cls.room, classId: cid, examId: null, demo: !!cls.demo, description: cls.subjectCode + " · " + cls.section + " · " + cls.instructor.name });
        }
      });
      POSTS.forEach(function (p) {
        if (p.classId !== cid || p.type === "exam") return;
        var t = at(p.offsetH);
        if (!inRange(t)) return;
        out.push({ id: "cal-" + p.id, type: "announcement", title: p.title, start: iso(t), end: null, location: cls.subjectCode,
          classId: cid, examId: null, demo: !!cls.demo, description: p.body });
      });
    });

    D.academicEvents.forEach(function (a) {
      var st = anchor() + a.startD * DAY, en = anchor() + (a.endD + 1) * DAY - 1;
      if (en < from || st >= to) return;
      out.push({ id: a.id, type: "academic", title: a.title, start: iso(st), end: iso(en), allDay: true,
        location: "College of Engineering", classId: null, examId: null, demo: true, description: a.description });
    });

    return out.sort(function (a, b) { return a.start.localeCompare(b.start); });
  }

  /* ---- adapter --------------------------------------------------------------- */

  /* Run fn(ctx) as one read-modify-write. If another tab wrote in between
     (StoreConflict), re-run on fresh state. Thrown ApiErrors become
     rejected promises. A real backend does this with a DB transaction. */
  function guard(fn) {
    return function () {
      var args = Array.prototype.slice.call(arguments);
      for (var i = 0; i < 5; i++) {
        var ctx = auth(args[0]);
        if (ctx.error) return ctx.error;
        try { return fn.apply(null, [ctx].concat(args.slice(1))); }
        catch (e) {
          if (e && e.storeConflict) continue;
          if (e instanceof ApiError) return fail(e.code, e.message, e.details);
          throw e;
        }
      }
      return fail("SERVER_BUSY", "The server is busy. Please try again.");
    };
  }

  var adapter = {
    listClasses: guard(function (ctx, opts) {
      var archived = !!(opts && opts.archived);
      var list = enrolledIds(ctx.me, true)
        .filter(function (id) { return !!ctx.me.enrollments[id].archived === archived; })
        .map(function (id) { return classSummary(ctx.me, CLASSES[id], ctx.me.enrollments[id]); })
        .sort(function (a, b) { return a.title.localeCompare(b.title); });
      save(ctx.state);
      return delay(list);
    }),

    getClass: guard(function (ctx, classId) {
      var m = membership(ctx, classId);
      var cls = CLASSES[classId];
      var view = classSummary(ctx.me, cls, m);
      view.term = cls.term; view.schedule = cls.schedule; view.room = cls.room; view.units = cls.units;
      view.instructor = clone(cls.instructor);
      view.membership = { role: "Student", joinedAt: m.joinedAt, via: m.via, archived: !!m.archived,
        canLeave: true, canArchive: true };
      save(ctx.state);
      return delay(view);
    }),

    getStream: guard(function (ctx, classId) {
      var m = membership(ctx, classId);
      var t = now();
      var cls = CLASSES[classId];
      var posts = POSTS.filter(function (p) { return p.classId === classId && at(p.offsetH) <= t; }).map(postView);
      ctx.me.activity.filter(function (a) { return a.link && (a.link.classId === classId || (a.link.examId && (examById(a.link.examId) || {}).classId === classId)); })
        .slice(0, 6).forEach(function (a) {
          posts.push({ id: a.id, classId: classId, classTitle: cls.title, subjectCode: cls.subjectCode, type: "activity",
            title: a.text, body: "", examId: a.link.examId || null, author: "Your activity", postedAt: a.at, demo: !!cls.demo });
        });
      if (!posts.some(function (p) { return p.type === "activity"; })) {
        posts.push({ id: "act-joined", classId: classId, classTitle: cls.title, subjectCode: cls.subjectCode, type: "activity",
          title: "You joined this class", body: "Enrolment: " + m.via + ".", examId: null, author: "Your activity", postedAt: m.joinedAt, demo: !!cls.demo });
      }
      posts.sort(function (a, b) { return b.postedAt.localeCompare(a.postedAt); });
      save(ctx.state);
      return delay(posts);
    }),

    getClasswork: guard(function (ctx, classId) {
      membership(ctx, classId);
      var list = EXAMS.filter(function (e) { return e.classId === classId; })
        .map(function (e) { return examView(ctx.me, e, false); })
        .sort(function (a, b) { return a.deadline.localeCompare(b.deadline); });
      save(ctx.state);
      return delay(list);
    }),

    getPeople: guard(function (ctx, classId) {
      membership(ctx, classId);
      var cls = CLASSES[classId];
      var rec = (ExamApp.mockMasterlist || []).filter(function (r) { return r.studentId === ctx.studentId; })[0];
      var you = { name: rec ? rec.lastName + ", " + rec.firstName : ctx.studentId, studentId: ctx.studentId, isYou: true };
      var others = (ROSTER[classId] || []).map(function (n) { return { name: n, isYou: false, demo: true }; })
        .sort(function (a, b) { return a.name.localeCompare(b.name); });
      return delay({
        instructors: [clone(cls.instructor)],
        students: [you].concat(others),
        total: others.length + 1,
      });
    }),

    getExam: guard(function (ctx, examId) {
      var e = examById(examId);
      if (!e) throw new ApiError("EXAM_NOT_FOUND", "This examination does not exist or was removed.");
      membership(ctx, e.classId);
      save(ctx.state);
      return delay(examView(ctx.me, e, true));
    }),

    listExams: guard(function (ctx, opts) {
      var scope = (opts && opts.scope) || "all";
      var ids = enrolledIds(ctx.me, scope !== "upcoming");
      var list = EXAMS.filter(function (e) { return ids.indexOf(e.classId) !== -1; })
        .map(function (e) { return examView(ctx.me, e, false); })
        .filter(function (v) {
          var done = v.status === "submitted" || v.status === "expired" || v.status === "released";
          if (scope === "upcoming") return !done;
          if (scope === "history") return done;
          return true;
        })
        .sort(function (a, b) { return scope === "history" ? b.deadline.localeCompare(a.deadline) : a.deadline.localeCompare(b.deadline); });
      save(ctx.state);
      return delay(list);
    }),

    listRecentPosts: guard(function (ctx, opts) {
      var limit = (opts && opts.limit) || 5;
      var ids = enrolledIds(ctx.me, false);
      var t = now();
      var list = POSTS.filter(function (p) { return ids.indexOf(p.classId) !== -1 && at(p.offsetH) <= t; })
        .map(postView).sort(function (a, b) { return b.postedAt.localeCompare(a.postedAt); }).slice(0, limit);
      save(ctx.state);
      return delay(list);
    }),

    findClassByCode: guard(function (ctx, code) {
      var res = checkCode(ctx, code);
      if (res instanceof ApiError) throw res;
      return delay(classPreview(res));
    }),

    joinClass: guard(function (ctx, code) {
      var res = checkCode(ctx, code);
      if (res instanceof ApiError) throw res;
      var m = ctx.me.enrollments[res.id] = { joinedAt: iso(now()), via: "class code " + res.code, archived: false };
      log(ctx.me, "enrolled", "Joined " + res.title + " with class code", { kind: "class", classId: res.id });
      save(ctx.state);
      return delay(classSummary(ctx.me, res, m));
    }),

    leaveClass: guard(function (ctx, classId) {
      membership(ctx, classId);
      var active = Object.keys(ctx.me.attempts).some(function (k) {
        var a = ctx.me.attempts[k]; var e = examById(a.examId);
        return a.status === "in-progress" && e && e.classId === classId;
      });
      if (active) throw new ApiError("ATTEMPT_IN_PROGRESS", "Submit your in-progress examination before leaving this class.");
      delete ctx.me.enrollments[classId];
      log(ctx.me, "left", "Left " + CLASSES[classId].title, null);
      save(ctx.state);
      return delay({ left: true, code: CLASSES[classId].code, title: CLASSES[classId].title });
    }),

    setClassArchived: guard(function (ctx, classId, archived) {
      var m = membership(ctx, classId);
      m.archived = !!archived;
      log(ctx.me, archived ? "archived" : "restored", (archived ? "Archived " : "Restored ") + CLASSES[classId].title, { kind: "class", classId: classId });
      save(ctx.state);
      return delay(classSummary(ctx.me, CLASSES[classId], m));
    }),

    /* Secure-mode warning. The demo keeps no server log; the count stays on
       the device (exam-lockdown.js). */
    reportIntegrity: guard(function () {
      return delay({ recorded: false, demo: true });
    }),

    startAttempt: guard(function (ctx, examId, opts) {
      var key = opts && opts.idempotencyKey;
      var fp = fingerprint({ examId: examId });
      var prior = idemLookup(ctx.me, key, "start", fp);
      var e = examById(examId);
      if (!e) throw new ApiError("EXAM_NOT_FOUND", "This examination does not exist or was removed.");
      membership(ctx, e.classId);
      if (prior && ctx.me.attempts[prior.result.attemptId]) {          // retried start → same attempt
        save(ctx.state);
        return reply(attemptView(e, ctx.me.attempts[prior.result.attemptId]));
      }
      var t = now();
      var st = examState(ctx.me, e, t);
      if (st.active) {                                                  // one active attempt per exam: resume
        idemStore(ctx.me, key, "start", fp, { attemptId: st.active.id });
        save(ctx.state);
        return reply(attemptView(e, st.active));
      }
      if (st.block) throw new ApiError(st.block.code, st.block.message);
      if (e.verificationRequired) {
        var r = ctx.session.reauthenticatedAt;
        if (!r || t - r > ecfg.verificationWindowSeconds * 1000) {
          throw new ApiError("STEP_UP_REQUIRED", "Confirm it's you with a code sent to your registered Gmail before this examination starts.");
        }
      }
      var a = { id: rid("att_"), examId: e.id, startedAt: t, endsAt: Math.min(t + e.durationMinutes * 60000, deadlineFor(ctx.me, e)),
        answers: {}, flags: {}, versions: {}, savedAtQ: {}, revision: 0, status: "in-progress", savedAt: null };
      ctx.me.attempts[a.id] = a;
      idemStore(ctx.me, key, "start", fp, { attemptId: a.id });
      log(ctx.me, "started", "Started " + e.title, { kind: "exam", examId: e.id });
      save(ctx.state);
      return reply(attemptView(e, a));
    }),

    getAttempt: guard(function (ctx, attemptId) {
      var a = ctx.me.attempts[attemptId];
      if (!a) throw new ApiError("ATTEMPT_NOT_FOUND", "This attempt does not exist.");
      var e = examById(a.examId);
      membership(ctx, e.classId);
      save(ctx.state);
      return delay(attemptView(e, a));
    }),

    getAttemptStatus: guard(function (ctx, attemptId) {
      if (offline) return delay(null, true).then(function () { throw new ApiError("NETWORK", "Connection lost."); });
      var a = ctx.me.attempts[attemptId];
      if (!a) throw new ApiError("ATTEMPT_NOT_FOUND", "This attempt does not exist.");
      save(ctx.state);                                                  // persists a timeout finalization
      return delay(statusView(a), true);
    }),

    saveAnswers: guard(function (ctx, attemptId, payload) {
      if (offline) return delay(null, true).then(function () { throw new ApiError("NETWORK", "Connection lost."); });
      payload = payload || {};
      var a = ctx.me.attempts[attemptId];
      if (!a) throw new ApiError("ATTEMPT_NOT_FOUND", "This attempt does not exist.");
      var e = examById(a.examId);
      var fp = fingerprint({ a: attemptId, answers: payload.answers || {}, flags: payload.flags || {} });
      var prior = idemLookup(ctx.me, payload.idempotencyKey, "save", fp);
      if (prior) {                                                      // retried save: same result, nothing re-applied
        var again = clone(prior.result);
        again.endsAt = iso(a.endsAt); again.serverNow = iso(now()); again.replayed = true;
        return reply(again, true);
      }
      if (a.status !== "in-progress") {
        save(ctx.state);
        throw new ApiError("ATTEMPT_CLOSED", a.reason === "timeout" ? "Time is up. Your saved answers were submitted." : "This attempt was already submitted.", { submittedAt: iso(a.submittedAt), reason: a.reason });
      }
      var r = applyVersioned(e, a, payload.answers, payload.flags);
      var result = { savedAt: iso(a.savedAt || now()), endsAt: iso(a.endsAt), serverNow: iso(now()), revision: a.revision || 0,
        versions: clone(a.versions), conflicts: r.conflicts, applied: r.applied };
      idemStore(ctx.me, payload.idempotencyKey, "save", fp, result);
      save(ctx.state);
      return reply(result, true);
    }),

    submitAttempt: guard(function (ctx, attemptId, payload) {
      if (offline) return delay(null, true).then(function () { throw new ApiError("NETWORK", "Connection lost."); });
      payload = payload || {};
      var t = now();
      var a = ctx.me.attempts[attemptId];
      if (!a) throw new ApiError("ATTEMPT_NOT_FOUND", "This attempt does not exist.");
      var e = examById(a.examId);
      var fp = fingerprint({ a: attemptId, answers: payload.answers || {}, flags: payload.flags || {}, reason: payload.reason || "manual" });
      var prior = idemLookup(ctx.me, payload.idempotencyKey, "submit", fp);
      if (prior) return reply(clone(prior.result));                    // retried submit: one finalization only

      var sent = Object.keys(payload.answers || {});
      var notReceived = [];
      // finalize() may have closed it at the end time; accept the final payload within the grace window.
      var lateOk = a.status === "submitted" && a.reason === "timeout" && t <= a.endsAt + ecfg.submitGraceSeconds * 1000;
      if (a.status === "in-progress" && payload.reason !== "timeout") {
        // Manual submit must not finalize over answers saved elsewhere: report conflicts first.
        var probe = sent.filter(function (q) { return payload.answers[q] && payload.answers[q].baseVersion !== ((a.versions || {})[q] || 0); });
        if (probe.length) {
          throw new ApiError("ANSWER_CONFLICT", "Some answers were changed in another tab or device. Choose which version to keep before submitting.", {
            conflicts: probe.map(function (q) { return { questionId: q, serverValue: a.answers[q] === undefined ? null : clone(a.answers[q]),
              serverVersion: (a.versions || {})[q] || 0, serverSavedAt: a.savedAtQ && a.savedAtQ[q] ? iso(a.savedAtQ[q]) : null }; }) });
        }
      }
      if (a.status === "in-progress" || lateOk) {
        var r = applyVersioned(e, a, payload.answers, payload.flags);
        notReceived = r.conflicts.map(function (c) { return c.questionId; });
        if (a.status === "in-progress") {
          a.status = "submitted";
          a.submittedAt = Math.min(t, a.endsAt);
          a.reason = payload.reason === "timeout" ? "timeout" : "manual";
          log(ctx.me, "submitted", (a.reason === "timeout" ? "Automatically submitted " : "Submitted ") + e.title, { kind: "exam", examId: e.id });
        }
      } else {
        // Already closed and outside the grace window: nothing is applied. Report
        // which sent answers differ from what the server holds.
        notReceived = sent.filter(function (q) { return JSON.stringify(payload.answers[q].value) !== JSON.stringify(a.answers[q] === undefined ? null : a.answers[q]); });
      }
      var result = { submittedAt: iso(a.submittedAt), reason: a.reason, examId: e.id, classId: e.classId, notReceived: notReceived };
      idemStore(ctx.me, payload.idempotencyKey, "submit", fp, result);
      save(ctx.state);
      return reply(result);
    }),
    listResults: guard(function (ctx) {
      var released = [], pending = [];
      EXAMS.forEach(function (e) {
        var m = ctx.me.enrollments[e.classId];
        var r = ctx.me.results[e.id];
        var cls = CLASSES[e.classId];
        var base = { examId: e.id, classId: e.classId, title: e.title, type: e.type, subject: cls.title, subjectCode: cls.subjectCode,
          instructor: cls.instructor.name, demo: !!cls.demo, classAvailable: !!m };
        if (r) {
          var s = resultSummary(r);
          released.push(Object.assign(base, { score: r.score, total: r.total, percentage: s.percentage, gradingStatus: "Released",
            completedAt: r.completedAt, releasedAt: r.releasedAt, feedback: r.feedback }));
        } else {
          var sub = attemptsFor(ctx.me, e.id).filter(function (a) { return a.status === "submitted"; });
          if (sub.length) pending.push(Object.assign(base, { gradingStatus: "Awaiting release", submittedAt: iso(sub[sub.length - 1].submittedAt), attempts: sub.length }));
        }
      });
      released.sort(function (a, b) { return b.completedAt.localeCompare(a.completedAt); });
      save(ctx.state);
      return delay({ released: released, pending: pending });
    }),

    listNotifications: guard(function (ctx) {
      save(ctx.state);
      return delay(notificationsFor(ctx.me, ctx.studentId));
    }),

    markNotificationsRead: guard(function (ctx, ids) {
      var all = notificationsFor(ctx.me, ctx.studentId);
      all.forEach(function (n) {
        if (ids !== "all" && (ids || []).indexOf(n.id) === -1) return;
        if (ctx.me.readIds.indexOf(n.id) === -1) ctx.me.readIds.push(n.id);
      });
      save(ctx.state);
      var unread = notificationsFor(ctx.me, ctx.studentId).filter(function (n) { return !n.read; }).length;
      return delay({ unread: unread }, true);
    }),

    listActivity: guard(function (ctx, opts) {
      save(ctx.state);
      return delay(clone(ctx.me.activity.slice(0, (opts && opts.limit) || 10)));
    }),
  };

  C.registerAdapter("mock", adapter);

  /* ---- Mock-only tools (dev panel + calendar hook; never part of the API) */

  ExamApp.mockClassroomTools = Object.freeze({
    demoCodes: function () {
      return Object.keys(CLASSES).map(function (k) { return { code: CLASSES[k].code, title: CLASSES[k].title }; });
    },
    calendarEvents: function (studentId, fromISO, toISO) {
      return withState(function (state) {
        activeOps = state.ops;
        var me = student(state, studentId);
        finalize(me, now());
        save(state);
        return calendarEvents(me, fromISO, toISO);
      });
    },
    /* Submitted attempts not yet released, across all students in this browser. */
    pendingRelease: function () {
      var state = load(), out = [];
      Object.keys(state.students).forEach(function (sid) {
        var me = state.students[sid];
        finalize(me, now());
        EXAMS.forEach(function (e) {
          if (me.results[e.id]) return;
          var sub = attemptsFor(me, e.id).filter(function (a) { return a.status === "submitted"; });
          if (sub.length) out.push({ studentId: sid, examId: e.id, title: e.title });
        });
      });
      return out;
    },
    /* SIMULATED INSTRUCTOR: grade submitted attempts (best attempt) and
       release the results. Grading uses the keys in the demo data. */
    releaseResults: function () {
      return withState(function (state) {
        var count = 0;
        Object.keys(state.students).forEach(function (sid) {
          var me = state.students[sid];
          finalize(me, now());
          EXAMS.forEach(function (e) {
            if (me.results[e.id]) return;
            var sub = attemptsFor(me, e.id).filter(function (a) { return a.status === "submitted"; });
            if (!sub.length) return;
            var best = null;
            sub.forEach(function (a) {
              var score = e.questions.reduce(function (s, q) { return s + gradeQuestion(q, a.answers[q.id]); }, 0);
              score = Math.round(score * 10) / 10;
              if (!best || score > best.score) best = { a: a, score: score };
            });
            var total = totalPoints(e);
            var pct = (best.score / total) * 100;
            var t = now();
            me.results[e.id] = { examId: e.id, attemptId: best.a.id, score: best.score, total: total, feedback: feedbackFor(pct),
              releasedAt: iso(t), completedAt: iso(best.a.submittedAt) };
            log(me, "result", "Result released: " + e.title, { kind: "results", examId: e.id }, t);
            count++;
          });
        });
        if (count) opsLog(state, "results-released", { count: count });
        save(state);
        return count;
      });
    },

    /* ---- operations (simulated examination office) ---------------------- */

    /* Stop NEW attempts; running attempts continue and can still save/submit. */
    setAdmissionsPaused: function (paused, reason) {
      return withState(function (state) {
        state.ops.admissionsPaused = !!paused;
        opsLog(state, paused ? "admissions-paused" : "admissions-resumed", { reason: reason || "" });
        save(state);
        return state.ops.admissionsPaused;
      });
    },
    isAdmissionsPaused: function () { return !!load().ops.admissionsPaused; },
    /* Authorized extension: adds minutes to the exam deadline for every
       enrolled student in this browser and to any running attempt's end time.
       Recorded in the incident log. */
    extendTime: function (examId, minutes, reason) {
      var e = examById(examId);
      minutes = Math.round(Number(minutes));
      if (!e || !(minutes > 0 && minutes <= 240)) throw new Error("Choose an examination and 1–240 minutes.");
      if (!String(reason || "").trim()) throw new Error("A reason is required for the incident record.");
      return withState(function (state) {
        var affected = 0;
        Object.keys(state.students).forEach(function (sid) {
          var me = state.students[sid];
          if (!me.enrollments[e.classId]) return;
          me.extensions = me.extensions || {};
          me.extensions[e.id] = (me.extensions[e.id] || 0) + minutes;
          attemptsFor(me, e.id).forEach(function (a) {
            if (a.status === "in-progress") { a.endsAt += minutes * 60000; a.revision = (a.revision || 0) + 1; }
          });
          affected++;
        });
        opsLog(state, "time-extended", { examId: e.id, minutes: minutes, students: affected, reason: String(reason).trim() });
        save(state);
        return affected;
      });
    },
    incidentLog: function () { return clone(load().ops.log || []); },
    examList: function () { return EXAMS.map(function (e) { return { id: e.id, title: e.title }; }); },

    setOffline: function (v) { offline = !!v; try { window.dispatchEvent(new CustomEvent("mock:changed")); } catch (e) { /* ignore */ } },
    isOffline: function () { return offline; },
    setDropResponses: function (v) { dropResponses = !!v; try { window.dispatchEvent(new CustomEvent("mock:changed")); } catch (e) { /* ignore */ } },
    isDropResponses: function () { return dropResponses; },
    reset: function () {
      memoryState = null;
      offline = false;
      dropResponses = false;
      try { localStorage.removeItem(CLASSROOM_KEY); localStorage.removeItem("icct-exam.classroom.mock.v1"); } catch (e) { /* ignore */ }
      save(blank());
    },  });
})(window.ExamApp);
