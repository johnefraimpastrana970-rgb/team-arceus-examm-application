/* Live (Supabase) adapter for the remaining Teacher Portal pages:
   Dashboard, My Subjects, Student Directory, Reports, Announcements,
   Appeal Center, Notifications, Activity History and Examination codes.
   Every figure comes from the server; nothing here is mocked. */
(function (ExamApp) {
  "use strict";

  if (!ExamApp.teacherApi || !ExamApp.portalAcademicApi || !ExamApp.portalAcademicApi.teacher ||
      typeof ExamApp.portalAcademicApi.teacher.portal !== "function") return;

  var P = ExamApp.portalAcademicApi.teacher.portal;
  var SEMESTER = { first: "First semester", second: "Second semester", summer: "Summer" };

  var ACTION_LABEL = {
    "auth.sign-in": "Signed in", "auth.sign-out": "Signed out",
    "class.created-from-load": "Created class from load out", "class.restored-from-load": "Restored class from load out",
    "class.edited-by-teacher": "Updated class", "class.removed-by-teacher": "Removed class",
    "class.students.imported": "Imported class students", "class.access-given": "Gave class access",
    "class.access-revoked": "Removed class access", "class-code.revealed": "Viewed class code",
    "class-code.rotated": "Changed class code", "class-code.revoked": "Turned off class code",
    "teacher.load.upload": "Uploaded load out", "teacher.class.remove": "Removed class",
    "schedule.created-from-load": "Created schedule from load out", "schedule.cancelled": "Cancelled schedule",
    "schedule.created": "Created schedule", "schedule.updated": "Updated schedule",
    "exam.created": "Created examination", "exam.saved": "Saved examination", "exam.duplicated": "Duplicated examination",
    "exam.submitted": "Marked examination ready", "exam.published": "Published examination", "exam.archived": "Archived examination",
    "exam.code.generate": "Generated exam code", "exam.code.reveal": "Viewed exam code", "exam.code.revoke": "Revoked exam code",
    "exam.code.activate": "Activated exam code", "exam.code.deactivate": "Deactivated exam code",
    "exam.file.upload": "Uploaded document", "exam.file.replace": "Replaced document", "exam.file.remove": "Removed document",
    "announcement.create": "Saved announcement", "announcement.update": "Edited announcement", "announcement.publish": "Published announcement",
    "announcement.pin": "Pinned announcement", "announcement.archive": "Archived announcement", "announcement.delete": "Deleted draft announcement",
    "announcement.file.upload": "Attached file to announcement", "announcement.file.remove": "Removed file from announcement",
    "subject.units": "Set subject units",
    "student.view": "Viewed student record", "student.access.teacher": "Uploaded student masterlist",
    "student.import.teacher": "Imported students", "student.added-to-masterlist": "Added student to masterlist",
    "student.enrolled-by-teacher": "Enrolled student", "class-masterlist.view": "Viewed class masterlist",
    "grade.saved": "Saved grade", "grade.finalized": "Finalized grade", "grade.released": "Released results",
    "report.view": "Viewed report", "appeal.submit": "Submitted appeal", "appeal.respond": "Answered appeal",
    "appeal.reopen-request": "Asked to reopen appeal", "appeal.file.upload": "Attached file to appeal",
    "appeal.student-start": "Started reviewing student appeal", "appeal.student-reply": "Replied to student appeal",
    "appeal.student-ask": "Asked student for information", "appeal.student-note": "Added internal appeal note",
    "appeal.student-resolve": "Resolved student appeal", "appeal.student-escalate": "Escalated appeal to Super Admin",
    "appeal.student-admin": "Wrote to Super Admin about appeal",
  };

  function label(action) {
    if (ACTION_LABEL[action]) return ACTION_LABEL[action];
    var s = String(action || "").replace(/[.\-_]+/g, " ").trim();
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : "Action";
  }
  function activityView(a) {
    return { id: a.id, action: a.action, label: label(a.action), target: a.target || "", result: a.result || "success", at: a.at };
  }
  function subjectView(s) {
    if (!s) return s;
    return Object.assign({}, s, { semester: SEMESTER[s.semester] || s.semester || "", description: s.description || "" });
  }
  function list(value) {
    if (!Array.isArray(value)) throw new ExamApp.ApiError("BAD_RESPONSE", "Supabase returned an invalid list.");
    return value;
  }

  /* ---- Announcements with attachments ------------------------------------
     Files are uploaded to Storage and registered per announcement after it
     exists. A new announcement with files is saved as a draft first, gets
     its files, and only then is published (or scheduled), so students never
     see it without its files. Editing uploads the new files before saving and
     replaces the old ones afterwards. */
  var A = ExamApp.portalAcademicApi.teacher;
  var MAX_FILES = 5;

  function annPayload(input, over) {
    return Object.assign({ id: input.id, classIds: input.classIds, title: input.title, body: input.body,
      publish: input.publish, publishAt: input.publishAt, pinned: !!input.pinned,
      baseVersion: input.baseVersion, idempotencyKey: input.idempotencyKey }, over || {});
  }
  function saveRaw(p) {
    return P("teacherPortalSaveAnnouncement", { p: p }).then(list);
  }
  function newFiles(input) {
    return (Array.isArray(input.attachments) ? input.attachments : [])
      .filter(function (f) { return f && f.file && typeof f.file.slice === "function"; })
      .map(function (f) { return { name: String(f.name || f.file.name || ""), blob: f.file }; });
  }
  function uploadAll(annId, files, keyBase) {
    var done = [];
    return files.reduce(function (chain, f, i) {
      return chain.then(function () {
        return A.uploadAnnouncementFile(annId, f, (keyBase + "_" + annId.slice(0, 8) + "_" + i).slice(0, 100)).then(function (r) {
          done.push(r);
        }, function (err) {
          err.fileName = f.name;
          err.uploaded = done;
          throw err;
        });
      });
    }, Promise.resolve()).then(function () { return done; });
  }
  function removeAll(ids) {
    return ids.reduce(function (chain, id) {
      return chain.then(function () { return A.removeAnnouncementFile(id).catch(function () { return null; }); });
    }, Promise.resolve());
  }
  function attachFailure(err, note) {
    return new ExamApp.ApiError("ATTACHMENT_FAILED",
      "“" + (err.fileName || "A file") + "” could not be attached: " + (err.message || err.code || "upload failed") + " " + note,
      { cause: err.code });
  }
  function fresh(ids) {
    return P("teacherPortalListAnnouncements").then(list).then(function (all) {
      return ids.map(function (id) { return all.filter(function (a) { return a.id === id; })[0]; }).filter(Boolean);
    });
  }

  function saveAnnouncement(input) {
    var files = newFiles(input);
    if (!files.length) return saveRaw(annPayload(input));
    if (files.length > MAX_FILES) {
      return Promise.reject(new ExamApp.ApiError("LIMIT", "An announcement can have up to " + MAX_FILES + " files."));
    }
    for (var i = 0; i < files.length; i++) {
      var problem = A.checkAnnouncementFile(files[i]);
      if (problem) return Promise.reject(problem);
    }
    var mode = input.publish || "now";
    if (!input.id && mode === "schedule" && !(Date.parse(input.publishAt) > Date.now())) {
      return Promise.reject(new ExamApp.ApiError("INVALID_ANNOUNCEMENT", "Check the highlighted fields.",
        { issues: [{ field: "publishAt", message: "Choose a publishing time in the future." }] }));
    }
    var keyBase = String(input.idempotencyKey || ExamApp.teacherApi.idempotencyKey("ann")).slice(0, 80) + "_f";

    if (input.id) {
      var old = (Array.isArray(input.replaceFileIds) ? input.replaceFileIds : []).filter(function (x) { return typeof x === "string"; });
      var removeFirst = old.length + files.length > MAX_FILES;   // the server keeps at most 5 files
      var uploaded = [];
      return (removeFirst ? removeAll(old) : Promise.resolve()).then(function () {
        return uploadAll(input.id, files, keyBase).then(function (r) { uploaded = r; }, function (err) {
          return removeAll((err.uploaded || []).map(function (f) { return f.id; })).then(function () {
            throw attachFailure(err, removeFirst ? "The old files were already removed; the text was not changed." : "The announcement was not changed.");
          });
        });
      }).then(function () {
        return saveRaw(annPayload(input)).catch(function (err) {
          return removeAll(uploaded.map(function (f) { return f.id; })).then(function () { throw err; });
        });
      }).then(function (saved) {
        return (removeFirst ? Promise.resolve() : removeAll(old)).then(function () {
          return fresh(saved.map(function (a) { return a.id; }));
        });
      });
    }

    // New: draft first, files, then publish each class's copy.
    return saveRaw(annPayload(input, mode === "draft" ? {} : { publish: "draft", publishAt: null })).then(function (drafts) {
      var posted = [];
      return drafts.reduce(function (chain, d) {
        return chain.then(function () {
          return uploadAll(d.id, files, keyBase).then(function () {
            if (mode === "draft") return null;
            return saveRaw({ id: d.id, title: input.title, body: input.body, publish: mode, publishAt: input.publishAt,
              pinned: !!input.pinned, baseVersion: d.version }).then(function () { posted.push(d.classLabel); });
          }, function (err) {
            throw attachFailure(err, (posted.length ? "Posted to " + posted.join(", ") + ". " : "") +
              "The rest " + (mode === "draft" ? "stays" : "was kept") + " as a draft: open it, attach the file again" +
              (mode === "draft" ? "." : " and publish."));
          });
        });
      }, Promise.resolve()).then(function () {
        return fresh(drafts.map(function (d) { return d.id; }));
      });
    });
  }

  ExamApp.teacherApi.registerPartialAdapter("live", {
    // Dashboard + subjects
    listSubjects: function () {
      return P("teacherPortalListSubjects").then(function (v) { return list(v).map(subjectView); });
    },
    getSubject: function (token, subjectId) {
      return P("teacherPortalGetSubject", { p_subject_id: String(subjectId || "") }).then(function (d) {
        return Object.assign({}, d, { subject: subjectView(d.subject) });
      });
    },
    getDashboard: function (token, opts) {
      return P("teacherPortalDashboard", { p_subject_id: (opts && opts.subjectId) || null }).then(function (d) {
        return Object.assign({}, d, { activity: list(d.activity || []).map(activityView) });
      });
    },
    getUnreadCount: function () {
      return P("teacherPortalUnreadCount");
    },

    // Notifications + activity
    listNotifications: function (token, opts) {
      return P("teacherPortalListNotifications", { p_type: (opts && opts.type) || null, p_unread: !!(opts && opts.unread) }).then(list);
    },
    markNotificationsRead: function (token, ids) {
      return P("teacherPortalMarkNotificationsRead", { p_ids: ids === "all" ? "all" : (Array.isArray(ids) ? ids : []) });
    },
    listActivity: function (token, opts) {
      opts = opts || {};
      return P("teacherPortalListActivity", {
        p_page: opts.page || 1, p_page_size: opts.pageSize || (ExamApp.teacherConfig && ExamApp.teacherConfig.pageSize) || 20,
        p_group: opts.action || null, p_result: opts.result || null,
      }).then(function (r) { return Object.assign({}, r, { items: list(r.items).map(activityView) }); });
    },

    // Announcements
    listAnnouncements: function () {
      return P("teacherPortalListAnnouncements").then(list);
    },
    saveAnnouncement: function (token, input) {
      return saveAnnouncement(input || {});
    },
    setAnnouncementPinned: function (token, id, pinned) {
      return P("teacherPortalPinAnnouncement", { p_id: id, p_pinned: !!pinned });
    },
    archiveAnnouncement: function (token, id) {
      return P("teacherPortalArchiveAnnouncement", { p_id: id });
    },
    deleteAnnouncement: function (token, id) {
      return P("teacherPortalDeleteAnnouncement", { p_id: id }).then(function (out) {
        return A.deleteAnnouncementObjects(out.paths || []).then(function () { return { deleted: true }; });
      });
    },
    getAnnouncementFile: function (token, file) {
      return A.getAnnouncementFile(file);
    },
    setSubjectUnits: function (token, items) {
      return P("teacherPortalSetSubjectUnits", { p: (Array.isArray(items) ? items : []).map(function (i) {
        return { subjectId: String((i && i.subjectId) || ""), units: i && i.units != null ? String(i.units) : "" };
      }) });
    },

    // Students
    listStudents: function (token, opts) {
      opts = opts || {};
      return P("teacherPortalListStudents", { p: {
        classId: opts.classId || null, q: opts.q || "", status: opts.status || "", sort: opts.sort || "name",
        page: opts.page || 1, pageSize: opts.pageSize || (ExamApp.teacherConfig && ExamApp.teacherConfig.pageSize) || 20,
      } });
    },
    getStudent: function (token, studentNo) {
      return P("teacherPortalGetStudent", { p_student_no: String(studentNo || "") });
    },

    // Reports
    getReport: function (token, opts) {
      opts = opts || {};
      return P("teacherPortalReport", { p_subject_id: String(opts.subjectId || ""), p_class_id: opts.classId || null });
    },

    // My appeals (this teacher → Super Admin)
    getAppealOptions: function () {
      return P("teacherPortalMyAppealOptions").then(function (v) { list(v.categories); list(v.classes); list(v.terms); return v; });
    },
    listAppeals: function () {
      return P("teacherPortalMyAppeals").then(list);
    },
    getAppeal: function (token, reference) {
      return P("teacherPortalMyAppeal", { p_reference: String(reference || "") });
    },
    submitAppeal: function (token, input) {
      return P("teacherPortalSendMyAppeal", { p: input || {} });
    },
    respondToAppeal: function (token, reference, input) {
      return P("teacherPortalReplyMyAppeal", {
        p_reference: String(reference || ""), p_message: (input && input.message) || "", p_idempotency_key: input && input.idempotencyKey,
      });
    },
    requestAppealReopen: function (token, reference, reason) {
      return P("teacherPortalReopenMyAppeal", { p_reference: String(reference || ""), p_reason: String(reason || "") });
    },

    // Student appeals assigned to this teacher
    listStudentAppeals: function (token, opts) {
      opts = opts || {};
      return P("teacherPortalStudentAppeals", { p: {
        view: opts.view || "action", kind: opts.kind || "", q: opts.q || "", page: String(opts.page || 1),
        pageSize: String(opts.pageSize || (ExamApp.teacherConfig && ExamApp.teacherConfig.pageSize) || 20),
      } }).then(function (r) { list(r.items); return r; });
    },
    getStudentAppeal: function (token, reference) {
      return P("teacherPortalStudentAppeal", { p_reference: String(reference || "") });
    },
    actOnStudentAppeal: function (token, input) {
      input = input || {};
      return P("teacherPortalStudentAppealAction", { p: {
        reference: String(input.reference || ""), action: String(input.action || ""), message: String(input.message || ""),
        version: input.version, idempotencyKey: input.idempotencyKey,
      } });
    },
    uploadAppealFile: function (token, appealId, messageId, file, idempotencyKey) {
      return A.uploadAppealFile(appealId, messageId, file, idempotencyKey);
    },
    getAppealFile: function (token, file) {
      return A.getAppealFile(file);
    },

    // Examination codes
    listExamCodes: function (token, examId) {
      return P("teacherListExamCodes", { p_exam_id: examId }).then(list);
    },
    generateExamCode: function (token, examId, input) {
      input = input || {};
      return P("teacherGenerateExamCode", { p_exam_id: examId, p: {
        expiresAt: input.expiresAt || null, singleUse: !!input.singleUse,
        maxUses: input.maxUses == null || input.maxUses === "" ? null : String(input.maxUses),
        idempotencyKey: input.idempotencyKey,
      } });
    },
    revealExamCode: function (token, codeId) {
      return P("teacherRevealExamCode", { p_code_id: codeId });
    },
    setExamCodeActive: function (token, codeId, active) {
      return P("teacherSetExamCodeActive", { p_code_id: codeId, p_active: !!active });
    },
    revokeExamCode: function (token, codeId) {
      return P("teacherRevokeExamCode", { p_code_id: codeId });
    },
  });
})(window.ExamApp);
