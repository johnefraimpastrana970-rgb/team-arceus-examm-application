/* ==========================================================================
   ⚠ TEACHER MOCK — submissions, grading, result release, reports.
   FRONTEND SIMULATION ONLY (see teacher-mock.js).

   • Objective items are graded automatically; essays need a person.
   • A teacher may override any item. Every change is recorded in the
     submission's history (who, when, old → new).
   • Finalized grades are locked: changing one needs an authorized
     correction (Appeal Center → "Academic record correction").
   • Reports cover only the teacher's assigned subject and own classes.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var M = ExamApp._teacherMock;
  if (!M) return;
  var H = M.H, A = M.adapter, guard = H.guard, err = H.err;

  /* score of one submission: manual overrides beat automatic grades */
  H.scoreOf = function (exam, sub) {
    var score = 0, pending = 0;
    H.allQuestions(exam).forEach(function (q) {
      var m = sub.manual && sub.manual[q.id];
      var v = m != null ? m : sub.auto ? sub.auto[q.id] : null;
      if (v == null) pending++; else score += +v;
    });
    return { score: Math.round(score * 100) / 100, pending: pending };
  };

  function statusFor(exam, sub) { return H.scoreOf(exam, sub).pending ? "needs-grading" : (Object.keys(sub.manual || {}).length ? "draft" : "ready"); }

  function requireSubmission(ctx, id) {
    var s = ctx.state.submissions.filter(function (x) { return x.id === id; })[0];
    if (!s) throw H.notFound("That submission");
    var e = H.requireExam(ctx, s.examId);
    return { s: s, e: e };
  }

  function subView(ctx, e, s) {
    var st = ctx.state, stu = st.students[s.studentNo], total = H.totalPoints(e), sc = H.scoreOf(e, s);
    var items = [];
    (e.sections || []).forEach(function (sec) {
      sec.questions.forEach(function (q) {
        var auto = s.auto ? s.auto[q.id] : null, manual = s.manual ? s.manual[q.id] : null;
        items.push({ id: q.id, section: sec.title, type: q.type, prompt: q.prompt, points: q.points, options: H.clone(q.options || null),
          key: H.clone(q.answer), guide: q.guide || "", response: H.clone(s.answers[q.id]),
          auto: auto == null ? null : auto, manual: manual == null ? null : manual,
          awarded: manual != null ? manual : auto });
      });
    });
    return {
      id: s.id, exam: H.examView(st, e), student: { studentNo: stu.studentNo, fullName: stu.fullName, section: stu.section },
      submittedAt: s.submittedAt, attemptNo: s.attemptNo, status: s.status, released: !!s.released, version: s.version,
      feedback: s.feedback || "", items: items, score: sc.score, pending: sc.pending, total: total,
      history: H.clone(s.history || []).reverse(),
    };
  }

  A.listSubmissions = guard(function (ctx, examId) {
    var st = ctx.state, e = H.requireExam(ctx, examId);
    H.authorize(ctx, "exam.view");
    var total = H.totalPoints(e), t = H.now();
    var rows = st.enrollments.filter(function (en) { return en.classId === e.classId; }).map(function (en) {
      var stu = st.students[en.studentNo];
      var s = st.submissions.filter(function (x) { return x.examId === e.id && x.studentNo === en.studentNo; })[0];
      if (!s) {
        if (en.status !== "enrolled") return null;
        return { submissionId: null, studentNo: stu.studentNo, fullName: stu.fullName, status: Date.parse(e.deadline) < t ? "missing" : "not-yet", score: null, total: total };
      }
      var sc = H.scoreOf(e, s);
      return { submissionId: s.id, studentNo: stu.studentNo, fullName: stu.fullName, submittedAt: s.submittedAt, status: s.status,
        released: !!s.released, score: sc.pending ? null : sc.score, partial: sc.score, pending: sc.pending, total: total,
        percentage: sc.pending ? null : Math.round(sc.score / Math.max(1, total) * 100), version: s.version };
    }).filter(Boolean).sort(function (a, b) { return a.fullName.localeCompare(b.fullName); });
    var subs = rows.filter(function (r) { return r.submissionId; });
    var graded = subs.filter(function (r) { return r.percentage != null; });
    return {
      exam: H.examView(st, e),
      submissions: rows,
      summary: {
        enrolled: rows.length, submitted: subs.length, missing: rows.filter(function (r) { return r.status === "missing"; }).length,
        needsGrading: subs.filter(function (r) { return r.status === "needs-grading"; }).length,
        final: subs.filter(function (r) { return r.status === "final"; }).length,
        average: graded.length ? Math.round(graded.reduce(function (a, r) { return a + r.percentage; }, 0) / graded.length) : null,
        canRelease: subs.length > 0 && subs.every(function (r) { return r.status === "final"; }) && !e.resultsReleased,
        released: !!e.resultsReleased,
      },
    };
  });

  A.getSubmission = guard(function (ctx, id) {
    var r = requireSubmission(ctx, id);
    H.authorize(ctx, "exam.view");
    return subView(ctx, r.e, r.s);
  });

  A.saveGrade = guard(function (ctx, id, input) {
    input = input || {};
    H.authorize(ctx, "grade.edit");
    var st = ctx.state, r = requireSubmission(ctx, id), e = r.e, s = r.s;
    if (s.status === "final") {
      H.audit(st, ctx.me, "grade.edit", e.title + " · " + s.studentNo, "denied: grade finalized");
      st._keepAudit = true;
      throw err("GRADE_FINALIZED", "This grade is finalized and locked. To change it, submit an Academic record correction in the Appeal Center.");
    }
    H.checkVersion(s, input.baseVersion, function () { return subView(ctx, e, s); });
    var qs = {}; H.allQuestions(e).forEach(function (q) { qs[q.id] = q; });
    var changes = [];
    Object.keys(input.points || {}).forEach(function (qid) {
      var q = qs[qid];
      if (!q) throw err("VALIDATION", "Unknown question in the grade.");
      var raw = input.points[qid];
      var prev = s.manual[qid] != null ? s.manual[qid] : s.auto[qid];
      if (raw === null || raw === "") {
        if (q.type === "essay") { if (s.manual[qid] != null) { delete s.manual[qid]; changes.push(qid + ": " + prev + " → ungraded"); } return; }
        if (s.manual[qid] != null) { delete s.manual[qid]; changes.push(qid + ": override removed (" + prev + " → " + s.auto[qid] + ")"); }
        return;
      }
      var v = Math.round(+raw * 100) / 100;
      if (!(v >= 0 && v <= q.points)) throw err("VALIDATION", "Points for " + qid + " must be between 0 and " + q.points + ".", { questionId: qid });
      if (v !== prev) { s.manual[qid] = v; changes.push(qid + ": " + (prev == null ? "ungraded" : prev) + " → " + v); }
      else if (q.type === "essay") s.manual[qid] = v;
    });
    var fb = input.feedback != null ? H.str(input.feedback, 2000) : s.feedback;
    if (fb !== s.feedback) changes.push("feedback updated");
    s.feedback = fb;
    var sc = H.scoreOf(e, s);
    var t = H.iso(H.now());
    if (input.finalize) {
      if (sc.pending) throw err("VALIDATION", sc.pending + " item(s) still need points before you can finalize.");
      s.status = "final";
      s.history.push({ at: t, by: "You", action: "finalized", detail: "Final score " + sc.score + " / " + H.totalPoints(e) + (changes.length ? " · " + changes.join("; ") : "") });
      H.audit(st, ctx.me, "grade.finalize", e.title + " · " + s.studentNo + " · " + sc.score + "/" + H.totalPoints(e));
    } else {
      s.status = statusFor(e, s);
      if (changes.length) s.history.push({ at: t, by: "You", action: "draft saved", detail: changes.join("; ") });
      H.audit(st, ctx.me, "grade.edit", e.title + " · " + s.studentNo);
    }
    s.version++;
    return subView(ctx, e, s);
  }, { write: true });

  A.releaseResults = guard(function (ctx, examId) {
    var st = ctx.state, e = H.requireExam(ctx, examId);
    H.authorize(ctx, "grade.release", e.title);
    var subs = st.submissions.filter(function (s) { return s.examId === e.id; });
    if (!subs.length) throw err("NOT_READY", "There are no submissions to release.");
    var notFinal = subs.filter(function (s) { return s.status !== "final"; }).length;
    if (notFinal) throw err("NOT_READY", notFinal + " submission(s) are not finalized yet. Finalize every grade before releasing results.", { notFinal: notFinal });
    if (e.resultsReleased) return { released: subs.length, already: true };
    var t = H.iso(H.now());
    subs.forEach(function (s) { s.released = true; s.history.push({ at: t, by: "You", action: "released", detail: "Result released to the student." }); });
    e.resultsReleased = true; e.version++;
    H.audit(st, ctx.me, "grade.release", e.title + " (" + subs.length + " results)");
    return { released: subs.length };
  }, { write: true });

  /* ---- reports ------------------------------------------------------------------- */

  A.getReport = guard(function (ctx, opts) {
    opts = opts || {};
    H.authorize(ctx, "report.view");
    var st = ctx.state, sub = H.requireSubject(ctx, opts.subjectId), t = H.now();
    var classes = H.ownClasses(ctx).filter(function (c) { return c.subjectId === sub.id; });
    if (opts.classId) {
      var c0 = H.requireClass(ctx, opts.classId);
      if (c0.subjectId !== sub.id) throw H.notFound("That class");
      classes = [c0];
    }
    var classIds = classes.map(function (c) { return c.id; });
    var exams = st.exams.filter(function (e) { return classIds.indexOf(e.classId) !== -1 && (e.status === "published" || e.status === "archived") && Date.parse(e.availableAt) <= t; })
      .sort(function (a, b) { return a.availableAt.localeCompare(b.availableAt); });
    var enrolledIn = function (cid) { return st.enrollments.filter(function (en) { return en.classId === cid && en.status === "enrolled"; }); };
    var pct = function (e, s) { var sc = H.scoreOf(e, s); return sc.pending ? null : sc.score / Math.max(1, H.totalPoints(e)) * 100; };
    var buckets = [{ label: "90–100%", min: 90, n: 0 }, { label: "80–89%", min: 80, n: 0 }, { label: "70–79%", min: 70, n: 0 }, { label: "60–69%", min: 60, n: 0 }, { label: "Below 60%", min: -1, n: 0 }];
    var missing = [];

    var examRows = exams.map(function (e) {
      var roster = enrolledIn(e.classId);
      var subs = st.submissions.filter(function (s) { return s.examId === e.id && roster.some(function (r) { return r.studentNo === s.studentNo; }); });
      var ps = subs.map(function (s) { return pct(e, s); }).filter(function (v) { return v != null; });
      ps.forEach(function (p) { for (var i = 0; i < buckets.length; i++) if (p >= buckets[i].min) { buckets[i].n++; break; } });
      var closed = Date.parse(e.deadline) < t;
      if (closed) roster.forEach(function (r) {
        if (!subs.some(function (s) { return s.studentNo === r.studentNo; })) {
          missing.push({ studentNo: r.studentNo, fullName: st.students[r.studentNo].fullName, classLabel: H.classLabel(st, st.classes[e.classId]), examTitle: e.title });
        }
      });
      return { examId: e.id, title: e.title, type: e.type, classLabel: H.classLabel(st, st.classes[e.classId]), closed: closed,
        enrolled: roster.length, submitted: subs.length, completion: roster.length ? Math.round(subs.length / roster.length * 100) : 0,
        graded: ps.length, average: ps.length ? Math.round(ps.reduce(function (a, b) { return a + b; }, 0) / ps.length) : null,
        highest: ps.length ? Math.round(Math.max.apply(null, ps)) : null, lowest: ps.length ? Math.round(Math.min.apply(null, ps)) : null };
    });

    var classRows = classes.map(function (c) {
      var rows = examRows.filter(function (r) { return r.classLabel === H.classLabel(st, c); });
      var avgs = rows.map(function (r) { return r.average; }).filter(function (v) { return v != null; });
      var sub = rows.reduce(function (a, r) { return a + r.submitted; }, 0), exp = rows.reduce(function (a, r) { return a + r.enrolled; }, 0);
      return { classId: c.id, classLabel: H.classLabel(st, c), students: enrolledIn(c.id).length, exams: rows.length,
        participation: exp ? Math.round(sub / exp * 100) : null,
        average: avgs.length ? Math.round(avgs.reduce(function (a, b) { return a + b; }, 0) / avgs.length) : null };
    });

    var studentRows = [];
    classes.forEach(function (c) {
      var ex = exams.filter(function (e) { return e.classId === c.id; });
      enrolledIn(c.id).forEach(function (en) {
        var ps = [], taken = 0, miss = 0;
        ex.forEach(function (e) {
          var s = st.submissions.filter(function (x) { return x.examId === e.id && x.studentNo === en.studentNo; })[0];
          if (s) { taken++; var p = pct(e, s); if (p != null) ps.push(p); } else if (Date.parse(e.deadline) < t) miss++;
        });
        studentRows.push({ studentNo: en.studentNo, fullName: st.students[en.studentNo].fullName, classLabel: H.classLabel(st, c),
          taken: taken, total: ex.length, missing: miss, average: ps.length ? Math.round(ps.reduce(function (a, b) { return a + b; }, 0) / ps.length) : null });
      });
    });
    studentRows.sort(function (a, b) { return (a.average == null ? 101 : a.average) - (b.average == null ? 101 : b.average); });

    var allSubs = examRows.reduce(function (a, r) { return a + r.submitted; }, 0), allExp = examRows.reduce(function (a, r) { return a + r.enrolled; }, 0);
    var avgs = examRows.map(function (r) { return r.average; }).filter(function (v) { return v != null; });
    H.audit(st, ctx.me, "report.view", sub.code + (opts.classId ? " · " + classes[0].section : ""));
    ctx.dirty = true;
    return {
      subject: { id: sub.id, code: sub.code, title: sub.title },
      scope: opts.classId ? H.classLabel(st, classes[0]) : "All my sections",
      generatedAt: H.iso(t),
      totals: { classes: classes.length, students: studentRows.length, exams: examRows.length,
        participation: allExp ? Math.round(allSubs / allExp * 100) : null,
        average: avgs.length ? Math.round(avgs.reduce(function (a, b) { return a + b; }, 0) / avgs.length) : null,
        missing: missing.length },
      exams: examRows, classes: classRows, students: studentRows, missing: missing,
      distribution: buckets.map(function (b) { return { label: b.label, count: b.n }; }),
    };
  });
})(window.ExamApp);
