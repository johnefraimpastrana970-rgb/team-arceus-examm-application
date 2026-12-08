/* ==========================================================================
   ⚠ TEACHER MOCK — classes, schedules, announcements, student directory.
   FRONTEND SIMULATION ONLY (see teacher-mock.js). Every method resolves the
   class / student through the signed-in teacher's own records first.
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var M = ExamApp._teacherMock;
  if (!M) return;
  var H = M.H, A = M.adapter, guard = H.guard, err = H.err;

  /* ---- classes ------------------------------------------------------------- */

  function enrolledCount(st, classId) {
    return st.enrollments.filter(function (e) { return e.classId === classId && e.status === "enrolled"; }).length;
  }

  H.classSummary = function (ctx, c) {
    var st = ctx.state, sub = st.subjects[c.subjectId];
    return {
      id: c.id, subjectId: c.subjectId, subjectCode: sub.code, subjectTitle: sub.title, section: c.section,
      status: c.status, availability: c.availability, description: c.description || "", demoShared: !!c.demoShared,
      studentCount: enrolledCount(st, c.id),
      schedule: st.schedules.filter(function (s) { return s.classId === c.id && s.status === "active"; }).map(H.scheduleText).join("; "),
      examCount: st.exams.filter(function (e) { return e.classId === c.id && e.status !== "archived"; }).length,
      version: c.version, createdAt: c.createdAt,
    };
  };

  function pick(obj, fields) { var o = {}; fields.forEach(function (f) { if (obj[f] !== undefined) o[f] = obj[f]; }); return o; }

  /* Data minimisation: only the fields in policy.STUDENT_FIELDS leave the server. */
  function studentRecord(ctx, s, extra) {
    var fields = ctx.teacher.permissions.viewStudentContact ? H.policy.STUDENT_FIELDS_WITH_CONTACT : H.policy.STUDENT_FIELDS;
    return Object.assign(pick(s, fields), extra || {});
  }

  function sectionOk(v) { return /^[A-Z]{2,8} - \d[A-Z]$/.test(v); }

  A.listClasses = guard(function (ctx, opts) {
    var archived = !!(opts && opts.archived);
    return H.ownClasses(ctx, { archived: true }).filter(function (c) { return archived ? c.status === "archived" : c.status !== "archived"; })
      .map(function (c) { return H.classSummary(ctx, c); })
      .sort(function (a, b) { return (a.subjectCode + a.section).localeCompare(b.subjectCode + b.section); });
  });

  A.getClass = guard(function (ctx, classId) {
    var c = H.requireClass(ctx, classId);
    var st = ctx.state, label = H.classLabel(st, c);
    var students = st.enrollments.filter(function (e) { return e.classId === c.id; }).map(function (e) {
      return studentRecord(ctx, st.students[e.studentNo], { enrollmentStatus: e.status });
    }).sort(function (a, b) { return a.fullName.localeCompare(b.fullName); });
    return {
      "class": H.classSummary(ctx, c),
      students: students,
      schedules: st.schedules.filter(function (s) { return s.classId === c.id; }).map(scheduleView.bind(null, st)),
      exams: st.exams.filter(function (e) { return e.classId === c.id; }).map(function (e) { return H.examView(st, e); }),
      activity: st.activity.filter(function (a) { return a.actor === ctx.me && a.target.indexOf(c.section) !== -1; }).slice(0, 15).map(H.activityView),
      canCreate: H.policy.can(H.profileView(st, ctx.teacher), "class.create"),
      label: label,
    };
  });

  A.createClass = guard(function (ctx, input) {
    input = input || {};
    H.authorize(ctx, "class.create", "new class");
    var sub = H.requireSubject(ctx, input.subjectId);
    return H.idem(ctx, input.idempotencyKey, "createClass", function () {
      var section = H.str(input.section, 20).toUpperCase().replace(/\s*-\s*/, " - ");
      if (!sectionOk(section)) throw err("VALIDATION", "Enter the section as PROGRAM - YEAR+LETTER, e.g. BSCE - 2C.", { field: "section" });
      var st = ctx.state;
      /* Duplicate check across ALL teachers: one class per subject + section. */
      var dup = Object.keys(st.classes).map(function (k) { return st.classes[k]; })
        .filter(function (c) { return c.subjectId === sub.id && c.section === section && c.status !== "archived"; })[0];
      if (dup) throw err("DUPLICATE", sub.code + " · " + section + " already exists" + (dup.teacherId === ctx.me ? " in your classes." : " under another teacher. Use the Appeal Center if this is wrong."), { field: "section" });
      var c = { id: "cls-" + H.randomId(10).toLowerCase(), subjectId: sub.id, teacherId: ctx.me, section: section,
        status: "active", availability: "closed", description: H.str(input.description, 1000), version: 1, createdAt: H.iso(H.now()) };
      st.classes[c.id] = c;
      H.audit(st, ctx.me, "class.create", sub.code + " · " + section);
      return H.classSummary(ctx, c);
    });
  }, { write: true });

  A.updateClass = guard(function (ctx, classId, input) {
    input = input || {};
    H.authorize(ctx, "class.update");
    var c = H.requireClass(ctx, classId, { active: true });
    H.checkVersion(c, input.baseVersion, function (x) { return H.classSummary(ctx, x); });
    if (input.description != null) c.description = H.str(input.description, 1000);
    if (input.availability != null) {
      if (["open", "closed"].indexOf(input.availability) === -1) throw err("VALIDATION", "Availability must be open or closed.");
      c.availability = input.availability;
    }
    c.version++;
    H.audit(ctx.state, ctx.me, "class.update", H.classLabel(ctx.state, c));
    return H.classSummary(ctx, c);
  }, { write: true });

  A.setClassArchived = guard(function (ctx, classId, archived, opts) {
    H.authorize(ctx, "class.archive", classId);
    var c = H.requireClass(ctx, classId);
    H.checkVersion(c, opts && opts.baseVersion, function (x) { return H.classSummary(ctx, x); });
    var st = ctx.state, t = H.now();
    if (archived) {
      var open = st.exams.filter(function (e) { return e.classId === c.id && e.status === "published" && Date.parse(e.availableAt) <= t && Date.parse(e.deadline) > t; });
      if (open.length) throw err("CLASS_BUSY", "This class has an examination open right now (" + open[0].title + "). Archive it after the examination closes.");
      c.status = "archived"; c.availability = "closed";
      st.schedules.forEach(function (s) { if (s.classId === c.id && s.status === "active") { s.status = "cancelled"; s.version++; } });
    } else {
      var dup = Object.keys(st.classes).map(function (k) { return st.classes[k]; })
        .filter(function (x) { return x.id !== c.id && x.subjectId === c.subjectId && x.section === c.section && x.status !== "archived"; })[0];
      if (dup) throw err("DUPLICATE", "An active class with the same subject and section already exists.");
      c.status = "active";
    }
    c.version++;
    H.audit(st, ctx.me, archived ? "class.archive" : "class.restore", H.classLabel(st, c));
    return H.classSummary(ctx, c);
  }, { write: true });

  /* ---- schedules -------------------------------------------------------------- */

  function scheduleView(st, s) {
    var c = st.classes[s.classId];
    return { id: s.id, classId: s.classId, classLabel: H.classLabel(st, c), subjectTitle: st.subjects[c.subjectId].title,
      section: c.section, days: s.days.slice(), start: s.start, end: s.end, mode: s.mode, location: s.location,
      instructions: s.instructions || "", status: s.status, version: s.version, text: H.scheduleText(s) };
  }

  function minutes(hm) { var p = hm.split(":"); return +p[0] * 60 + +p[1]; }

  A.listSchedules = guard(function (ctx) {
    var ids = H.ownClassIds(ctx);
    return ctx.state.schedules.filter(function (s) { return ids.indexOf(s.classId) !== -1; })
      .map(scheduleView.bind(null, ctx.state))
      .sort(function (a, b) { return (a.status === b.status ? 0 : a.status === "active" ? -1 : 1) || (a.days[0] - b.days[0]) || a.start.localeCompare(b.start); });
  });

  /* Server-side validation + conflict detection, run inside the write lock
     so two simultaneous requests cannot both pass. */
  A.saveSchedule = guard(function (ctx, input) {
    input = input || {};
    H.authorize(ctx, "schedule.manage");
    return H.idem(ctx, input.idempotencyKey, "saveSchedule", function () {
      var st = ctx.state;
      var c = H.requireClass(ctx, input.classId, { active: true });
      var existing = null;
      if (input.id) {
        existing = st.schedules.filter(function (s) { return s.id === input.id; })[0];
        if (!existing || H.ownClassIds(ctx).indexOf(existing.classId) === -1) throw H.notFound("That schedule");
        if (existing.status === "cancelled") throw err("NOT_ALLOWED", "Cancelled schedules cannot be edited. Create a new one.");
        H.checkVersion(existing, input.baseVersion, scheduleView.bind(null, st));
      }
      var days = (Array.isArray(input.days) ? input.days : []).map(Number).filter(function (d, i, a) { return d >= 0 && d <= 6 && a.indexOf(d) === i; }).sort();
      var issues = [];
      if (!days.length) issues.push({ field: "days", message: "Choose at least one meeting day." });
      var re = /^([01]\d|2[0-3]):[0-5]\d$/;
      if (!re.test(input.start || "") || !re.test(input.end || "")) issues.push({ field: "start", message: "Enter valid start and end times." });
      else {
        var a = minutes(input.start), b = minutes(input.end);
        if (b <= a) issues.push({ field: "end", message: "The end time must be after the start time." });
        else if (b - a < 30) issues.push({ field: "end", message: "A meeting must be at least 30 minutes long." });
        if (a < 6 * 60 || b > 22 * 60) issues.push({ field: "start", message: "Meetings must be between 6:00 AM and 10:00 PM." });
      }
      if (["room", "online"].indexOf(input.mode) === -1) issues.push({ field: "mode", message: "Choose a classroom or an online meeting." });
      var location = H.str(input.location, 120);
      if (!location) issues.push({ field: "location", message: input.mode === "online" ? "Enter the online meeting room or link name." : "Enter the classroom." });
      if (issues.length) throw err("VALIDATION", issues[0].message, { issues: issues });

      var s0 = minutes(input.start), e0 = minutes(input.end);
      var conflicts = st.schedules.filter(function (s) {
        if (s.status !== "active" || (existing && s.id === existing.id)) return false;
        var other = st.classes[s.classId];
        if (!other || other.status === "archived") return false;
        var shareDay = s.days.some(function (d) { return days.indexOf(d) !== -1; });
        var overlap = minutes(s.start) < e0 && s0 < minutes(s.end);
        if (!shareDay || !overlap) return false;
        return s.classId === c.id || other.teacherId === ctx.me || (input.mode === "room" && s.mode === "room" && H.norm(s.location) === H.norm(location));
      }).map(function (s) {
        var other = st.classes[s.classId];
        var reason = s.classId === c.id ? "Same class" : other.teacherId === ctx.me ? "You teach another class at this time" : "Classroom already booked";
        return { scheduleId: s.id, classLabel: other.teacherId === ctx.me ? H.classLabel(st, other) : "Another class", text: H.scheduleText(s), location: s.location, reason: reason };
      });
      if (conflicts.length) {
        H.audit(st, ctx.me, existing ? "schedule.update" : "schedule.create", H.classLabel(st, c), "denied: schedule conflict");
        st._keepAudit = true;
        throw err("SCHEDULE_CONFLICT", "This schedule overlaps " + conflicts.length + " existing meeting" + (conflicts.length > 1 ? "s" : "") + ". Nothing was saved.", { conflicts: conflicts });
      }
      var rec = existing || { id: "sch-" + H.randomId(8).toLowerCase(), classId: c.id, teacherId: ctx.me, status: "active", version: 0 };
      rec.classId = c.id; rec.days = days; rec.start = input.start; rec.end = input.end; rec.mode = input.mode;
      rec.location = location; rec.instructions = H.str(input.instructions, 500); rec.version++;
      if (!existing) st.schedules.push(rec);
      H.audit(st, ctx.me, existing ? "schedule.update" : "schedule.create", H.classLabel(st, c) + " · " + H.scheduleText(rec));
      H.notify(st, ctx.me, { type: "schedule", title: (existing ? "Schedule changed: " : "Schedule added: ") + H.classLabel(st, c), body: H.scheduleText(rec) + " · " + location, classId: c.id });
      return scheduleView(st, rec);
    });
  }, { write: true });

  A.cancelSchedule = guard(function (ctx, scheduleId, opts) {
    H.authorize(ctx, "schedule.manage");
    var st = ctx.state;
    var s = st.schedules.filter(function (x) { return x.id === scheduleId; })[0];
    if (!s || H.ownClassIds(ctx).indexOf(s.classId) === -1) throw H.notFound("That schedule");
    H.checkVersion(s, opts && opts.baseVersion, scheduleView.bind(null, st));
    if (s.status === "cancelled") return scheduleView(st, s);
    s.status = "cancelled"; s.version++;
    H.audit(st, ctx.me, "schedule.cancel", H.classLabel(st, st.classes[s.classId]) + " · " + H.scheduleText(s));
    H.notify(st, ctx.me, { type: "schedule", title: "Schedule cancelled: " + H.classLabel(st, st.classes[s.classId]), body: H.scheduleText(s), classId: s.classId });
    return scheduleView(st, s);
  }, { write: true });

  /* ---- announcements ---------------------------------------------------------- */

  /* Scheduled announcements go live when their time comes (server clock). */
  H.tickHooks.push(function (st) {
    var changed = false, t = H.now();
    st.announcements.forEach(function (a) {
      if (a.status === "scheduled" && a.publishAt && Date.parse(a.publishAt) <= t) {
        a.status = "published"; a.version++; changed = true;
        var c = st.classes[a.classId];
        if (c) H.notify(st, c.teacherId, { type: "announcement", title: "Announcement published: " + a.title, body: H.classLabel(st, c), classId: a.classId, at: a.publishAt });
      }
    });
    return changed;
  });

  function annView(st, a) {
    return { id: a.id, classId: a.classId, classLabel: H.classLabel(st, st.classes[a.classId]), title: a.title, body: a.body,
      status: a.status, pinned: !!a.pinned, publishAt: a.publishAt, attachments: (a.attachments || []).slice(),
      reads: a.reads || 0, recipients: enrolledCount(st, a.classId), version: a.version, createdAt: a.createdAt, updatedAt: a.updatedAt };
  }

  function requireAnn(ctx, id) {
    var a = ctx.state.announcements.filter(function (x) { return x.id === id; })[0];
    if (!a || H.ownClassIds(ctx, { archived: true }).indexOf(a.classId) === -1) throw H.notFound("That announcement");
    return a;
  }

  A.listAnnouncements = guard(function (ctx) {
    var ids = H.ownClassIds(ctx, { archived: true });
    return ctx.state.announcements.filter(function (a) { return ids.indexOf(a.classId) !== -1; }).map(annView.bind(null, ctx.state))
      .sort(function (a, b) { return (b.pinned - a.pinned) || (b.publishAt || b.updatedAt).localeCompare(a.publishAt || a.updatedAt); });
  });

  A.saveAnnouncement = guard(function (ctx, input) {
    input = input || {};
    H.authorize(ctx, "announcement.manage");
    return H.idem(ctx, input.idempotencyKey, "saveAnnouncement", function () {
      var st = ctx.state, t = H.now();
      var title = H.str(input.title, 150), body = H.str(input.body, 5000);
      var issues = [];
      if (title.length < 3) issues.push({ field: "title", message: "Enter a title (at least 3 characters)." });
      if (!body) issues.push({ field: "body", message: "Enter the announcement text." });
      var mode = input.publish;
      if (["draft", "now", "schedule"].indexOf(mode) === -1) issues.push({ field: "publish", message: "Choose when to publish." });
      var pubAt = null;
      if (mode === "schedule") {
        pubAt = Date.parse(input.publishAt);
        if (!pubAt || pubAt <= t) issues.push({ field: "publishAt", message: "Choose a publication time in the future." });
        else if (pubAt - t > 120 * H.DAY) issues.push({ field: "publishAt", message: "Publication can be scheduled up to 120 days ahead." });
      }
      var attachments = (Array.isArray(input.attachments) ? input.attachments : []).slice(0, 5).map(function (f) {
        return { name: H.str(f.name, 120), size: Math.max(0, +f.size || 0) };
      });
      if (attachments.some(function (f) { return f.size > H.tcfg.uploads.maxBytes; })) issues.push({ field: "attachments", message: "Each attachment must be 20 MB or smaller." });
      var classIds = input.id ? null : (Array.isArray(input.classIds) ? input.classIds : []);
      if (classIds && !classIds.length) issues.push({ field: "classIds", message: "Choose at least one class." });
      if (issues.length) throw err("VALIDATION", issues[0].message, { issues: issues });

      var status = mode === "draft" ? "draft" : mode === "now" ? "published" : "scheduled";
      var publishAt = mode === "draft" ? null : mode === "now" ? H.iso(t) : H.iso(pubAt);

      if (input.id) {
        var a = requireAnn(ctx, input.id);
        H.requireClass(ctx, a.classId, { active: true });
        if (a.status === "archived") throw err("NOT_ALLOWED", "Archived announcements cannot be edited.");
        H.checkVersion(a, input.baseVersion, annView.bind(null, st));
        var wasPublished = a.status === "published";
        a.title = title; a.body = body; a.attachments = attachments; a.pinned = !!input.pinned;
        if (!wasPublished) { a.status = status; a.publishAt = publishAt; }
        a.version++; a.updatedAt = H.iso(t);
        H.audit(st, ctx.me, !wasPublished && status === "published" ? "announcement.publish" : "announcement.update", a.title + " · " + H.classLabel(st, st.classes[a.classId]));
        return [annView(st, a)];
      }
      return classIds.map(function (cid) {
        var c = H.requireClass(ctx, cid, { active: true });
        var a = { id: "ann-" + H.randomId(10).toLowerCase(), classId: c.id, title: title, body: body, status: status, pinned: !!input.pinned,
          publishAt: publishAt, attachments: attachments, reads: 0, version: 1, createdAt: H.iso(t), updatedAt: H.iso(t) };
        st.announcements.push(a);
        H.audit(st, ctx.me, status === "published" ? "announcement.publish" : "announcement.create", title + " · " + H.classLabel(st, c));
        return annView(st, a);
      });
    });
  }, { write: true });

  A.setAnnouncementPinned = guard(function (ctx, id, pinned) {
    H.authorize(ctx, "announcement.manage");
    var a = requireAnn(ctx, id);
    if (a.status === "archived") throw err("NOT_ALLOWED", "Archived announcements cannot be pinned.");
    a.pinned = !!pinned; a.version++; a.updatedAt = H.iso(H.now());
    H.audit(ctx.state, ctx.me, "announcement.pin", (pinned ? "Pinned " : "Unpinned ") + a.title);
    return annView(ctx.state, a);
  }, { write: true });

  A.archiveAnnouncement = guard(function (ctx, id) {
    H.authorize(ctx, "announcement.manage");
    var a = requireAnn(ctx, id);
    a.status = "archived"; a.pinned = false; a.version++; a.updatedAt = H.iso(H.now());
    H.audit(ctx.state, ctx.me, "announcement.archive", a.title);
    return annView(ctx.state, a);
  }, { write: true });

  A.deleteAnnouncement = guard(function (ctx, id) {
    H.authorize(ctx, "announcement.manage");
    var a = requireAnn(ctx, id);
    if (a.status !== "draft") throw err("NOT_ALLOWED", "Only drafts can be deleted. Published or scheduled announcements can be archived instead.");
    ctx.state.announcements = ctx.state.announcements.filter(function (x) { return x.id !== id; });
    H.audit(ctx.state, ctx.me, "announcement.delete", a.title);
    return { deleted: true };
  }, { write: true });

  /* ---- student directory --------------------------------------------------------- */

  function performance(st, studentNo, classIds) {
    var t = H.now();
    var exams = st.exams.filter(function (e) { return classIds.indexOf(e.classId) !== -1 && e.status === "published" && Date.parse(e.availableAt) <= t; });
    var taken = 0, pcts = [];
    exams.forEach(function (e) {
      var s = st.submissions.filter(function (x) { return x.examId === e.id && x.studentNo === studentNo; })[0];
      if (!s) return;
      taken++;
      if (s.status !== "needs-grading") pcts.push(H.scoreOf(e, s).score / Math.max(1, H.totalPoints(e)) * 100);
    });
    return { taken: taken, total: exams.length, average: pcts.length ? Math.round(pcts.reduce(function (a, b) { return a + b; }, 0) / pcts.length) : null };
  }

  A.listStudents = guard(function (ctx, opts) {
    opts = opts || {};
    H.authorize(ctx, "student.view");
    var st = ctx.state;
    var classIds = H.ownClassIds(ctx);
    if (opts.classId) { H.requireClass(ctx, opts.classId); classIds = [opts.classId]; }
    var byNo = {};
    st.enrollments.forEach(function (e) {
      if (classIds.indexOf(e.classId) === -1) return;
      var r = byNo[e.studentNo] || (byNo[e.studentNo] = { s: st.students[e.studentNo], classes: [] });
      r.classes.push({ classId: e.classId, label: H.classLabel(st, st.classes[e.classId]), status: e.status });
    });
    var q = H.norm(opts.q);
    var rows = Object.keys(byNo).map(function (no) {
      var r = byNo[no];
      var status = r.classes.some(function (c) { return c.status === "enrolled"; }) ? "enrolled" : r.classes[0].status;
      return studentRecord(ctx, r.s, { enrollmentStatus: status, classes: r.classes,
        participation: performance(st, no, r.classes.map(function (c) { return c.classId; })) });
    }).filter(function (r) {
      if (opts.status && r.enrollmentStatus !== opts.status) return false;
      return !q || [r.studentNo, r.fullName, r.gmail, r.section].some(function (v) { return H.norm(v).indexOf(q) !== -1; });
    });
    var sort = opts.sort || "name";
    rows.sort(function (a, b) {
      if (sort === "studentNo") return a.studentNo.localeCompare(b.studentNo);
      if (sort === "section") return a.section.localeCompare(b.section) || a.fullName.localeCompare(b.fullName);
      if (sort === "average") return ((b.participation.average == null ? -1 : b.participation.average) - (a.participation.average == null ? -1 : a.participation.average));
      return a.fullName.split(" ").pop().localeCompare(b.fullName.split(" ").pop()) || a.fullName.localeCompare(b.fullName);
    });
    var size = Math.min(100, Math.max(5, +opts.pageSize || H.tcfg.pageSize));
    var pages = Math.max(1, Math.ceil(rows.length / size));
    var page = Math.min(pages, Math.max(1, +opts.page || 1));
    return { items: rows.slice((page - 1) * size, page * size), total: rows.length, page: page, pageSize: size, pages: pages };
  });

  A.getStudent = guard(function (ctx, studentNo) {
    H.authorize(ctx, "student.view");
    var st = ctx.state;
    var classIds = H.ownClassIds(ctx, { archived: true });
    var ens = st.enrollments.filter(function (e) { return e.studentNo === studentNo && classIds.indexOf(e.classId) !== -1; });
    if (typeof studentNo !== "string" || !ens.length) throw H.notFound("That student");
    var s = st.students[studentNo], t = H.now();
    H.audit(st, ctx.me, "student.view", studentNo);
    ctx.dirty = true;
    return {
      student: studentRecord(ctx, s, { enrollmentStatus: ens.some(function (e) { return e.status === "enrolled"; }) ? "enrolled" : ens[0].status }),
      subjects: ens.map(function (en) {
        var c = st.classes[en.classId];
        var exams = st.exams.filter(function (e) { return e.classId === c.id && e.status === "published"; }).map(function (e) {
          var sub = st.submissions.filter(function (x) { return x.examId === e.id && x.studentNo === studentNo; })[0];
          var total = H.totalPoints(e);
          var row = { examId: e.id, title: e.title, type: e.type, availableAt: e.availableAt, total: total };
          if (sub) {
            var sc = H.scoreOf(e, sub);
            row.state = "submitted"; row.submittedAt = sub.submittedAt; row.gradeStatus = sub.status; row.released = !!sub.released;
            row.score = sub.status === "needs-grading" ? null : sc.score;
            row.percentage = row.score == null ? null : Math.round(row.score / Math.max(1, total) * 100);
          } else row.state = Date.parse(e.availableAt) > t ? "upcoming" : Date.parse(e.deadline) < t ? "missing" : "open";
          return row;
        }).sort(function (a, b) { return a.availableAt.localeCompare(b.availableAt); });
        return { classId: c.id, classLabel: H.classLabel(st, c), subjectTitle: st.subjects[c.subjectId].title,
          enrollmentStatus: en.status, classArchived: c.status === "archived", exams: exams,
          summary: performance(st, studentNo, [c.id]) };
      }),
    };
  });
})(window.ExamApp);
