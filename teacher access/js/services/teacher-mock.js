/* ==========================================================================
   ⚠ TEACHER PORTAL MOCK ADAPTER (core) — FRONTEND SIMULATION ONLY. NOT SECURITY.

   Simulates what the teacher backend will do so the portal can be built
   and tested: sessions, RBAC + subject-based
   authorization, idempotent and versioned writes, and every figure computed
   from the signed-in teacher's authorized records only.

   Files (load in this order; the last one registers the adapter):
     teacher-mock.js            core: state, sign-in, guard, dashboard, subjects
     teacher-mock-academic.js   classes, schedules, announcements, students
     teacher-mock-exams.js      examinations, exam codes, uploads
     teacher-mock-grading.js    submissions, grades, reports
     teacher-mock-support.js    appeals, notifications, activity + registration

   • State lives in THIS browser's localStorage under MOCK_KEY. It is not a
     database. It is separate from the Student Portal mock stores.
   • Seeded demo teachers use the MOCK INBOX. Other active teachers use the
     Supabase identifier-auth flow to verify their real Gmail code. Their
     academic class data comes from the live RPC adapter; unmigrated teacher
     operations fail closed instead of using this mock store.
   • Writes run under a cross-tab lock (navigator.locks) so two tabs cannot
     both pass a conflict check and save — the live backend must do the same
     with database transactions.
   • Anything in a browser can be read or changed by its user, so none of
     these checks protect real data. The live backend must enforce the same
     rules (see js/permissions/policy.js) on the server.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  if (ExamApp.config.mode !== "mock" || !ExamApp.mockTeacherData) return;

  var ApiError = ExamApp.ApiError;
  var policy = ExamApp.teacherPolicy;
  var cfg = ExamApp.config;
  var tcfg = ExamApp.teacherConfig;
  var SEED = ExamApp.mockTeacherData;
  var MOCK_KEY = "icct-exam.teacher-mock.v2";
  var FILE_PREFIX = "icct-exam.teacher-mock.file.";
  var FLAGS_KEY = "icct-exam.teacher-mock.flags";   // sessionStorage: outage / failing uploads
  var HOUR = 36e5, DAY = 24 * HOUR;
  var SESSION_TTL_MS = 8 * HOUR;
  var SIGNIN_TTL_MS = 10 * 60 * 1000;
  var SIGNIN_LIMIT = 5;                 // sign-in starts per Employee ID …
  var SIGNIN_WINDOW_MS = 15 * 60 * 1000; // … per 15 minutes
  var liveChallenges = Object.create(null);
  var LIVE_CHALLENGE_PREFIX = "live_";

  /* ---- helpers ------------------------------------------------------------ */

  function now() { return Date.now(); }
  function iso(t) { return new Date(t).toISOString(); }
  function anchor() { var d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); }
  function at(h) { return anchor() + h * HOUR; }
  function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }

  function delay(value) {
    var ms = 200 + Math.floor(Math.random() * 260);
    return new Promise(function (resolve) { setTimeout(function () { resolve(value); }, ms); });
  }
  function fail(code, message, details) {
    return delay().then(function () { throw new ApiError(code, message, details); });
  }
  function err(code, message, details) { return new ApiError(code, message, details); }

  /* CSPRNG — the live backend must also use a cryptographic generator. */
  function randomId(len, alphabet) {
    alphabet = alphabet || "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    var out = "";
    var limit = 256 - (256 % alphabet.length);    // no modulo bias
    while (out.length < len) {
      var bytes = new Uint8Array(len * 2);
      crypto.getRandomValues(bytes);
      for (var i = 0; i < bytes.length && out.length < len; i++) if (bytes[i] < limit) out += alphabet[bytes[i] % alphabet.length];
    }
    return out;
  }

  /* Deterministic PRNG for repeatable seed data only (never for codes). */
  function prng(seedText) {
    var h = 1779033703 ^ seedText.length;
    for (var i = 0; i < seedText.length; i++) { h = Math.imul(h ^ seedText.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
    return function () {
      h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909);
      var t = (h ^= h >>> 16) >>> 0;
      return t / 4294967296;
    };
  }

  function maskEmail(email) {
    if (!email) return null;
    var p = email.split("@");
    return p[0].slice(0, 2) + "•••••@" + p[1];
  }

  function str(v, max) { return String(v == null ? "" : v).trim().slice(0, max || 2000); }

  function flags() { try { return JSON.parse(sessionStorage.getItem(FLAGS_KEY) || "{}"); } catch (e) { return {}; } }
  function setFlag(k, v) {
    var f = flags(); if (v) f[k] = true; else delete f[k];
    try { sessionStorage.setItem(FLAGS_KEY, JSON.stringify(f)); } catch (e) { /* ignore */ }
  }
  function isOutage() { return !!flags().outage; }

  /* ---- questions: grading helpers (shared with grading module) ----------- */

  function norm(s) { return String(s == null ? "" : s).toLowerCase().replace(/\s+/g, " ").trim(); }

  /* Points earned for an objective item, or null when a person must grade it. */
  function autoGrade(q, ans) {
    if (q.type === "essay") return null;
    if (q.type === "math") return autoGradeMath(q, ans);
    if (ans == null || ans === "") return 0;
    if (q.type === "mcq") return ans === q.answer ? q.points : 0;
    if (q.type === "tf") return ans === q.answer ? q.points : 0;
    if (q.type === "identification") return (q.answer || []).some(function (a) { return norm(a) === norm(ans); }) ? q.points : 0;
    if (q.type === "enumeration") {
      var key = (q.answer && q.answer.items) || [], need = (q.answer && q.answer.count) || key.length || 1;
      var used = {}, hits = 0;
      (Array.isArray(ans) ? ans : []).forEach(function (a) {
        key.forEach(function (variants, i) {
          if (!used[i] && variants.some(function (v) { return norm(v) === norm(a); })) { used[i] = true; hits++; }
        });
      });
      return Math.round(Math.min(hits, need) / need * q.points * 100) / 100;
    }
    return 0;
  }

  /* Math solution questions. Only "final answer only" grading is ever scored
     automatically, and only when the checker is confident; solution-based
     grading (manual, partial) always waits for the teacher, even when the
     final answer is right. null = a person must grade it. */
  function autoGradeMath(q, ans) {
    if (q.grading !== "final") return null;
    var check = ExamApp.mathCheck;
    if (!check || !ans || !ans.final) return null;
    var r = check.checkFinal(ans.final, q.answer || {});
    if (r.status === "correct") return q.points;
    if (r.status === "incorrect" || r.status === "blank") return 0;
    return null; /* "review": the teacher decides */
  }

  function allQuestions(exam) {
    var out = [];
    (exam.sections || []).forEach(function (s) { (s.questions || []).forEach(function (q) { out.push(q); }); });
    return out;
  }
  function totalPoints(exam) { return allQuestions(exam).reduce(function (s, q) { return s + (+q.points || 0); }, 0); }

  /* ---- seed --------------------------------------------------------------- */

  function blockText(blocks) {
    return (blocks || []).filter(function (b) { return b.t === "text" || b.t === "code"; }).map(function (b) { return b.v; }).join(" ").trim() || "(see figure)";
  }

  /* Mirror a student demo exam (js/classroom/classroom-demo-data.js) into the
     teacher's five question formats. Types the teacher builder does not
     author (problem, equation, image, programming) are mapped to the
     closest one. */
  function demoQuestion(q) {
    var base = { id: q.id, prompt: blockText(q.prompt), points: q.points };
    switch (q.type) {
      case "mcq": case "image":
        return Object.assign(base, { type: "mcq", options: q.options.map(function (o) { return { id: o.id, label: o.label }; }), answer: q.key });
      case "tf": return Object.assign(base, { type: "tf", answer: q.key });
      case "identification": case "equation": return Object.assign(base, { type: "identification", answer: q.key.slice() });
      case "problem": return Object.assign(base, { type: "identification", answer: [String(Math.round(q.key.value * 1000) / 1000)] });
      case "enumeration": return Object.assign(base, { type: "enumeration", answer: { count: q.count, items: q.key } });
      default: return Object.assign(base, { type: "essay", answer: null, guide: "Graded by the instructor." });
    }
  }

  function fromDemoExams() {
    var D = ExamApp.mockClassroomData;
    if (!D) return [];
    return D.exams.map(function (e) {
      var qs = e.questions.map(demoQuestion);
      return {
        id: e.id, classId: D.demoClassId, title: e.title, type: e.type,
        examType: "mixed", status: "published", requiresApproval: tcfg.exams.approvalTypes.indexOf(e.type) !== -1,
        instructions: (e.instructions || []).join("\n"),
        availableAt: iso(at(e.availableH)), deadline: iso(at(e.deadlineH)),
        durationMinutes: e.durationMinutes, attemptsAllowed: e.attemptsAllowed,
        settings: { shuffleQuestions: false, shuffleChoices: false, tools: (e.tools || []).slice() },
        sections: [{ id: "sec-1", title: "Part I", questions: qs }],
        updatedAt: iso(at(e.availableH - 48)), demoShared: true, version: 1,
        resultsReleased: e.seed && e.seed.kind === "released",
        history: [{ at: iso(at(e.availableH - 48)), status: "published", by: "You", note: "Published (seed)." }],
      };
    });
  }

  var TOPIC = {
    "cls-emech-ce3a": ["resultant of concurrent forces", "moment of a force", "equilibrium of a particle", "free-body diagrams", "couples"],
    "cls-engmath-ce2b": ["the power rule", "related rates", "definite integrals", "substitution", "area under a curve"],
    "cls-engmath-ce1c": ["limits", "continuity", "derivatives", "integrals", "applications"],
    "cls-ee301-ee4b": ["phasors", "impedance", "real and reactive power", "power factor", "three-phase loads"],
    "cls-engmath-me1a": ["one-sided limits", "limits at infinity", "continuity", "squeeze theorem", "removable discontinuities"],
  };

  /* Sample questions for a seeded exam (fictional, clearly labelled). */
  function genQuestions(e) {
    var n = e.questionCount, total = e.totalPoints;
    var topics = TOPIC[e.classId] || ["the course topic"];
    var cycle = e.examType === "mixed" ? ["mcq", "tf", "identification", "enumeration", "essay"] : [e.examType];
    var per = Math.max(1, Math.floor(total / n)), qs = [];
    for (var i = 0; i < n; i++) {
      var type = cycle[i % cycle.length], topic = topics[i % topics.length], id = "q" + (i + 1);
      var pts = i === n - 1 ? Math.max(1, total - per * (n - 1)) : per;
      var q = { id: id, type: type, points: pts, prompt: "Sample item " + (i + 1) + " on " + topic + "." };
      if (type === "mcq") { q.prompt = "Which statement about " + topic + " is correct? (sample)"; q.options = [{ id: "a", label: "Statement A" }, { id: "b", label: "Statement B" }, { id: "c", label: "Statement C" }, { id: "d", label: "Statement D" }]; q.answer = "b"; }
      if (type === "tf") { q.prompt = "True or false: this sample statement about " + topic + " holds."; q.answer = true; }
      if (type === "identification") { q.prompt = "Name the term used for " + topic + " in this sample item."; q.answer = ["sample answer"]; }
      if (type === "enumeration") { q.prompt = "List two key ideas of " + topic + " (sample)."; q.answer = { count: 2, items: [["idea one"], ["idea two"], ["idea three"]] }; }
      if (type === "essay") { q.prompt = "Explain " + topic + " with an engineering example (sample)."; q.answer = null; q.guide = "Look for a correct definition and a relevant example."; }
      qs.push(q);
    }
    /* The returned exam is missing keys on purpose (see its review note). */
    if (e.id === "exm-t-ce2b-quiz2") { [3, 6].forEach(function (k) { if (qs[k] && qs[k].type !== "essay") { qs[k].answer = qs[k].type === "enumeration" ? { count: 2, items: [] } : qs[k].type === "identification" ? [] : null; } }); }
    return [{ id: "sec-1", title: "Part I", questions: qs }];
  }

  /* Simulated submissions for exams that students have already opened. */
  function seedSubmissions(s) {
    var subs = [];
    s.exams.forEach(function (e) {
      if (e.status !== "published" || Date.parse(e.availableAt) > now()) return;
      var released = !!e.resultsReleased, closed = Date.parse(e.deadline) < now();
      var qs = allQuestions(e);
      s.enrollments.filter(function (x) { return x.classId === e.classId && x.status === "enrolled"; }).forEach(function (en) {
        var r = prng(e.id + en.studentNo);
        if (r() > (closed ? 0.92 : 0.6)) return;               // missing / not yet submitted
        var answers = {}, auto = {};
        qs.forEach(function (q) {
          var right = r() < 0.72, a;
          if (q.type === "mcq") a = right ? q.answer : (q.options.filter(function (o) { return o.id !== q.answer; })[0] || {}).id;
          else if (q.type === "tf") a = right ? q.answer : !q.answer;
          else if (q.type === "identification") a = right && q.answer && q.answer[0] ? q.answer[0] : "not sure";
          else if (q.type === "enumeration") a = right && q.answer ? q.answer.items.slice(0, q.answer.count).map(function (v) { return v[0]; }) : ["guess"];
          else a = "Sample essay answer written for the mock (fictional). The student explains the concept and gives one example.";
          answers[q.id] = a;
          auto[q.id] = autoGrade(q, a);
        });
        var hasEssay = qs.some(function (q) { return q.type === "essay"; });
        var manual = {};
        var status = hasEssay ? "needs-grading" : "ready";
        if (released || (closed && r() < 0.5 && hasEssay)) {
          qs.forEach(function (q) { if (q.type === "essay") manual[q.id] = Math.round(q.points * (0.5 + r() * 0.5)); });
          status = released ? "final" : "draft";
        }
        var sub = Date.parse(e.availableAt) + Math.floor(r() * Math.max(1, Math.min(now(), Date.parse(e.deadline)) - Date.parse(e.availableAt)));
        subs.push({ id: "sub-" + e.id + "-" + en.studentNo, examId: e.id, studentNo: en.studentNo, attemptNo: 1,
          submittedAt: iso(sub), answers: answers, auto: auto, manual: manual,
          feedback: released ? "Good work overall. Review the items you missed." : "",
          status: status, released: released, version: 1,
          history: [{ at: iso(sub), by: "System", action: "submitted", detail: "Attempt submitted; objective items graded automatically." }]
            .concat(released ? [{ at: iso(sub + DAY), by: "You", action: "finalized", detail: "Grades finalized and released." }] : []) });
      });
    });
    return subs;
  }

  function seed() {
    var s = {
      version: 2,
      seededAnchor: anchor(),
      teachers: {}, subjects: {}, classes: {}, students: {},
      assignments: [], enrollments: [], schedules: [], exams: [], submissions: [],
      codes: [], uploads: [], announcements: [], notifications: [], activity: [], appeals: [],
      challenges: {}, signIns: {}, sessions: {}, signInLog: {}, inbox: [], idem: {}, joinLog: {},
    };
    SEED.teachers.forEach(function (t) { s.teachers[t.employeeId] = clone(t); });
    SEED.subjects.forEach(function (x) { s.subjects[x.id] = clone(x); });
    SEED.classes.forEach(function (c) { var x = clone(c); x.version = 1; x.createdAt = iso(at(-40 * 24)); s.classes[c.id] = x; });
    SEED.assignments.forEach(function (a) {
      s.assignments.push({ teacherId: a.teacherId, subjectId: a.subjectId, assignedBy: a.assignedBy, assignedAt: iso(at(a.assignedH)) });
    });
    Object.keys(SEED.roster).forEach(function (classId) {
      SEED.roster[classId].forEach(function (r) {
        var parts = r[1].split(", ");
        var gmail = (parts[1] + "." + parts[0]).toLowerCase().replace(/[^a-z.]/g, "") + ".mock@gmail.com";
        if (!s.students[r[0]]) {
          s.students[r[0]] = { studentNo: r[0], fullName: parts[1] + " " + parts[0], gmail: gmail,
            section: s.classes[classId].section, program: r[2], yearLevel: r[3],
            phone: "+63917" + r[0].replace(/\D/g, "").slice(-7) };   // fictional; shown only with viewStudentContact
        }
        s.enrollments.push({ classId: classId, studentNo: r[0], status: r[4] });
      });
    });
    SEED.schedules.forEach(function (x) { var c = clone(x); c.status = "active"; c.version = 1; c.instructions = ""; c.teacherId = s.classes[x.classId].teacherId; s.schedules.push(c); });
    s.exams = fromDemoExams().concat(SEED.exams.map(function (e) {
      var x = clone(e);
      x.availableAt = iso(at(e.availableH)); x.deadline = iso(at(e.deadlineH));
      x.updatedAt = iso(at(e.updatedH));
      if (e.submittedH != null) x.submittedAt = iso(at(e.submittedH));
      if (e.decidedH != null) x.decidedAt = iso(at(e.decidedH));
      x.sections = genQuestions(e);
      x.instructions = "Answer all items.\nThe timer starts when you begin and does not stop.";
      x.settings = { shuffleQuestions: true, shuffleChoices: true, tools: [] };
      x.history = [{ at: x.updatedAt, status: x.status, by: "You", note: "Seeded record." }];
      if (x.reviewNote) x.history.push({ at: x.decidedAt, status: "returned", by: "Department (simulated)", note: x.reviewNote });
      ["availableH", "deadlineH", "updatedH", "submittedH", "decidedH", "questionCount", "totalPoints"].forEach(function (k) { delete x[k]; });
      x.version = 1;
      return x;
    }));
    s.submissions = seedSubmissions(s);
    s.announcements = SEED.announcements.map(function (a) {
      var x = clone(a); x.publishAt = a.publishH == null ? null : iso(at(a.publishH)); delete x.publishH;
      x.attachments = a.id === "ann-003" ? [{ name: "prelim-reviewer.pdf", size: 182344 }] : [];
      x.reads = a.status === "published" ? Math.round(s.enrollments.filter(function (e) { return e.classId === a.classId && e.status === "enrolled"; }).length * 0.7) : 0;
      x.version = 1; x.createdAt = iso(at((a.publishH || -2) - 2)); x.updatedAt = x.createdAt;
      return x;
    });
    s.notifications = SEED.notifications.map(function (n, i) {
      var x = clone(n); x.id = "tn-" + (i + 1); x.at = iso(at(n.atH)); delete x.atH; return x;
    });
    s.activity = SEED.activity.map(function (a, i) {
      var x = clone(a); x.id = "act-" + (i + 1); x.at = iso(at(a.atH)); delete x.atH; return x;
    });
    s.appeals = (SEED.appeals || []).map(function (a) {
      var x = clone(a); x.submittedAt = iso(at(a.submittedH)); x.updatedAt = iso(at(a.updatedH));
      x.history = a.history.map(function (h) { return { at: iso(at(h.atH)), status: h.status, by: h.by, note: h.note }; });
      delete x.submittedH; delete x.updatedH; return x;
    });
    /* One active joining code for the shared demo midterm. */
    s.codes.push({ id: "code-seed-1", examId: "exm-em-midterm", code: randomId(tcfg.examCodes.length), status: "active",
      expiresAt: iso(at(3 * 24 + 17)), singleUse: false, maxUses: null, uses: [], createdAt: iso(at(-6)), createdBy: "T-2026-0001" });
    return s;
  }

  /* MOCK ONLY: keep the demo current. When the browser opens the mock on a
     later day, every stored time moves forward by the same amount so
     "upcoming" items stay upcoming. A real backend never does this. */
  var TIME_FIELDS = ["availableAt", "deadline", "updatedAt", "submittedAt", "decidedAt", "publishAt", "at", "assignedAt", "createdAt", "expiresAt", "uploadedAt"];
  function shiftRecord(r, delta) {
    TIME_FIELDS.forEach(function (k) { if (typeof r[k] === "string") r[k] = iso(Date.parse(r[k]) + delta); });
    if (r.history) r.history.forEach(function (h) { if (h.at) h.at = iso(Date.parse(h.at) + delta); });
    if (r.uses) r.uses.forEach(function (u) { if (u.at) u.at = iso(Date.parse(u.at) + delta); });
  }
  function shiftTimes(state) {
    var delta = anchor() - (state.seededAnchor || anchor());
    if (!delta) return;
    ["assignments", "exams", "announcements", "notifications", "activity", "submissions", "codes", "uploads", "appeals"].forEach(function (list) {
      (state[list] || []).forEach(function (r) { shiftRecord(r, delta); });
    });
    Object.keys(state.classes).forEach(function (k) { shiftRecord(state.classes[k], delta); });
    state.seededAnchor = anchor();
  }

  var memoryState = null;

  function load() {
    var state = null;
    try { var raw = localStorage.getItem(MOCK_KEY); if (raw) state = JSON.parse(raw); } catch (e) { /* storage blocked */ }
    if (!state) state = memoryState ? clone(memoryState) : seed();
    shiftTimes(state);
    tick(state);
    return state;
  }

  function save(state) {
    delete state._dirtyTick;
    try { localStorage.setItem(MOCK_KEY, JSON.stringify(state)); }
    catch (e) {
      throw err("STORAGE_FULL", "The mock store in this browser is full. Nothing was saved. Remove uploaded files or reset the mock data.");
    }
    memoryState = state;
    try { window.dispatchEvent(new CustomEvent("mock:changed")); } catch (e2) { /* old browsers */ }
  }

  /* Time-driven server work, applied on every read (no polling needed). */
  var tickHooks = [];
  function tick(state) {
    tickHooks.forEach(function (fn) { if (fn(state)) state._dirtyTick = true; });
  }

  /* ---- audit log + notifications --------------------------------------------- */

  /* Append-only: no adapter method edits or deletes audit entries. */
  function audit(state, actor, action, target, result) {
    state.activity.unshift({ id: "act-" + randomId(10), actor: actor, action: action, target: String(target), result: result || "success", at: iso(now()) });
    if (state.activity.length > 1500) state.activity.length = 1500;
  }

  function notify(state, teacherId, n) {
    state.notifications.unshift(Object.assign({ id: "tn-" + randomId(10), teacherId: teacherId, priority: "normal", read: false, at: iso(now()) }, n));
    if (state.notifications.length > 400) state.notifications.length = 400;
  }

  /* ---- OTP challenges (same rules as the student mock; shared config) ----- */

  function issueChallenge(state, destination, payload) {
    var t = now();
    var ch = {
      id: "totp_" + randomId(16), purpose: "teacher-sign-in", destination: destination,
      code: randomId(cfg.otp.length, "0123456789"),
      createdAt: t, expiresAt: t + cfg.otp.ttlSeconds * 1000,
      resendAvailableAt: t + cfg.otp.resendCooldownSeconds * 1000,
      resendsLeft: cfg.otp.maxResends, attemptsLeft: cfg.otp.maxAttempts,
      status: "active", payload: payload || {},
    };
    state.challenges[ch.id] = ch;
    deliver(state, ch);
    return ch;
  }

  function deliver(state, ch) {
    state.inbox.unshift({ to: ch.destination, code: ch.code, purpose: ch.purpose, sentAt: iso(now()) });
    state.inbox = state.inbox.slice(0, 12);
  }

  function challengeView(ch) {
    return {
      challengeId: ch.id, purpose: ch.purpose, maskedDestination: maskEmail(ch.destination),
      length: cfg.otp.length, expiresAt: ch.expiresAt, resendAvailableAt: ch.resendAvailableAt,
      resendsLeft: ch.resendsLeft, attemptsLeft: ch.attemptsLeft,
    };
  }

  /* ---- authorization ------------------------------------------------------------ */

  /* Cross-tab exclusive section for writes (navigator.locks where supported). */
  function exclusive(fn) {
    if (typeof navigator !== "undefined" && navigator.locks && navigator.locks.request) {
      return navigator.locks.request("icct-exam.teacher-mock.write", function () { return fn(); });
    }
    return Promise.resolve().then(fn);
  }

  /* Steps 1–2: identity from the token, then an active account.
     opts.write → runs under the cross-tab lock and saves on success. */
  function guard(fn, opts) {
    opts = opts || {};
    return function (token) {
      var rest = Array.prototype.slice.call(arguments, 1);
      if (isOutage()) return fail("SERVICE_UNAVAILABLE", "The examination server is temporarily unavailable. Nothing was changed; your work on this page is kept — try again shortly.");
      var run = function () {
        var state = load();
        var s = token && state.sessions[token];
        if (!s || now() > s.expiresAt) throw err("SESSION_INVALID", "Your session has ended. Please sign in again.");
        var teacher = syncTeacher(state, s.teacherId);
        if (state._teacherSynced) { delete state._teacherSynced; save(state); }
        if (!teacher || teacher.status !== "active") {
          delete state.sessions[token];
          save(state);
          throw err("ACCOUNT_INACTIVE", "This teacher account is not active. Contact the registrar.");
        }
        var ctx = { state: state, teacher: teacher, me: teacher.employeeId };
        var result;
        try { result = fn.apply(null, [ctx].concat(rest)); }
        catch (e) {
          /* A refused write keeps ONLY its audit entry (the method sets
             _keepAudit before throwing and has changed nothing else). */
          if (state._keepAudit) { delete state._keepAudit; save(state); }
          throw e;
        }
        delete state._keepAudit;
        if (opts.write || ctx.dirty || state._dirtyTick) { delete state._dirtyTick; save(state); }
        return result;
      };
      var p = opts.write ? exclusive(run) : Promise.resolve().then(run);
      return p.then(function (v) { return delay(v); }, function (e) {
        if (e instanceof ApiError) return fail(e.code, e.message, e.details);
        throw e;
      });
    };
  }

  function notFound(what) { return err("NOT_FOUND", (what || "That record") + " was not found, or you are not assigned to it."); }

  /* Step 3: official subject assignment. */
  function assignedSubjectIds(ctx) {
    return ctx.state.assignments.filter(function (a) { return a.teacherId === ctx.me; }).map(function (a) { return a.subjectId; });
  }
  function requireSubject(ctx, subjectId) {
    if (typeof subjectId !== "string" || assignedSubjectIds(ctx).indexOf(subjectId) === -1 || !ctx.state.subjects[subjectId]) throw notFound("That subject");
    return ctx.state.subjects[subjectId];
  }

  /* Step 4: class ownership AND a current assignment for its subject. */
  function ownClasses(ctx, opts) {
    var subs = assignedSubjectIds(ctx);
    return Object.keys(ctx.state.classes).map(function (k) { return ctx.state.classes[k]; }).filter(function (c) {
      return c.teacherId === ctx.me && subs.indexOf(c.subjectId) !== -1 && ((opts && opts.archived) || c.status !== "archived");
    });
  }
  function ownClassIds(ctx, opts) { return ownClasses(ctx, opts).map(function (c) { return c.id; }); }
  function requireClass(ctx, classId, opts) {
    var c = typeof classId === "string" && ctx.state.classes[classId];
    if (!c || ownClassIds(ctx, { archived: true }).indexOf(classId) === -1) throw notFound("That class");
    if (opts && opts.active && c.status === "archived") throw err("CLASS_ARCHIVED", "This class is archived. Restore it before making changes.");
    return c;
  }

  /* Step 6: resource-level access (exam / upload / submission → its class). */
  function requireExam(ctx, examId) {
    var e = typeof examId === "string" && ctx.state.exams.filter(function (x) { return x.id === examId; })[0];
    if (!e || ownClassIds(ctx, { archived: true }).indexOf(e.classId) === -1) throw notFound("That examination");
    return e;
  }

  /* Step 5: institutional permission for the action (FORBIDDEN, not NOT_FOUND). */
  function authorize(ctx, action, target) {
    if (!policy.can(profileView(ctx.state, ctx.teacher), action)) {
      audit(ctx.state, ctx.me, action, target || "—", "denied: missing permission");
      ctx.dirty = true;
      save(ctx.state);
      throw err("FORBIDDEN", "Your account does not have permission for this action. You can request it through the Appeal Center.");
    }
  }

  /* Optimistic concurrency. */
  function checkVersion(rec, baseVersion, view) {
    if (baseVersion != null && +baseVersion !== rec.version) {
      throw err("VERSION_CONFLICT", "This record was changed somewhere else (another tab or device) after you opened it. Your changes were not saved.",
        { current: view ? view(rec) : null, currentVersion: rec.version });
    }
  }

  /* Idempotency: a repeated key returns the first result instead of acting twice. */
  function idem(ctx, key, method, fn) {
    if (!key) return fn();
    var k = ctx.me + ":" + key;
    var hit = ctx.state.idem[k];
    if (hit) {
      if (hit.method !== method) throw err("IDEMPOTENCY_MISMATCH", "This request key was already used for a different operation.");
      return clone(hit.result);
    }
    var result = fn();
    ctx.state.idem[k] = { method: method, result: clone(result), at: now() };
    var keys = Object.keys(ctx.state.idem);
    if (keys.length > 300) keys.sort(function (a, b) { return ctx.state.idem[a].at - ctx.state.idem[b].at; }).slice(0, keys.length - 300).forEach(function (x) { delete ctx.state.idem[x]; });
    return result;
  }

  /* ---- views ------------------------------------------------------------------ */

  function profileView(state, t) {
    return {
      employeeId: t.employeeId, fullName: t.fullName, title: t.title, department: t.department,
      email: t.email, maskedEmail: maskEmail(t.email), role: policy.ROLE, status: t.status,
      permissions: clone(t.permissions || {}),
      academicYear: cfg.academicTerm.academicYear, semester: cfg.academicTerm.semester,
    };
  }

  function classLabel(state, c) {
    var sub = c && state.subjects[c.subjectId];
    return c ? (sub ? sub.code : "") + " · " + c.section : "";
  }

  var DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  function fmt12(hm) { var p = hm.split(":"), h = +p[0]; return (h % 12 || 12) + ":" + p[1] + (h < 12 ? " AM" : " PM"); }
  function scheduleText(s) { return s.days.map(function (d) { return DAY_SHORT[d]; }).join(" & ") + " · " + fmt12(s.start) + "–" + fmt12(s.end); }

  function examView(state, e) {
    var c = state.classes[e.classId];
    var sub = c && state.subjects[c.subjectId];
    var qs = allQuestions(e);
    return {
      id: e.id, title: e.title, type: e.type, examType: e.examType, status: e.status, requiresApproval: !!e.requiresApproval,
      classId: e.classId, section: c ? c.section : "", subjectId: c ? c.subjectId : "", subjectCode: sub ? sub.code : "",
      availableAt: e.availableAt, deadline: e.deadline, durationMinutes: e.durationMinutes, attemptsAllowed: e.attemptsAllowed,
      questionCount: qs.length, totalPoints: totalPoints(e), submittedAt: e.submittedAt || null,
      decidedAt: e.decidedAt || null, reviewNote: e.reviewNote || null, updatedAt: e.updatedAt, version: e.version,
      resultsReleased: !!e.resultsReleased, demoShared: !!e.demoShared, classArchived: c ? c.status === "archived" : false,
      /* Quiz vs formal examination: derived from the type, never sent by the page. */
      kind: examKind(e.type), practice: tcfg.exams.practiceTypes.indexOf(e.type) !== -1,
      codeRequired: examKind(e.type) === "formal" && !!e.codeRequired,
    };
  }

  function examKind(type) { return tcfg.exams.quizTypes.indexOf(type) !== -1 ? "quiz" : "formal"; }

  /* Next meeting times of the given schedules within `days`. */
  function upcomingMeetings(state, list, days) {
    var out = [];
    var start = anchor();
    for (var d = 0; d <= days; d++) {
      var day = new Date(start + d * DAY);
      list.forEach(function (s) {
        if (s.status !== "active" || s.days.indexOf(day.getDay()) === -1) return;
        var hm = s.start.split(":"), he = s.end.split(":");
        var t0 = new Date(day.getFullYear(), day.getMonth(), day.getDate(), +hm[0], +hm[1]).getTime();
        var t1 = new Date(day.getFullYear(), day.getMonth(), day.getDate(), +he[0], +he[1]).getTime();
        if (t1 <= now()) return;
        var c = state.classes[s.classId];
        out.push({ scheduleId: s.id, classId: s.classId, classLabel: classLabel(state, c),
          subjectTitle: state.subjects[c.subjectId].title, start: iso(t0), end: iso(t1), mode: s.mode, location: s.location });
      });
    }
    return out.sort(function (a, b) { return a.start.localeCompare(b.start); });
  }

  var ACTION_LABEL = {
    "auth.sign-in": "Signed in", "auth.sign-out": "Signed out",
    "class.create": "Created class", "class.update": "Updated class", "class.archive": "Archived class", "class.restore": "Restored class",
    "schedule.create": "Created schedule", "schedule.update": "Updated schedule", "schedule.cancel": "Cancelled schedule",
    "exam.create": "Created examination", "exam.edit": "Edited examination", "exam.duplicate": "Duplicated examination",
    "exam.submit": "Submitted for approval", "exam.publish": "Published examination", "exam.archive": "Archived examination",
    "exam.code.generate": "Generated exam code", "exam.code.reveal": "Viewed exam code", "exam.code.revoke": "Revoked exam code",
    "exam.code.activate": "Activated exam code", "exam.code.deactivate": "Deactivated exam code",
    "upload.create": "Uploaded document", "upload.replace": "Replaced document", "upload.remove": "Removed document", "upload.download": "Downloaded document",
    "announcement.create": "Saved announcement", "announcement.update": "Edited announcement", "announcement.publish": "Published announcement",
    "announcement.pin": "Pinned announcement", "announcement.archive": "Archived announcement", "announcement.delete": "Deleted draft announcement",
    "student.view": "Viewed student record",
    "grade.edit": "Saved grading draft", "grade.finalize": "Finalized grade", "grade.release": "Released results",
    "report.view": "Viewed report", "appeal.submit": "Submitted appeal", "appeal.respond": "Answered appeal",
  };

  /* ---- adapter (core methods) ---------------------------------------------------- */

  /* The registrar's TEACHER MASTERLIST (shared mock store, managed in the
     Super Admin portal) is the source of truth for who is a teacher:
     • a teacher on it with status "active" can sign in, even without an
       account here yet — one is created on first sign-in with no subject
       assignments and the default (least) permissions;
     • name, title, department, Gmail and status follow the masterlist, so
       a teacher set inactive there is signed out on the next request.
     Teachers not on the masterlist keep their local mock account. */
  var DEFAULT_PERMISSIONS = { createClass: false, archiveClass: false, publishWithoutApproval: false, releaseResults: false,
    generateExamCodes: true, uploadFiles: true, viewStudentContact: false };

  function syncTeacher(state, id) {
    var CM = ExamApp.centralMasterlist;
    var rec = CM && CM.findTeacher ? CM.findTeacher(id) : null;
    if (!rec) return state.teachers[id] || null;
    var t = state.teachers[id], before = JSON.stringify(t || null);
    if (!t) {
      if (rec.status !== "active") return null;
      t = state.teachers[id] = { employeeId: id, permissions: clone(DEFAULT_PERMISSIONS), createdFrom: "central-teacher-masterlist" };
    }
    t.fullName = CM.teacherFullName(rec);
    t.title = rec.title;
    t.department = rec.department;
    t.email = rec.email;
    t.status = rec.status === "active" ? "active" : "inactive";
    t.employmentStatus = rec.status;
    return JSON.stringify(t) !== before ? (state._teacherSynced = true, t) : t;
  }

  var adapter = {
    startSignIn: function (employeeId) {
      if (isOutage()) return fail("SERVICE_UNAVAILABLE", "The examination server is temporarily unavailable. Try again shortly.");
      var id = String(employeeId || "").replace(/\s/g, "").toUpperCase();
      if (!tcfg.employeeIdPattern.test(id)) return fail("VALIDATION", tcfg.employeeIdFormatMessage);
      var state = load();
      var t = now();
      var log = (state.signInLog[id] || []).filter(function (x) { return t - x < SIGNIN_WINDOW_MS; });
      if (log.length >= SIGNIN_LIMIT) return fail("RATE_LIMITED", "Too many sign-in attempts for this Employee ID. Wait 15 minutes and try again.");
      log.push(t);
      state.signInLog[id] = log;
      var teacher = syncTeacher(state, id);
      delete state._teacherSynced;
      if (!teacher || teacher.status !== "active") {
        save(state);
        if (!ExamApp.teacherIdentityAuth) {
          return fail("SERVICE_UNAVAILABLE", "Teacher email sign-in is not configured. Open the app at http://localhost:8080 and try again.");
        }
        return ExamApp.teacherIdentityAuth.start(id).then(function (challenge) {
          Object.keys(liveChallenges).forEach(function (key) { delete liveChallenges[key]; });
          var challengeId = LIVE_CHALLENGE_PREFIX + challenge.challengeId;
          liveChallenges[challengeId] = id;
          challenge = Object.assign({}, challenge, { challengeId: challengeId });
          return { signInId: challengeId, employeeId: id, maskedEmail: challenge.maskedDestination, challenge: challenge };
        });
      }
      var ch = issueChallenge(state, teacher.email, { employeeId: id });
      var signInId = "tsi_" + randomId(16);
      state.signIns[signInId] = { employeeId: id, challengeId: ch.id, expiresAt: t + SIGNIN_TTL_MS };
      ch.payload.signInId = signInId;
      save(state);
      return delay({ signInId: signInId, employeeId: id, maskedEmail: maskEmail(teacher.email), challenge: challengeView(ch) });
    },

    verifyOtp: function (challengeId, code) {
      if (isOutage()) return fail("SERVICE_UNAVAILABLE", "The examination server is temporarily unavailable. Try again shortly.");
      if (typeof challengeId === "string" && challengeId.indexOf(LIVE_CHALLENGE_PREFIX) === 0) {
        var expectedId = liveChallenges[challengeId];
        if (!expectedId) return fail("OTP_NOT_FOUND", "This code request was not found. Please start again.");
        return ExamApp.teacherIdentityAuth.verify(challengeId.slice(LIVE_CHALLENGE_PREFIX.length), code).then(function (verified) {
          var id = String(verified.externalId || "").replace(/\s/g, "").toUpperCase();
          if (verified.portal !== "teacher" || id !== expectedId || !tcfg.employeeIdPattern.test(id)) {
            throw err("BAD_RESPONSE", "The verified account did not match this Employee ID. Start sign-in again.");
          }
          var state = load();
          var teacher = syncTeacher(state, id);
          delete state._teacherSynced;
          if (!teacher) {
            teacher = state.teachers[id] || {
              employeeId: id,
              permissions: clone(DEFAULT_PERMISSIONS),
              createdFrom: "verified-supabase-identity",
            };
            state.teachers[id] = teacher;
          }
          teacher.fullName = verified.displayName || teacher.fullName || id;
          teacher.email = verified.maskedEmail || teacher.email || "";
          teacher.title = teacher.title || verified.attributes.title || "";
          teacher.department = teacher.department || verified.attributes.department || "";
          teacher.status = "active";
          teacher.employmentStatus = "active";
          if (!teacher.permissions) teacher.permissions = clone(DEFAULT_PERMISSIONS);

          var token = "tsess_" + randomId(32);
          var signedAt = now();
          state.sessions[token] = { teacherId: id, issuedAt: signedAt, expiresAt: signedAt + SESSION_TTL_MS };
          audit(state, id, "auth.sign-in", "Teacher Portal", "success");
          save(state);
          delete liveChallenges[challengeId];
          return delay({ purpose: "teacher-sign-in", session: {
            token: token, employeeId: id, maskedEmail: verified.maskedEmail || maskEmail(teacher.email),
            issuedAt: iso(signedAt), expiresAt: iso(signedAt + SESSION_TTL_MS),
            identityUserId: verified.authUserId, identitySession: verified.session,
            identityProfile: {
              employeeId: id,
              fullName: verified.displayName || id,
              title: typeof verified.attributes.title === "string" ? verified.attributes.title : "",
              department: typeof verified.attributes.department === "string" ? verified.attributes.department : "",
              maskedEmail: verified.maskedEmail || maskEmail(teacher.email),
              role: "teacher",
              status: "active",
              permissions: {},
              academicYear: cfg.academicTerm.academicYear,
              semester: cfg.academicTerm.semester,
            },
          } });
        });
      }
      var state = load();
      var ch = state.challenges[challengeId];
      if (!ch) return fail("OTP_NOT_FOUND", "This code request was not found. Please start again.");
      if (ch.status === "verified") return fail("OTP_ALREADY_USED", "This code has already been used.");
      if (ch.status === "locked") return fail("OTP_LOCKED", "Too many incorrect attempts. Please start again.");
      if (now() > ch.expiresAt) { ch.status = "expired"; save(state); return fail("OTP_EXPIRED", "This code has expired. Request a new one."); }
      if (String(code) !== ch.code) {
        ch.attemptsLeft -= 1;
        if (ch.attemptsLeft <= 0) {
          ch.status = "locked";
          audit(state, ch.payload.employeeId, "auth.sign-in", "Teacher Portal", "denied: code locked");
          save(state);
          return fail("OTP_LOCKED", "Too many incorrect attempts. Please start again.", { attemptsLeft: 0 });
        }
        save(state);
        return fail("OTP_INVALID", "Incorrect code.", { attemptsLeft: ch.attemptsLeft });
      }
      var si = state.signIns[ch.payload.signInId];
      var teacher = si && syncTeacher(state, si.employeeId);
      delete state._teacherSynced;
      if (!si || now() > si.expiresAt || !teacher || teacher.status !== "active") {
        return fail("SIGNIN_EXPIRED", "This sign-in attempt expired. Please start again.");
      }
      ch.status = "verified";
      delete state.signIns[ch.payload.signInId];
      var token = "tsess_" + randomId(32);
      var t = now();
      state.sessions[token] = { teacherId: teacher.employeeId, issuedAt: t, expiresAt: t + SESSION_TTL_MS };
      audit(state, teacher.employeeId, "auth.sign-in", "Teacher Portal", "success");
      save(state);
      if (ExamApp.centralMasterlist && ExamApp.centralMasterlist.recordTeacherSignIn) {
        try { ExamApp.centralMasterlist.recordTeacherSignIn(teacher.employeeId); } catch (e) { /* bookkeeping only */ }
      }
      return delay({ purpose: "teacher-sign-in", session: {
        token: token, employeeId: teacher.employeeId, maskedEmail: maskEmail(teacher.email),
        issuedAt: iso(t), expiresAt: iso(t + SESSION_TTL_MS),
      } });
    },

    resendOtp: function (challengeId) {
      if (typeof challengeId === "string" && challengeId.indexOf(LIVE_CHALLENGE_PREFIX) === 0) {
        if (!liveChallenges[challengeId]) return fail("OTP_NOT_FOUND", "This code request was not found. Please start again.");
        return ExamApp.teacherIdentityAuth.resend(challengeId.slice(LIVE_CHALLENGE_PREFIX.length)).then(function (challenge) {
          challenge.challengeId = challengeId;
          return challenge;
        });
      }
      var state = load();
      var ch = state.challenges[challengeId];
      if (!ch) return fail("OTP_NOT_FOUND", "This code request was not found. Please start again.");
      if (ch.status === "locked") return fail("OTP_LOCKED", "Too many incorrect attempts. Please start again.");
      if (ch.status === "verified") return fail("OTP_ALREADY_USED", "This code has already been used.");
      if (ch.resendsLeft <= 0) return fail("RESEND_LIMIT", "No more codes can be sent for this sign-in. Please start again.");
      if (now() < ch.resendAvailableAt) return fail("RESEND_COOLDOWN", "Please wait before requesting another code.", { resendAvailableAt: ch.resendAvailableAt });
      var t = now();
      ch.code = randomId(cfg.otp.length, "0123456789");
      ch.status = "active";
      ch.expiresAt = t + cfg.otp.ttlSeconds * 1000;
      ch.resendAvailableAt = t + cfg.otp.resendCooldownSeconds * 1000;
      ch.resendsLeft -= 1;
      ch.attemptsLeft = cfg.otp.maxAttempts;
      deliver(state, ch);
      save(state);
      return delay(challengeView(ch));
    },

    getProfile: guard(function (ctx) {
      return profileView(ctx.state, ctx.teacher);
    }),

    endSession: function (token) {
      var state = load();
      var s = state.sessions[token];
      if (s) { audit(state, s.teacherId, "auth.sign-out", "Teacher Portal", "success"); delete state.sessions[token]; save(state); }
      return delay({ ended: true });
    },

    listSubjects: guard(function (ctx) {
      var st = ctx.state;
      var list = st.assignments.filter(function (a) { return a.teacherId === ctx.me; }).map(function (a) {
        var sub = st.subjects[a.subjectId];
        var cls = ownClasses(ctx).filter(function (c) { return c.subjectId === sub.id; });
        var students = {};
        st.enrollments.forEach(function (e) { if (e.status === "enrolled" && cls.some(function (c) { return c.id === e.classId; })) students[e.studentNo] = 1; });
        return { id: sub.id, code: sub.code, title: sub.title, units: sub.units, description: sub.description,
          academicYear: cfg.academicTerm.academicYear, semester: cfg.academicTerm.semester,
          classCount: cls.length, studentCount: Object.keys(students).length, sections: cls.map(function (c) { return c.section; }),
          assignedBy: a.assignedBy, assignedAt: a.assignedAt };
      });
      return list.sort(function (a, b) { return a.code.localeCompare(b.code); });
    }),

    getSubject: guard(function (ctx, subjectId) {
      var sub = requireSubject(ctx, subjectId);
      var st = ctx.state;
      var a = st.assignments.filter(function (x) { return x.teacherId === ctx.me && x.subjectId === subjectId; })[0];
      var classes = ownClasses(ctx, { archived: true }).filter(function (c) { return c.subjectId === subjectId; });
      var ids = classes.map(function (c) { return c.id; });
      return {
        subject: { id: sub.id, code: sub.code, title: sub.title, units: sub.units, description: sub.description,
          academicYear: cfg.academicTerm.academicYear, semester: cfg.academicTerm.semester, assignedBy: a.assignedBy, assignedAt: a.assignedAt },
        classes: classes.map(function (c) { return H.classSummary(ctx, c); }),
        schedules: st.schedules.filter(function (s) { return ids.indexOf(s.classId) !== -1 && s.status === "active"; })
          .map(function (s) { return { id: s.id, classId: s.classId, section: st.classes[s.classId].section, text: scheduleText(s), mode: s.mode, location: s.location }; }),
        exams: st.exams.filter(function (e) { return ids.indexOf(e.classId) !== -1; }).map(function (e) { return examView(st, e); })
          .sort(function (x, y) { return y.availableAt.localeCompare(x.availableAt); }),
        announcementCount: st.announcements.filter(function (x) { return ids.indexOf(x.classId) !== -1 && x.status !== "archived"; }).length,
      };
    }),

    getDashboard: guard(function (ctx, opts) {
      authorize(ctx, "dashboard.view");
      var st = ctx.state;
      var subjectId = opts && opts.subjectId ? opts.subjectId : null;
      if (subjectId) requireSubject(ctx, subjectId);      // a forged ID answers NOT_FOUND
      var win = tcfg.dashboard;
      var t = now();

      var classes = ownClasses(ctx).filter(function (c) { return !subjectId || c.subjectId === subjectId; });
      var classIds = classes.map(function (c) { return c.id; });
      var inScope = function (r) { return classIds.indexOf(r.classId) !== -1; };

      var students = {};
      st.enrollments.forEach(function (e) { if (inScope(e) && e.status === "enrolled") students[e.studentNo] = true; });

      var exams = st.exams.filter(inScope);
      var upcoming = exams.filter(function (e) {
        var a = Date.parse(e.availableAt);
        return ["pending", "approved", "published"].indexOf(e.status) !== -1 && a > t && a - t <= win.upcomingExamDays * DAY;
      }).sort(function (a, b) { return a.availableAt.localeCompare(b.availableAt); });
      var approvals = exams.filter(function (e) { return e.status === "pending" || e.status === "returned"; })
        .sort(function (a, b) { return (b.decidedAt || b.submittedAt || "").localeCompare(a.decidedAt || a.submittedAt || ""); });

      var anns = st.announcements.filter(function (a) { return inScope(a) && a.status !== "archived"; })
        .sort(function (a, b) { return (b.publishAt || "9").localeCompare(a.publishAt || "9"); });

      var notes = st.notifications.filter(function (n) {
        if (n.teacherId !== ctx.me) return false;
        if (subjectId && n.classId && !inScope(n)) return false;
        if (subjectId && n.examId) { var ex = st.exams.filter(function (e) { return e.id === n.examId; })[0]; if (!ex || !inScope(ex)) return false; }
        return !n.read || n.priority === "high";
      }).sort(function (a, b) { return b.at.localeCompare(a.at); });

      var acts = st.activity.filter(function (a) { return a.actor === ctx.me; });

      return {
        subjectId: subjectId,
        generatedAt: iso(t),
        stats: {
          subjects: subjectId ? 1 : assignedSubjectIds(ctx).length,
          activeClasses: classes.length,
          students: Object.keys(students).length,
          upcomingExams: upcoming.length,
          pendingApprovals: approvals.filter(function (e) { return e.status === "pending"; }).length,
        },
        upcomingExams: upcoming.slice(0, win.listLimit).map(function (e) { return examView(st, e); }),
        approvals: approvals.slice(0, win.listLimit).map(function (e) { return examView(st, e); }),
        announcements: anns.slice(0, win.listLimit).map(function (a) {
          return { id: a.id, title: a.title, status: a.status, pinned: !!a.pinned, publishAt: a.publishAt,
            classLabel: classLabel(st, st.classes[a.classId]) };
        }),
        schedule: upcomingMeetings(st, st.schedules.filter(inScope), win.scheduleDays).slice(0, win.listLimit + 1),
        notifications: notes.slice(0, win.listLimit).map(H.notificationView),
        activity: acts.slice(0, 6).map(H.activityView),
      };
    }),

    getUnreadCount: guard(function (ctx) {
      return { unread: ctx.state.notifications.filter(function (x) { return x.teacherId === ctx.me && !x.read; }).length };
    }),
  };

  /* Shared with the module files (mock-internal; not an API). */
  var H = {
    ApiError: ApiError, policy: policy, tcfg: tcfg, cfg: cfg,
    HOUR: HOUR, DAY: DAY, FILE_PREFIX: FILE_PREFIX,
    now: now, iso: iso, at: at, anchor: anchor, clone: clone, str: str, err: err, notFound: notFound,
    randomId: randomId, maskEmail: maskEmail, flags: flags, setFlag: setFlag,
    load: load, save: save, tickHooks: tickHooks,
    audit: audit, notify: notify, guard: guard, idem: idem, checkVersion: checkVersion, authorize: authorize,
    assignedSubjectIds: assignedSubjectIds, requireSubject: requireSubject, ownClasses: ownClasses, ownClassIds: ownClassIds,
    requireClass: requireClass, requireExam: requireExam,
    profileView: profileView, classLabel: classLabel, examView: examView, scheduleText: scheduleText, fmt12: fmt12,
    upcomingMeetings: upcomingMeetings, allQuestions: allQuestions, totalPoints: totalPoints, autoGrade: autoGrade, norm: norm,
    examKind: examKind, ACTION_LABEL: ACTION_LABEL,
    reset: function () {
      memoryState = null;
      try {
        Object.keys(localStorage).forEach(function (k) { if (k === MOCK_KEY || k.indexOf(FILE_PREFIX) === 0) localStorage.removeItem(k); });
      } catch (e) { /* ignore */ }
    },
  };
  /* Filled in by later files; used above lazily. */
  H.classSummary = null;
  H.notificationView = function (n) {
    return { id: n.id, type: n.type, priority: n.priority, title: n.title, body: n.body, at: n.at, read: !!n.read,
      examId: n.examId || null, classId: n.classId || null, appealRef: n.appealRef || null };
  };
  H.activityView = function (a) {
    return { id: a.id, action: a.action, label: ACTION_LABEL[a.action] || a.action, target: a.target, result: a.result, at: a.at };
  };

  ExamApp._teacherMock = { adapter: adapter, H: H };
})(window.ExamApp);
