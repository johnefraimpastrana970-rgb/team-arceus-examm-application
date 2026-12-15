/* ==========================================================================
   ⚠ TEACHER MOCK — appeals, notifications, activity history; registers the
   mock adapter and the dev-panel tools. FRONTEND SIMULATION ONLY.

   Appeals are reviewed by the institution's (future) Super Admin portal.
   That portal is NOT built here. In mock mode its decisions are simulated
   only from the dev panel and are labelled "Administrator (simulated)".
   Load order: teacher-mock.js → -academic → -exams → -grading → -posts → -support.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var M = ExamApp._teacherMock;
  if (!M) return;
  var H = M.H, A = M.adapter, guard = H.guard, err = H.err;
  var acfg = H.tcfg.appeals;

  /* ---- appeals ----------------------------------------------------------------- */

  function appealView(st, a) {
    var sub = a.subjectId && st.subjects[a.subjectId], c = a.classId && st.classes[a.classId];
    var cat = acfg.categories[a.category] ? { id: a.category, label: acfg.categories[a.category] } : null;
    return {
      reference: a.reference, category: a.category, categoryLabel: cat ? cat.label : a.category,
      subjectId: a.subjectId || null, subjectCode: sub ? sub.code : null,
      classId: a.classId || null, classLabel: c ? H.classLabel(st, c) : null,
      examId: a.examId || null, studentNo: a.studentNo || null,
      description: a.description, attachmentName: a.attachmentName || null,
      status: a.status, statusLabel: acfg.statuses[a.status] || a.status, submittedAt: a.submittedAt, updatedAt: a.updatedAt,
      adminResponse: a.adminResponse || null, canRespond: a.status === "info-requested",
      history: H.clone(a.history || []),
    };
  }

  function ownAppeal(ctx, ref) {
    var a = typeof ref === "string" && ctx.state.appeals.filter(function (x) { return x.reference === ref && x.teacherId === ctx.me; })[0];
    if (!a) throw H.notFound("That appeal");
    return a;
  }

  A.listAppeals = guard(function (ctx, opts) {
    H.authorize(ctx, "appeal.manage");
    var st = ctx.state, status = opts && opts.status;
    return st.appeals.filter(function (a) { return a.teacherId === ctx.me && (!status || a.status === status); })
      .sort(function (a, b) { return b.updatedAt.localeCompare(a.updatedAt); })
      .map(function (a) { return appealView(st, a); });
  });

  A.getAppeal = guard(function (ctx, ref) {
    H.authorize(ctx, "appeal.manage");
    return appealView(ctx.state, ownAppeal(ctx, ref));
  });

  A.submitAppeal = guard(function (ctx, input) {
    input = input || {};
    H.authorize(ctx, "appeal.manage");
    return H.idem(ctx, input.idempotencyKey, "submitAppeal", function () {
      var st = ctx.state, issues = [];
      var cat = Object.prototype.hasOwnProperty.call(acfg.categories, input.category) ? { id: input.category, label: acfg.categories[input.category] } : null;
      if (!cat) issues.push({ path: "category", message: "Choose a category." });
      var desc = H.str(input.description, acfg.descriptionMax + 1);
      if (desc.length < acfg.descriptionMin) issues.push({ path: "description", message: "Describe the issue in at least " + acfg.descriptionMin + " characters." });
      if (desc.length > acfg.descriptionMax) issues.push({ path: "description", message: "Keep the description under " + acfg.descriptionMax + " characters." });
      /* Optional references are untrusted lookups: they must be the teacher's own. */
      var subjectId = null, classId = null, examId = null, studentNo = null;
      if (input.subjectId) subjectId = H.requireSubject(ctx, input.subjectId).id;
      if (input.classId) {
        var c = H.requireClass(ctx, input.classId);
        if (subjectId && c.subjectId !== subjectId) throw H.notFound("That class");
        classId = c.id; subjectId = c.subjectId;
      }
      if (input.examId) { var e = H.requireExam(ctx, input.examId); examId = e.id; classId = e.classId; subjectId = st.classes[e.classId].subjectId; }
      if (input.studentNo) {
        var no = H.str(input.studentNo, 20), ids = H.ownClassIds(ctx, { archived: true });
        if (!st.enrollments.some(function (en) { return en.studentNo === no && ids.indexOf(en.classId) !== -1; })) throw H.notFound("That student");
        studentNo = no;
      }
      if (cat && cat.id === "record-correction" && !(examId && studentNo)) issues.push({ path: "examId", message: "A record correction needs the examination and the student number." });
      var att = input.attachmentName ? H.str(input.attachmentName, 120) : null;
      if (issues.length) throw err("VALIDATION", issues[0].message, { issues: issues });
      var ref;
      do { ref = "TAP-" + H.randomId(6); } while (st.appeals.some(function (a) { return a.reference === ref; }));
      var t = H.iso(H.now());
      var a = { reference: ref, teacherId: ctx.me, category: cat.id, subjectId: subjectId, classId: classId, examId: examId, studentNo: studentNo,
        description: desc, attachmentName: att, status: "submitted", submittedAt: t, updatedAt: t, adminResponse: null,
        history: [{ at: t, status: "submitted", by: "You", note: "Appeal submitted." }] };
      st.appeals.unshift(a);
      H.audit(st, ctx.me, "appeal.submit", ref + " · " + cat.label);
      H.notify(st, ctx.me, { type: "appeal", title: "Appeal " + ref + " submitted", body: cat.label + " · the administrator will review it.", appealRef: ref, read: true });
      return appealView(st, a);
    });
  }, { write: true });

  A.respondToAppeal = guard(function (ctx, ref, input) {
    input = input || {};
    H.authorize(ctx, "appeal.manage");
    var st = ctx.state, a = ownAppeal(ctx, ref);
    if (a.status !== "info-requested") throw err("NOT_ALLOWED", "You can reply only when the administrator has asked for more information.");
    var msg = H.str(input.message, acfg.descriptionMax);
    if (msg.length < 5) throw err("VALIDATION", "Write a short reply.");
    var t = H.iso(H.now());
    a.history.push({ at: t, status: "under-review", by: "You", note: msg + (input.attachmentName ? " (attachment: " + H.str(input.attachmentName, 120) + ")" : "") });
    a.status = "under-review"; a.updatedAt = t;
    H.audit(st, ctx.me, "appeal.respond", a.reference);
    return appealView(st, a);
  }, { write: true });

  /* ---- notifications -------------------------------------------------------------- */

  A.listNotifications = guard(function (ctx, opts) {
    var type = opts && opts.type;
    return ctx.state.notifications.filter(function (n) { return n.teacherId === ctx.me && (!type || n.type === type) && (!opts || !opts.unread || !n.read); })
      .sort(function (a, b) { return b.at.localeCompare(a.at); })
      .slice(0, 200).map(H.notificationView);
  });

  A.markNotificationsRead = guard(function (ctx, ids) {
    var st = ctx.state;
    st.notifications.forEach(function (n) {
      if (n.teacherId === ctx.me && (ids === "all" || (Array.isArray(ids) && ids.indexOf(n.id) !== -1))) n.read = true;
    });
    return { unread: st.notifications.filter(function (n) { return n.teacherId === ctx.me && !n.read; }).length };
  }, { write: true });

  /* ---- activity history (read-only) --------------------------------------------- */

  A.listActivity = guard(function (ctx, opts) {
    opts = opts || {};
    H.authorize(ctx, "activity.view");
    var size = Math.min(100, Math.max(5, +opts.pageSize || H.tcfg.pageSize));
    var group = opts.action ? String(opts.action) : "";
    var list = ctx.state.activity.filter(function (a) {
      if (a.actor !== ctx.me) return false;
      if (group && a.action.split(".")[0] !== group) return false;
      if (opts.result === "denied" && a.result.indexOf("denied") !== 0) return false;
      return true;
    });
    var pages = Math.max(1, Math.ceil(list.length / size));
    var page = Math.min(pages, Math.max(1, +opts.page || 1));
    return { items: list.slice((page - 1) * size, page * size).map(H.activityView), total: list.length, page: page, pageSize: size, pages: pages };
  });

  /* Stored files and subject units exist only on the live database. */
  A.getAnnouncementFile = function () {
    return Promise.reject(new ExamApp.ApiError("NOT_AVAILABLE", "Announcement files need the live database."));
  };
  A.setSubjectUnits = function () {
    return Promise.reject(new ExamApp.ApiError("NOT_AVAILABLE", "Subject units need the live database."));
  };

  ExamApp.teacherApi.registerAdapter("mock", A);

  /* ---- dev-panel tools (mock only, simulate other parties) -------------------- */

  var T = H.tools || {};
  ExamApp.mockTeacherTools = {
    inbox: function () { return H.load().inbox; },
    teachers: function () {
      var st = H.load();
      return Object.keys(st.teachers).map(function (k) {
        var t = st.teachers[k];
        return { employeeId: t.employeeId, fullName: t.fullName, status: t.status,
          subjects: st.assignments.filter(function (a) { return a.teacherId === k; }).map(function (a) { return st.subjects[a.subjectId].code; }) };
      });
    },
    isOutage: function () { return !!H.flags().outage; },
    setOutage: function (on) { H.setFlag("outage", on); },
    isFailingUploads: function () { return !!H.flags().failUploads; },
    setFailUploads: function (on) { H.setFlag("failUploads", on); },
    reset: function () {
      H.reset();
      if (T.resetPosts) T.resetPosts();
      /* Class masterlists belong to teacher classes; the central masterlist itself is the Super Admin's. */
      if (ExamApp.centralMasterlist) ExamApp.centralMasterlist.mutate(function (s) { s.rosters = {}; });
    },
    simulateStudentJoin: T.simulateStudentJoin,
    codeSamples: T.codeSamples,
    pendingExams: T.pendingExams,
    decideExam: T.decideExam,
    openAppeals: function () {
      var st = H.load();
      return st.appeals.filter(function (a) { return ["submitted", "under-review"].indexOf(a.status) !== -1; })
        .map(function (a) { return { reference: a.reference, teacherId: a.teacherId, category: a.category, status: a.status }; });
    },
    /* Simulated administrator decision (the real one happens in the Super Admin portal). */
    setAppealStatus: function (ref, status, response) {
      var st = H.load();
      var a = st.appeals.filter(function (x) { return x.reference === ref; })[0];
      if (!a || !Object.prototype.hasOwnProperty.call(acfg.statuses, status)) return false;
      var t = H.iso(H.now());
      var note = response || { "under-review": "Assigned for review.", "info-requested": "Please provide more details.", approved: "Approved.", rejected: "Not approved.", resolved: "Resolved." }[status] || "";
      a.status = status; a.updatedAt = t;
      if (status !== "under-review") a.adminResponse = note;
      a.history.push({ at: t, status: status, by: "Administrator (simulated)", note: note });
      var label = { "under-review": "is under review", "info-requested": "needs more information", approved: "was approved", rejected: "was not approved", resolved: "was resolved" }[status] || status;
      H.notify(st, a.teacherId, { type: "appeal", priority: status === "info-requested" ? "high" : "normal", title: "Appeal " + a.reference + " " + label, body: note, appealRef: a.reference });
      H.save(st);
      return true;
    },
    /* Simulated institutional notice to every active teacher. */
    sendAdminNotice: function (title, body) {
      var st = H.load();
      Object.keys(st.teachers).forEach(function (k) { if (st.teachers[k].status === "active") H.notify(st, k, { type: "admin", priority: "high", title: title, body: body }); });
      H.save(st);
    },
  };
})(window.ExamApp);
