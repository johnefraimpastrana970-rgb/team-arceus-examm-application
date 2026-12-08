/* ==========================================================================
   ⚠ TEACHER MOCK — class masterlists. FRONTEND SIMULATION ONLY.

   A teacher uploads the masterlist (CSV) of one of their classes. Every row
   is checked against the registrar's CENTRAL masterlist (shared mock store,
   js/shared/central-masterlist-store.js, managed by the Super Admin):
   Student ID must exist, the student must be enrolled, and the names (and
   the section / Gmail, when the file has them) must match.

   • Preview first: nothing changes until the teacher confirms.
   • Matching rows are admitted to the class; rows that do not match are
     rejected with the field that differs — never with the registrar's value.
   • From then on only students on the class masterlist can join the class
     (Student Portal class code) or unlock its posted exams.
   • Students already in the class but not in the file are only marked
     "dropped" if the teacher ticks that option (nothing is silently removed).
   Load order: … -grading → -masterlist → -posts → -support.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var M = ExamApp._teacherMock;
  var CM = ExamApp.centralMasterlist;
  if (!M || !CM) return;
  var H = M.H, A = M.adapter, guard = H.guard, err = H.err;

  var MAX_ROWS = 1000;
  var CHECKS_PER_HOUR = 30;       // previews + uploads: limits probing the registrar's list

  Object.assign(H.ACTION_LABEL, {
    "class.masterlist.preview": "Checked a class masterlist", "class.masterlist.upload": "Uploaded class masterlist",
    "class.masterlist.remove": "Removed class masterlist",
  });

  function view(r) {
    return r ? { fileName: r.fileName, uploadedAt: r.uploadedAt, count: r.studentIds.length, version: r.version } : null;
  }

  function nameOf(st, no) {
    var s = st.students[no];
    if (s) return s.fullName;
    var rec = CM.find(no);
    return rec ? rec.firstName + " " + rec.lastName : no;
  }

  A.getClassMasterlist = guard(function (ctx, classId) {
    var c = H.requireClass(ctx, classId), st = ctx.state;
    var r = CM.rosterFor(c.id);
    var members = st.enrollments.filter(function (e) { return e.classId === c.id; }).map(function (e) {
      return { studentNo: e.studentNo, fullName: nameOf(st, e.studentNo), enrollmentStatus: e.status,
        onList: r ? r.studentIds.indexOf(e.studentNo) !== -1 : null };
    }).sort(function (a, b) { return a.fullName.localeCompare(b.fullName); });
    return { classId: c.id, label: H.classLabel(st, c), masterlist: view(r), members: members };
  });

  A.uploadClassMasterlist = guard(function (ctx, classId, input) {
    input = input || {};
    var st = ctx.state, c = H.requireClass(ctx, classId, { active: true }), label = H.classLabel(st, c);
    H.authorize(ctx, "class.update", label);

    /* Probing limit (the response says whether a name matches an ID). */
    var t = H.now();
    st.rosterChecks = st.rosterChecks || {};
    var log = (st.rosterChecks[ctx.me] || []).filter(function (x) { return t - x < H.HOUR; });
    if (log.length >= CHECKS_PER_HOUR) throw err("RATE_LIMITED", "Too many masterlist checks in the last hour. Try again later.");
    log.push(t); st.rosterChecks[ctx.me] = log;
    st._keepAudit = true;      // a refused check still counts toward the limit

    var rows = Array.isArray(input.rows) ? input.rows : [];
    if (!rows.length) throw err("VALIDATION", "The file has no student rows.");
    if (rows.length > MAX_ROWS) throw err("VALIDATION", "A class masterlist can have at most " + MAX_ROWS + " students.");

    var run = function () {
      var seen = {}, matched = [], rejected = [];
      rows.forEach(function (row, i) {
        row = row || {};
        var line = +row.line || i + 2;
        var res = CM.matchRow({ studentId: H.str(row.studentId, 24), lastName: H.str(row.lastName, 80), firstName: H.str(row.firstName, 80),
          section: H.str(row.section, 30), email: H.str(row.email, 120) });
        if (res.studentId && seen[res.studentId]) { rejected.push({ line: line, studentNo: res.studentId, problems: ["Listed more than once in this file (first on line " + seen[res.studentId] + ")."] }); return; }
        if (res.studentId) seen[res.studentId] = line;
        if (res.problems.length) { rejected.push({ line: line, studentNo: res.studentId || "—", problems: res.problems }); return; }
        var en = st.enrollments.filter(function (e) { return e.classId === c.id && e.studentNo === res.studentId; })[0];
        matched.push({ line: line, studentNo: res.studentId, fullName: res.record.firstName + " " + res.record.lastName,
          change: !en ? "added" : en.status === "enrolled" ? "already in class" : "re-admitted", rec: res.record });
      });
      var ids = matched.map(function (m) { return m.studentNo; });
      var notOnList = st.enrollments.filter(function (e) { return e.classId === c.id && e.status === "enrolled" && ids.indexOf(e.studentNo) === -1; })
        .map(function (e) { return { studentNo: e.studentNo, fullName: nameOf(st, e.studentNo) }; });
      var out = { applied: false, matched: matched.map(function (m) { return { line: m.line, studentNo: m.studentNo, fullName: m.fullName, change: m.change }; }),
        rejected: rejected, notOnList: notOnList, dropMissing: !!input.dropMissing, masterlist: view(CM.rosterFor(c.id)) };

      if (!input.apply) {
        H.audit(st, ctx.me, "class.masterlist.preview", label + " · " + matched.length + " match, " + rejected.length + " rejected");
        return out;
      }
      if (!matched.length) throw err("NO_MATCHES", "No row in this file matches the registrar's masterlist, so nothing was changed.");

      var fileName = H.str(input.fileName, 150) || "masterlist.csv";
      var roster = CM.mutate(function (s) {
        var cur = s.rosters[c.id];
        if (cur && input.baseVersion != null && +input.baseVersion !== cur.version) {
          throw err("VERSION_CONFLICT", "This class masterlist was changed somewhere else after you opened it. Nothing was changed — review it again.");
        }
        s.rosters[c.id] = { classId: c.id, teacherId: ctx.me, classLabel: label, fileName: fileName,
          studentIds: ids, uploadedAt: H.iso(H.now()), version: cur ? cur.version + 1 : 1 };
        return s.rosters[c.id];
      });

      /* Teacher-side roster follows the masterlist. */
      matched.forEach(function (m) {
        if (!st.students[m.studentNo]) {
          st.students[m.studentNo] = { studentNo: m.studentNo, fullName: m.rec.firstName + " " + m.rec.lastName, gmail: m.rec.gclassEmail,
            section: m.rec.section, program: m.rec.program, yearLevel: m.rec.yearLevel };
        }
        var en = st.enrollments.filter(function (e) { return e.classId === c.id && e.studentNo === m.studentNo; })[0];
        if (en) en.status = "enrolled"; else st.enrollments.push({ classId: c.id, studentNo: m.studentNo, status: "enrolled" });
      });
      if (input.dropMissing) {
        st.enrollments.forEach(function (e) { if (e.classId === c.id && e.status === "enrolled" && ids.indexOf(e.studentNo) === -1) e.status = "dropped"; });
      }
      H.audit(st, ctx.me, "class.masterlist.upload", label + " · " + fileName + " · " + matched.length + " admitted, " + rejected.length + " rejected" +
        (input.dropMissing && notOnList.length ? ", " + notOnList.length + " marked dropped" : ""));
      out.applied = true;
      out.masterlist = view(roster);
      return out;
    };
    return input.apply ? H.idem(ctx, input.idempotencyKey, "uploadClassMasterlist", run) : run();
  }, { write: true });

  A.removeClassMasterlist = guard(function (ctx, classId, input) {
    var c = H.requireClass(ctx, classId), label = H.classLabel(ctx.state, c);
    H.authorize(ctx, "class.update", label);
    CM.mutate(function (s) {
      var cur = s.rosters[c.id];
      if (!cur) return;
      if (input && input.baseVersion != null && +input.baseVersion !== cur.version) throw err("VERSION_CONFLICT", "This class masterlist was changed somewhere else. Nothing was removed.");
      delete s.rosters[c.id];
    });
    H.audit(ctx.state, ctx.me, "class.masterlist.remove", label);
    return { removed: true };
  }, { write: true });
})(window.ExamApp);
