/* Live Student class enrollment and class announcements adapter. Other classroom features fail closed until migrated. */
(function (ExamApp) {
  "use strict";

  if (!ExamApp.classroom || !ExamApp.portalAcademicApi) return;

  var student = ExamApp.portalAcademicApi.student;

  /* One enrolled class, built only from the student's own live class list
     (student_list_academic_classes). The join code is not included: only the
     class's teacher can reveal it. */
  function classDetail(summary) {
    return {
      id: summary.id,
      title: summary.title,
      subjectCode: summary.subjectCode,
      section: summary.section,
      instructor: { name: summary.instructorName },
      term: summary.description,
      code: "",
      schedule: "",
      room: "",
      description: summary.about || "",          // written by the teacher (class design)
      tagline: summary.tagline || "",
      theme: summary.theme,
      glyph: summary.glyph,
      demo: false,
      live: true,
      membership: { archived: false, joinedAt: summary.joinedAt, role: "Student", via: "Class code" },
    };
  }

  /* People tab: names only (student_get_class_people). */
  function people(p) {
    return {
      instructors: p.instructors.map(function (i) {
        return { name: String(i.name || "Instructor"), role: String(i.role || "Instructor"), department: String(i.department || ""), email: "", officeHours: "" };
      }),
      students: p.students.map(function (s) {
        return { name: String(s.name || ""), isYou: !!s.isYou, studentId: s.isYou ? String(s.studentId || "") : "" };
      }),
      total: p.total,
    };
  }

  /* Announcements: published posts of the student's own classes. Showing
     them marks them read (the teacher sees "read by N of M"); each
     attachment downloads through Storage, which re-checks access. */
  function postView(a) {
    return {
      id: a.id,
      classId: a.classId,
      classTitle: a.classTitle,
      subjectCode: a.subjectCode,
      type: "announcement",
      title: a.title,
      body: a.body,
      author: a.author,
      postedAt: a.postedAt,
      pinned: !!a.pinned,
      read: !!a.read,
      examId: null,
      attachments: (a.attachments || []).map(function (f) {
        return { id: f.id, name: f.name, type: f.type, size: f.size,
          download: function () { return student.getAnnouncementFile(f); } };
      }),
    };
  }

  function markShown(list) {
    var unread = list.filter(function (a) { return !a.read; }).map(function (a) { return a.id; });
    if (unread.length) student.markAnnouncementsRead(unread).catch(function () { /* counted next time */ });
  }

  function announcements(classId, limit) {
    return student.listAnnouncements(classId, limit).then(function (list) {
      markShown(list);
      return list.map(postView);
    });
  }

  /* Notifications (student_list_notifications). An invitation the student
     has not accepted opens My appeals, where it can be answered. */
  function noteView(n) {
    return {
      id: n.id, type: n.type, priority: n.priority, title: n.title, body: n.body, at: n.at, read: !!n.read,
      link: n.type === "appeal" ? { kind: "appeal", reference: n.appealOpen ? n.appealRef : null }
        : n.classId ? { kind: "class", classId: n.classId } : null,
    };
  }

  ExamApp.classroom.registerPartialAdapter("live", {
    listNotifications: function () {
      return student.listNotifications().then(function (list) { return list.map(noteView); });
    },
    markNotificationsRead: function (token, ids) {
      return student.markNotificationsRead(ids);
    },
    getStream: function (token, classId) {
      return announcements(classId, 50);
    },
    listRecentPosts: function (token, opts) {
      return announcements(null, Math.min(Math.max((opts && opts.limit) || 5, 1), 20));
    },
    listClasses: function (token, opts) {
      return student.listClasses(opts);
    },
    getClass: function (token, classId) {
      return student.listClasses().then(function (list) {
        for (var i = 0; i < list.length; i++) {
          if (list[i].id === classId) return classDetail(list[i]);
        }
        throw new ExamApp.ApiError("NOT_ENROLLED",
          "This class is not on your account. Join it with the class code from your instructor.");
      });
    },
    getPeople: function (token, classId) {
      return student.getClassPeople(classId).then(people);
    },
    findClassByCode: function (token, code) {
      return student.findClassByCode(code);
    },
    joinClass: function (token, code) {
      return student.joinClass(code);
    },
  });
})(window.ExamApp);
