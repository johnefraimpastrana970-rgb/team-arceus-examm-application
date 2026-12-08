/* ==========================================================================
   ⚠ TEACHER MOCK — posted exams. FRONTEND SIMULATION ONLY.

   A teacher attaches an exam file, posts it to one of their classes, and the
   "server" generates a random numeric code (8 digits; the minimum is 6) for
   that one exam. Students on the class roster enter the code in the Student
   Portal ("Enter code to answer exam") to open and answer it.

   The posted-exam records live in the shared mock store
   (js/shared/posted-exam-store.js) so the Student Portal mock in the same
   browser can read them. Authorization, auditing and notifications stay in
   the teacher mock state, exactly like every other teacher module.

   Formal examinations (Prelim, Midterm, Final, Special) still go through the
   Examination Center and department approval; only types that need no
   approval can be posted here.
   Load order: … -exams → -grading → -posts → -support.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var M = ExamApp._teacherMock;
  var S = ExamApp.postedExamStore;
  if (!M || !S) return;
  var H = M.H, A = M.adapter, guard = H.guard, err = H.err;
  var ecfg = H.tcfg.exams;

  var POST_TYPES = ecfg.types.filter(function (t) { return ecfg.approvalTypes.indexOf(t) === -1; });
  var MAX_SCORE = 1000, MAX_DURATION = 600, TEXT_MAX = 20000;

  Object.assign(H.ACTION_LABEL, {
    "post.create": "Posted exam to students", "post.code.reveal": "Viewed posted-exam code",
    "post.code.regenerate": "Regenerated posted-exam code", "post.close": "Closed posted exam",
    "post.download": "Downloaded posted-exam file", "post.grade": "Graded posted-exam answer",
  });

  /* Notifications carry the post they are about. */
  var baseView = H.notificationView;
  H.notificationView = function (n) { var v = baseView(n); v.postId = n.postId || null; return v; };

  /* ---- helpers ----------------------------------------------------------------- */

  function statusOf(p, t) {
    if (p.status === "closed" || t >= Date.parse(p.closesAt)) return "closed";
    if (t < Date.parse(p.opensAt)) return "scheduled";
    return "open";
  }

  function subStatus(p, no, t) {
    var s = p.submissions[no];
    if (s) return s.gradedAt ? "graded" : "submitted";
    var u = p.unlocks[no];
    if (u && t <= S.personalDeadline(p, u.at) && p.status !== "closed") return "unlocked";
    return statusOf(p, t) === "closed" || (u && t > S.personalDeadline(p, u.at)) ? "missing" : "not-yet";
  }

  function postView(p) {
    var t = H.now(), subs = Object.keys(p.submissions);
    return {
      id: p.id, title: p.title, type: p.type, classId: p.classId, classLabel: p.classLabel,
      subjectCode: p.subjectCode, subjectTitle: p.subjectTitle, instructions: p.instructions,
      opensAt: p.opensAt, closesAt: p.closesAt, durationMinutes: p.durationMinutes,
      answerMode: p.answerMode, answerModeLabel: S.ANSWER_MODES[p.answerMode], maxScore: p.maxScore,
      file: p.file ? { name: p.file.name, type: p.file.type, size: p.file.size } : null,
      status: statusOf(p, t), closedEarly: p.status === "closed",
      codeMasked: new Array(p.code.length + 1).join("•"), codeLength: p.code.length,
      createdAt: p.createdAt, updatedAt: p.updatedAt, codeChangedAt: p.codeChangedAt || p.createdAt,
      counts: {
        eligible: p.eligible.length,
        unlocked: Object.keys(p.unlocks).length,
        submitted: subs.length,
        graded: subs.filter(function (k) { return p.submissions[k].gradedAt; }).length,
      },
    };
  }

  /* NOT_FOUND unless the post is the teacher's own AND its class is still
     one of their assigned classes (the stored teacherId is not enough). */
  function requirePost(ctx, postId) {
    var p = typeof postId === "string" && S.load().posts.filter(function (x) { return x.id === postId; })[0];
    if (!p || p.teacherId !== ctx.me) throw H.notFound("That posted exam");
    H.requireClass(ctx, p.classId);
    return p;
  }

  /* Write to one post in the shared store (re-read inside the store's retry). */
  function updatePost(postId, fn) {
    return S.mutate(function (s) {
      var p = s.posts.filter(function (x) { return x.id === postId; })[0];
      if (!p) throw H.notFound("That posted exam");
      return fn(p, s);
    });
  }

  /* Unique among posts that can still be redeemed. CSPRNG digits. */
  function newCode(s) {
    var t = H.now(), code, guardN = 0;
    do {
      code = H.randomId(S.CODE_LENGTH, "0123456789");
      if (++guardN > 50) throw err("SERVER_BUSY", "Could not generate a unique code. Try again.");
    } while (s.posts.some(function (p) { return p.code === code && statusOf(p, t) !== "closed"; }));
    return code;
  }

  function parseTime(v, label, issues, path) {
    var t = Date.parse(v);
    if (!v || isNaN(t)) { issues.push({ path: path, message: "Set the " + label + "." }); return null; }
    return t;
  }

  /* ---- methods -------------------------------------------------------------------- */

  A.listExamPosts = guard(function (ctx, opts) {
    var ids = H.ownClassIds(ctx, { archived: true });
    var classId = opts && opts.classId;
    if (classId) H.requireClass(ctx, classId);
    return S.load().posts.filter(function (p) {
      return p.teacherId === ctx.me && ids.indexOf(p.classId) !== -1 && (!classId || p.classId === classId);
    }).sort(function (a, b) { return b.createdAt.localeCompare(a.createdAt); }).map(postView);
  });

  A.postExam = guard(function (ctx, input) {
    input = input || {};
    var st = ctx.state;
    var c = H.requireClass(ctx, input.classId, { active: true });
    H.authorize(ctx, "upload.manage", "post: " + H.classLabel(st, c));
    H.authorize(ctx, "exam.code", "post: " + H.classLabel(st, c));

    /* Idempotent retry: same key → the same post and code, never a second post. */
    var key = input.idempotencyKey ? H.str(input.idempotencyKey, 100) : null;
    if (key) {
      var prior = S.load().posts.filter(function (p) { return p.teacherId === ctx.me && p.idemKey === key; })[0];
      if (prior) return { post: postView(prior), code: prior.code };
    }

    var issues = [], t = H.now();
    var title = H.str(input.title, 150);
    if (title.length < 3) issues.push({ path: "title", message: "Give the exam a title (at least 3 characters)." });
    var type = POST_TYPES.indexOf(input.type) !== -1 ? input.type : null;
    if (!type) issues.push({ path: "type", message: "Choose a type. Formal examinations are created in the Examination Center (they need department approval)." });
    var instructions = H.str(input.instructions, 4000);
    var opens = parseTime(input.opensAt, "opening time", issues, "opensAt");
    var closes = parseTime(input.closesAt, "closing time", issues, "closesAt");
    if (opens != null && closes != null) {
      if (closes <= opens) issues.push({ path: "closesAt", message: "The closing time must be after the opening time." });
      if (closes <= t) issues.push({ path: "closesAt", message: "The closing time has already passed." });
      if (opens < t - 5 * 60000) opens = t;     // "now" from a slow form is fine
    }
    var dur = input.durationMinutes === "" || input.durationMinutes == null ? 0 : Math.round(+input.durationMinutes);
    if (!(dur >= 0 && dur <= MAX_DURATION)) issues.push({ path: "durationMinutes", message: "The time limit must be 0 (none) to " + MAX_DURATION + " minutes." });
    var mode = Object.prototype.hasOwnProperty.call(S.ANSWER_MODES, input.answerMode) ? input.answerMode : null;
    if (!mode) issues.push({ path: "answerMode", message: "Choose how students answer." });
    var score = +input.maxScore;
    if (!(score >= 1 && score <= MAX_SCORE) || Math.round(score) !== score) issues.push({ path: "maxScore", message: "The total score must be a whole number from 1 to " + MAX_SCORE + "." });
    if (!input.file) issues.push({ path: "file", message: "Attach the exam file." });
    if (issues.length) throw err("VALIDATION", issues[0].message, { issues: issues });

    var f = S.checkFile(input.file);
    if (H.flags().failUploads) throw err("UPLOAD_FAILED", "The upload was interrupted before the server confirmed it. Nothing was posted — try again.");

    var eligible = st.enrollments.filter(function (e) { return e.classId === c.id && e.status === "enrolled"; })
      .map(function (e) { return e.studentNo; });
    if (!eligible.length) throw err("NO_STUDENTS", "This class has no enrolled students to send the exam to.");

    var sub = st.subjects[c.subjectId];
    var id = "post-" + H.randomId(12).toLowerCase();
    var fileId = id + ".exam";
    S.putFile(fileId, f.dataUrl);
    var nowIso = H.iso(t), code;
    var rec;
    try {
      rec = S.mutate(function (s) {
        code = newCode(s);
        var p = {
          id: id, teacherId: ctx.me, teacherName: ctx.teacher.fullName,
          classId: c.id, classLabel: H.classLabel(st, c), subjectCode: sub.code, subjectTitle: sub.title,
          title: title, type: type, instructions: instructions,
          opensAt: H.iso(opens), closesAt: H.iso(closes), durationMinutes: dur, answerMode: mode, maxScore: score,
          file: { id: fileId, name: f.name, type: f.type, size: f.size },
          code: code,                     // MOCK ONLY: plain text (the live server keeps a keyed hash)
          status: "posted", eligible: eligible, createdAt: nowIso, updatedAt: nowIso, codeChangedAt: nowIso,
          unlocks: {}, submissions: {}, idemKey: key,
        };
        s.posts.unshift(p);
        return p;
      });
    } catch (x) { S.removeFile(fileId); throw x; }   // no orphan file

    st.postSeen = st.postSeen || {};
    st.postSeen[id] = [];
    H.audit(st, ctx.me, "post.create", title + " → " + rec.classLabel);
    H.notify(st, ctx.me, { type: "submission", title: "Posted “" + title + "”", body: rec.classLabel + " · " + eligible.length + " students can unlock it with the code.", postId: id, classId: c.id, read: true });
    return { post: postView(rec), code: code };
  }, { write: true });

  A.revealExamPostCode = guard(function (ctx, postId) {
    var p = requirePost(ctx, postId);
    H.authorize(ctx, "exam.code", p.title);
    H.audit(ctx.state, ctx.me, "post.code.reveal", p.title);
    ctx.dirty = true;
    return { code: p.code };
  });

  A.regenerateExamPostCode = guard(function (ctx, postId) {
    var p = requirePost(ctx, postId);
    H.authorize(ctx, "exam.code", p.title);
    if (statusOf(p, H.now()) === "closed") throw err("NOT_ALLOWED", "This posted exam is closed. A closed exam cannot get a new code.");
    var code;
    var rec = updatePost(p.id, function (x, s) {
      code = newCode(s);
      x.code = code; x.updatedAt = x.codeChangedAt = H.iso(H.now());
      return x;
    });
    H.audit(ctx.state, ctx.me, "post.code.regenerate", p.title);
    return { post: postView(rec), code: code };
  }, { write: true });

  A.closeExamPost = guard(function (ctx, postId) {
    var p = requirePost(ctx, postId);
    if (p.status === "closed") return postView(p);
    var rec = updatePost(p.id, function (x) {
      var t = H.iso(H.now());
      x.status = "closed"; x.updatedAt = t;
      if (Date.parse(x.closesAt) > H.now()) x.closesAt = t;
      return x;
    });
    H.audit(ctx.state, ctx.me, "post.close", p.title);
    return postView(rec);
  }, { write: true });

  function rowView(st, p, no, t) {
    var stu = st.students[no] || { fullName: no };
    var s = p.submissions[no], u = p.unlocks[no];
    return {
      studentNo: no, fullName: stu.fullName, status: subStatus(p, no, t),
      unlockedAt: u ? u.at : null, submittedAt: s ? s.at : null, late: !!(s && s.late),
      text: s ? s.text : "", file: s && s.file ? { name: s.file.name, type: s.file.type, size: s.file.size } : null,
      score: s && s.score != null ? s.score : null, feedback: s ? s.feedback || "" : "",
      gradedAt: s ? s.gradedAt || null : null, version: s ? s.version : 0,
    };
  }

  A.listExamPostSubmissions = guard(function (ctx, postId) {
    var p = requirePost(ctx, postId), st = ctx.state, t = H.now();
    var rows = p.eligible.map(function (no) { return rowView(st, p, no, t); })
      .sort(function (a, b) { return a.fullName.localeCompare(b.fullName); });
    /* Opening the list counts as having seen these submissions. */
    st.postSeen = st.postSeen || {};
    var seen = Object.keys(p.submissions);
    if ((st.postSeen[p.id] || []).length !== seen.length) { st.postSeen[p.id] = seen; ctx.dirty = true; }
    var count = function (k) { return rows.filter(function (r) { return r.status === k; }).length; };
    var graded = rows.filter(function (r) { return r.score != null; });
    return {
      post: postView(p), rows: rows,
      summary: { eligible: rows.length, unlocked: count("unlocked"), submitted: count("submitted"), graded: count("graded"),
        missing: count("missing"), notYet: count("not-yet"),
        average: graded.length ? Math.round(graded.reduce(function (a, r) { return a + r.score; }, 0) / graded.length * 10) / 10 : null },
    };
  });

  A.getExamPostFile = guard(function (ctx, postId, studentNo) {
    var p = requirePost(ctx, postId), meta;
    if (studentNo) {
      var s = p.eligible.indexOf(studentNo) !== -1 && p.submissions[studentNo];
      if (!s || !s.file) throw H.notFound("That answer file");
      meta = s.file;
    } else meta = p.file;
    var data = S.getFile(meta.id);
    if (!data) throw err("FILE_MISSING", "The stored file content is missing in this browser.");
    H.audit(ctx.state, ctx.me, "post.download", meta.name + (studentNo ? " (" + studentNo + ")" : ""));
    ctx.dirty = true;
    return { name: meta.name, type: meta.type, dataUrl: data };
  });

  A.gradeExamPostSubmission = guard(function (ctx, postId, studentNo, input) {
    input = input || {};
    var p = requirePost(ctx, postId);
    H.authorize(ctx, "grade.edit", p.title);
    var no = typeof studentNo === "string" ? studentNo : "";
    if (p.eligible.indexOf(no) === -1 || !p.submissions[no]) throw H.notFound("That submission");
    var score = +input.score;
    if (input.score === "" || input.score == null || isNaN(score) || score < 0 || score > p.maxScore) {
      throw err("VALIDATION", "The score must be from 0 to " + p.maxScore + ".", { issues: [{ path: "score", message: "The score must be from 0 to " + p.maxScore + "." }] });
    }
    score = Math.round(score * 100) / 100;
    var feedback = H.str(input.feedback, 2000);
    var rec = updatePost(p.id, function (x) {
      var s = x.submissions[no];
      if (input.baseVersion != null && +input.baseVersion !== s.version) {
        throw err("VERSION_CONFLICT", "This answer was graded somewhere else (another tab or device) after you opened it. Your grade was not saved.", { currentVersion: s.version });
      }
      s.score = score; s.feedback = feedback; s.gradedAt = H.iso(H.now()); s.gradedBy = ctx.me; s.version = (s.version || 1) + 1;
      x.updatedAt = s.gradedAt;
      return x;
    });
    H.audit(ctx.state, ctx.me, "post.grade", p.title + " · " + no);
    return rowView(ctx.state, rec, no, H.now());
  }, { write: true });

  /* New student submissions → one teacher notification each (on any read). */
  H.tickHooks.push(function (state) {
    var changed = false, posts;
    try { posts = S.load().posts; } catch (e) { return false; }
    state.postSeen = state.postSeen || {};
    posts.forEach(function (p) {
      var seen = state.postSeen[p.id];
      if (!seen) { state.postSeen[p.id] = Object.keys(p.submissions); changed = true; return; }   // first sight: no backlog spam
      Object.keys(p.submissions).forEach(function (no) {
        if (seen.indexOf(no) !== -1) return;
        seen.push(no); changed = true;
        var stu = state.students && state.students[no];
        H.notify(state, p.teacherId, { type: "submission", priority: "normal",
          title: (stu ? stu.fullName : no) + " submitted “" + p.title + "”" + (p.submissions[no].late ? " (late)" : ""),
          body: p.classLabel + " · open the posted exam to grade it.", postId: p.id, classId: p.classId });
      });
    });
    return changed;
  });

  H.postTypes = POST_TYPES;
  H.tools = H.tools || {};
  H.tools.resetPosts = S.reset;
})(window.ExamApp);
