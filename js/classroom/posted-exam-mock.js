/* ==========================================================================
   ⚠ POSTED EXAMS — Student mock adapter. FRONTEND SIMULATION ONLY.

   Reads the posts a teacher made in the Teacher Portal mock from the shared
   mock store (js/shared/posted-exam-store.js) in this same browser. The
   student is identified from the session token through the auth mock
   (ExamApp.mockAuthority) — never from anything the page sends.
   The rules below are what the live server must enforce; here they run in
   the browser and can be bypassed, so nothing here is secure.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var S = ExamApp.postedExamStore;
  var ApiError = ExamApp.ApiError;
  if (!S || !ExamApp.postedExams) return;

  var TEXT_MAX = 20000;

  function now() { return Date.now(); }
  function iso(t) { return new Date(t).toISOString(); }
  function delay(v) { return new Promise(function (r) { setTimeout(function () { r(v); }, 160 + Math.random() * 180); }); }
  function fail(code, message, details) { return delay().then(function () { throw new ApiError(code, message, details); }); }

  /* Session → student. Errors become rejected promises. */
  function guard(fn) {
    return function (token) {
      var rest = Array.prototype.slice.call(arguments, 1);
      var sid;
      try { sid = ExamApp.mockAuthority.resolveSession(token).studentId; }
      catch (e) { return fail(e.code || "SESSION_INVALID", e.message || "Your session has ended. Please sign in again."); }
      try { return delay(fn.apply(null, [sid].concat(rest))); }
      catch (e2) {
        if (e2 instanceof ApiError) return fail(e2.code, e2.message, e2.details);
        throw e2;
      }
    };
  }

  function statusFor(p, sid, t) {
    var s = p.submissions[sid];
    if (s) return s.gradedAt ? "graded" : "submitted";
    var closed = p.status === "closed" || t >= Date.parse(p.closesAt);
    var u = p.unlocks[sid];
    if (u) return !closed && t <= S.personalDeadline(p, u.at) ? "unlocked" : "missed";
    if (closed) return "missed";
    return t < Date.parse(p.opensAt) ? "upcoming" : "locked";
  }

  /* What a student may see. Instructions and the file only after unlocking;
     the code never. */
  function view(p, sid, full) {
    var t = now(), status = statusFor(p, sid, t), u = p.unlocks[sid], s = p.submissions[sid];
    var v = {
      id: p.id, title: p.title, type: p.type, subjectCode: p.subjectCode, subjectTitle: p.subjectTitle,
      classLabel: p.classLabel, teacherName: p.teacherName,
      opensAt: p.opensAt, closesAt: p.closesAt, durationMinutes: p.durationMinutes,
      answerMode: p.answerMode, answerModeLabel: S.ANSWER_MODES[p.answerMode], maxScore: p.maxScore,
      status: status, statusLabel: ExamApp.postedExams.STATUS[status].label,
      unlockedAt: u ? u.at : null,
      deadline: u ? iso(S.personalDeadline(p, u.at)) : null,
      serverNow: iso(t),
      submittedAt: s ? s.at : null, late: !!(s && s.late),
      score: s && s.gradedAt ? s.score : null, feedback: s && s.gradedAt ? s.feedback || "" : null, gradedAt: s ? s.gradedAt || null : null,
    };
    if (full && u) {
      v.instructions = p.instructions;
      v.file = p.file ? { name: p.file.name, type: p.file.type, size: p.file.size } : null;
      v.answer = s ? { text: s.text || "", file: s.file ? { name: s.file.name, type: s.file.type, size: s.file.size } : null } : null;
    }
    return v;
  }

  /* On the roster when the exam was posted AND (if the instructor uploaded a
     class masterlist) still on it with a matching, enrolled record. */
  function eligible(p, sid) {
    if (p.eligible.indexOf(sid) === -1) return false;
    var CM = ExamApp.centralMasterlist;
    return !CM || CM.classAllows(p.classId, sid).allowed;
  }

  function findEligible(posts, postId, sid) {
    var p = typeof postId === "string" && posts.filter(function (x) { return x.id === postId; })[0];
    if (!p || !eligible(p, sid)) throw new ApiError("NOT_FOUND", "This exam was not found, or it was not posted to your class.");
    return p;
  }

  var A = {
    listPostedExams: guard(function (sid) {
      var order = { unlocked: 0, locked: 1, upcoming: 2, submitted: 3, graded: 4, missed: 5 };
      return S.load().posts.filter(function (p) { return eligible(p, sid); })
        .map(function (p) { return view(p, sid, false); })
        .sort(function (a, b) { return order[a.status] - order[b.status] || a.closesAt.localeCompare(b.closesAt); });
    }),

    redeemExamCode: guard(function (sid, raw) {
      var code = S.normalizeCode(raw);
      if (!/^\d{6,12}$/.test(code)) throw new ApiError("VALIDATION", "Exam codes are 6 to 12 digits long, numbers only.");
      var t = now();
      var outcome = S.mutate(function (s) {
        var log = (s.joinFails[sid] || []).filter(function (x) { return t - x < S.JOIN_WINDOW_MS; });
        s.joinFails[sid] = log;
        if (log.length >= S.JOIN_MAX_FAILURES) {
          return { error: ["RATE_LIMITED", "Too many incorrect codes. Wait " + Math.round(S.JOIN_WINDOW_MS / 60000) + " minutes, then try again.", { retryAt: iso(log[0] + S.JOIN_WINDOW_MS) }] };
        }
        var p = s.posts.filter(function (x) { return x.code === code && x.status !== "closed"; })[0];
        /* Same answer for "no such code" and "not your class" (no probing). */
        if (!p || !eligible(p, sid)) {
          log.push(t);
          var left = Math.max(0, S.JOIN_MAX_FAILURES - log.length);
          return { error: ["INVALID_CODE", "That code is not valid for your account. Check it with your instructor." + (left ? " " + left + " attempt" + (left === 1 ? "" : "s") + " left." : ""), { attemptsLeft: left }] };
        }
        if (p.unlocks[sid]) return { post: p };                                // already unlocked: idempotent
        if (t < Date.parse(p.opensAt)) return { error: ["EXAM_NOT_OPEN", "This exam opens on " + new Date(p.opensAt).toLocaleString() + ". Enter the code again then.", { opensAt: p.opensAt }] };
        if (t >= Date.parse(p.closesAt)) return { error: ["EXAM_CLOSED", "This exam has closed."] };
        p.unlocks[sid] = { at: iso(t) };
        s.joinFails[sid] = [];
        return { post: p };
      });
      if (outcome.error) throw new ApiError(outcome.error[0], outcome.error[1], outcome.error[2]);
      return view(outcome.post, sid, true);
    }),

    getPostedExam: guard(function (sid, postId) {
      var p = findEligible(S.load().posts, postId, sid);
      if (!p.unlocks[sid]) throw new ApiError("LOCKED", "Enter the exam code from your instructor to open this exam.", { summary: view(p, sid, false) });
      return view(p, sid, true);
    }),

    getPostedExamFile: guard(function (sid, postId) {
      var p = findEligible(S.load().posts, postId, sid);
      if (!p.unlocks[sid]) throw new ApiError("LOCKED", "Enter the exam code from your instructor to open this exam.");
      var data = p.file && S.getFile(p.file.id);
      if (!data) throw new ApiError("FILE_MISSING", "The exam file is not available in this browser.");
      return { name: p.file.name, type: p.file.type, dataUrl: data };
    }),

    submitPostedExam: guard(function (sid, postId, input) {
      input = input || {};
      var key = input.idempotencyKey ? String(input.idempotencyKey).slice(0, 100) : null;
      var p0 = findEligible(S.load().posts, postId, sid);
      var prior = p0.submissions[sid];
      if (prior && key && prior.idemKey === key) return view(p0, sid, true);  // retry of the same submit
      if (prior) throw new ApiError("ALREADY_SUBMITTED", "You already submitted this exam. Only one submission is allowed.");
      if (!p0.unlocks[sid]) throw new ApiError("LOCKED", "Enter the exam code first.");

      var text = String(input.text == null ? "" : input.text).replace(/\r\n/g, "\n").trim();
      if (text.length > TEXT_MAX) throw new ApiError("VALIDATION", "Your written answer is too long (" + TEXT_MAX + " characters at most).");
      if (p0.answerMode === "file") text = "";
      var hasFile = !!input.file && p0.answerMode !== "text";
      if (p0.answerMode === "text" && !text) throw new ApiError("VALIDATION", "Write your answer before submitting.");
      if (p0.answerMode === "file" && !hasFile) throw new ApiError("VALIDATION", "Attach your answer file before submitting.");
      if (p0.answerMode === "both" && !text && !hasFile) throw new ApiError("VALIDATION", "Write your answer or attach a file before submitting.");
      var f = hasFile ? S.checkFile(input.file) : null;

      var fileId = f ? p0.id + ".ans." + sid.replace(/[^0-9A-Za-z-]/g, "") + "." + ExamApp.postedExams.idempotencyKey("f").slice(2, 14) : null;
      if (f) S.putFile(fileId, f.dataUrl);
      var rec;
      try {
        rec = S.mutate(function (s) {
          var t = now();
          var p = findEligible(s.posts, postId, sid);
          if (p.submissions[sid]) {
            if (key && p.submissions[sid].idemKey === key) return p;
            throw new ApiError("ALREADY_SUBMITTED", "You already submitted this exam. Only one submission is allowed.");
          }
          var deadline = S.personalDeadline(p, p.unlocks[sid].at);
          if (p.status === "closed" && t > Date.parse(p.closesAt) + S.SUBMIT_GRACE_MS) throw new ApiError("EXAM_CLOSED", "Your instructor closed this exam. Your answer was not submitted.");
          if (t > deadline + S.SUBMIT_GRACE_MS) throw new ApiError("DEADLINE_PASSED", "The time for this exam is over. Your answer was not submitted.", { deadline: iso(deadline) });
          p.submissions[sid] = { at: iso(t), text: text, file: f ? { id: fileId, name: f.name, type: f.type, size: f.size } : null,
            late: t > deadline, score: null, feedback: "", gradedAt: null, version: 1, idemKey: key };
          p.updatedAt = iso(t);
          return p;
        });
      } catch (e) { if (fileId) S.removeFile(fileId); throw e; }
      return view(rec, sid, true);
    }),
  };

  ExamApp.postedExams.registerAdapter("mock", A);
})(window.ExamApp);
