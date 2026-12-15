/* ==========================================================================
   TEACHER ACCESS — Class Management.
   classes.html          → active / archived classes
   classes.html?id=<id>  → one class (roster, schedules, exams, activity)
   Creating a class needs the institutional "createClass" permission and an
   assigned subject; the server rejects duplicates (same subject + section)
   across ALL teachers. Archiving keeps every record (nothing is deleted).
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.teacherApi, T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui;
  var R = ExamApp.teacherConfig.routes;

  function emptyNode(title, text) { var d = h("div"); T.empty(d, title, text); return d; }

  /* ---- list -------------------------------------------------------------- */

  function list(ctx) {
    if (ctx.session.identitySession) {
      liveList(ctx);
      return;
    }
    var canCreate = ExamApp.teacherPolicy.can(ctx.profile, "class.create");
    var view = T.param("view") === "archived" ? "archived" : "active";
    ctx.root.appendChild(T.pageHead("Classes", "Your class sections. Only classes in your assigned subjects are shown.",
      [canCreate ? T.btn("New class", { primary: true, onClick: function () { createDialog(ctx, reload); } }) : null]));
    if (!canCreate) ctx.root.appendChild(h("p", { class: "text-muted t-note" }, ["Creating classes needs the department's permission. ",
      h("a", { href: R.appeals + "?new=permission" }, "Request it in the Appeal Center"), "."]));
    ctx.root.appendChild(T.chips([["active", "Active"], ["archived", "Archived"]], view, function (v) { view = v; T.setParam("view", v === "archived" ? v : ""); reload(); }, "Class status"));
    var box = h("div");
    ctx.root.appendChild(box);

    function reload() {
      T.loadRegion(box, "Loading classes", function () {
        return api.listClasses(ctx.token, { archived: view === "archived" }).then(function (cls) {
          box.innerHTML = "";
          if (!cls.length) return T.empty(box, view === "archived" ? "No archived classes" : "No active classes", view === "archived" ? "Classes you archive are kept here with all their records." : "Classes in your assigned subjects appear here.");
          box.appendChild(h("ul", { class: "t-cards" }, cls.map(function (c) {
            return h("li", { class: "t-card cut-frame" }, [
              h("div", { class: "t-card__top" }, [h("p", { class: "cr-eyebrow" }, c.subjectCode), T.statusChip(c.status === "archived" ? "archived" : c.availability === "open" ? "open" : "closed")]),
              h("h2", { class: "t-card__title" }, h("a", { href: R.classes + "?id=" + encodeURIComponent(c.id) }, c.section)),
              h("p", { class: "text-muted t-card__desc" }, c.subjectTitle),
              h("dl", { class: "t-card__facts" }, [
                h("div", null, [h("dt", null, "Students"), h("dd", null, String(c.studentCount))]),
                h("div", null, [h("dt", null, "Exams"), h("dd", null, String(c.examCount))]),
                h("div", null, [h("dt", null, "Schedule"), h("dd", null, c.schedule || "Not set")]),
              ]),
            ]);
          })));
        });
      });
    }
    reload();
  }

  function liveList(ctx) {
    var view = T.param("view") === "archived" ? "archived" : "active";
    ctx.root.appendChild(T.pageHead("Academic classes", "Your official class assignments. Manage enrollment codes, and list, import or export each class's students."));
    ctx.root.appendChild(T.chips([["active", "Active"], ["archived", "Closed"]], view, function (v) {
      view = v;
      T.setParam("view", v === "archived" ? v : "");
      reload();
    }, "Class status"));
    var box = h("div");
    ctx.root.appendChild(box);

    function codeActions(c, target) {
      if (!c.classId || c.assignmentStatus !== "active" || c.classStatus !== "active") return;
      var output = h("p", { class: "t-note", hidden: true });
      function showCode(code) {
        output.textContent = "Class code: " + code;
        output.hidden = false;
      }
      function run(button, operation) {
        button.disabled = true;
        operation().then(function (code) {
          if (typeof code === "string") showCode(code);
          T.announce(typeof code === "string" ? "Class code is ready. Share it only with eligible students." : "Class code revoked.");
          if (typeof code !== "string") reload();
        }).catch(function (err) {
          T.showError(ctx.alert, err);
        }).then(function () { button.disabled = false; });
      }
      var buttons = [];
      if (c.codeActive) {
        buttons.push(T.btn("Reveal code", { onClick: function (event) {
          run(event.currentTarget, function () { return ExamApp.portalAcademicApi.teacher.revealClassCode(c.classId); });
        } }));
      }
      buttons.push(T.btn(c.codeActive ? "Replace code" : "Generate code", { onClick: function (event) {
        var button = event.currentTarget;
        T.confirm({
          title: c.codeActive ? "Replace this class code?" : "Generate a class code?",
          message: c.codeActive
            ? "The old code will stop working immediately. Students already enrolled will keep their enrollment."
            : "The new code lets eligible students request enrollment in this class.",
          confirmLabel: c.codeActive ? "Replace code" : "Generate code",
          danger: !!c.codeActive,
        }).then(function (yes) {
          if (yes) run(button, function () {
            return ExamApp.portalAcademicApi.teacher.rotateClassCode(c.classId);
          });
        });
      } }));
      if (c.codeActive) {
        buttons.push(T.btn("Revoke code", { danger: true, onClick: function (event) {
          var button = event.currentTarget;
          T.confirm({
            title: "Revoke this class code?",
            message: "Students will no longer be able to use this code to request enrollment.",
            confirmLabel: "Revoke code",
            danger: true,
          }).then(function (yes) {
            if (yes) run(button, function () {
              return ExamApp.portalAcademicApi.teacher.revokeClassCode(c.classId).then(function () { return null; });
            });
          });
        } }));
      }
      target.appendChild(h("div", { class: "t-row-actions" }, buttons));
      target.appendChild(output);
    }

    var live = (ExamApp.portalAcademicApi && ExamApp.portalAcademicApi.teacher) || {};
    var SEM = { first: "1st semester", second: "2nd semester", summer: "Summer" };

    function editClass(c) {
      live.getClass(c.classId).then(function (d) {
        if (!d.detailsEditable) {
          return T.dialog({ title: d.subjectCode + " · " + d.section, eyebrow: "Class details",
            body: h("p", null, d.source === "teacher-load"
              ? "This class is not active, so its details cannot be changed."
              : "This class was assigned by the Super Admin, so its details are managed there. You can still change its meeting times in Schedules."),
            actions: [{ label: "Close" }, { label: "Open Schedules", primary: true, onClick: function () { window.location.href = R.schedules; } }] });
        }
        var lock = !d.identityEditable;
        var f = {
          subjectName: T.field({ label: "Subject name", value: d.subjectName, maxlength: 120 }),
          subjectCode: T.field({ label: "Subject code", value: d.subjectCode, maxlength: 20 }),
          program: T.field({ label: "Program", value: d.program, maxlength: 80 }),
          yearLevel: T.field({ label: "Year level", type: "select", options: [["1", "1"], ["2", "2"], ["3", "3"], ["4", "4"], ["5", "5"], ["6", "6"]], value: String(d.yearLevel) }),
          section: T.field({ label: "Section", value: d.section, maxlength: 40 }),
          academicYear: T.field({ label: "Academic year", value: d.academicYear, maxlength: 20, placeholder: "2026-2027" }),
          semester: T.field({ label: "Semester", type: "select", options: [["first", "1st semester"], ["second", "2nd semester"], ["summer", "Summer"]], value: d.semester }),
        };
        ["subjectCode", "program", "yearLevel", "section", "academicYear", "semester"].forEach(function (k) { f[k].input.disabled = lock; });
        T.dialog({ title: "Edit class", eyebrow: d.subjectCode + " · " + d.section, wide: true,
          lead: lock ? "Students are enrolled or examinations exist, so only the subject name can change. Subject code, program, year, section and term are locked."
                     : "Changing the section or term changes which students can join this class.",
          body: h("div", { class: "stack" }, [f.subjectName.wrap, h("div", { class: "t-form-grid" }, [f.subjectCode.wrap, f.program.wrap, f.yearLevel.wrap, f.section.wrap, f.academicYear.wrap, f.semester.wrap])]),
          actions: [{ label: "Cancel" }, { label: "Save changes", primary: true, onClick: function () {
            var input = { classId: d.classId, updatedAt: d.updatedAt, subjectName: f.subjectName.input.value.trim() };
            if (!lock) ["subjectCode", "program", "yearLevel", "section", "academicYear", "semester"].forEach(function (k) { input[k] = f[k].input.value.trim(); });
            return live.updateClass(input).then(function () { T.announce("Class updated."); reload(); }, function (err) {
              if (err && err.code === "VERSION_CONFLICT") reload();
              throw err;
            });
          } }] });
      }, function (err) { T.showError(ctx.alert, err); });
    }

    function removeClass(c) {
      live.getClass(c.classId).then(function (d) {
        if (!d.removable) {
          T.showError(ctx.alert, { message: d.source !== "teacher-load" ? "This class was assigned by the Super Admin. Only the Super Admin can remove it."
            : "This class has enrolled students or examinations, so it cannot be removed." }, { title: "Cannot remove" });
          return;
        }
        T.confirm({ title: "Remove " + d.subjectCode + " · " + d.section + "?", confirmLabel: "Remove class",
          message: "The class is closed, its code stops working and its meetings are cancelled. Nothing is deleted: upload it again in the Upload Center to restore it." })
          .then(function (yes) {
            if (!yes) return;
            live.removeClass(d.classId, d.updatedAt).then(function () { T.announce("Class removed."); reload(); },
              function (err) { T.showError(ctx.alert, err); reload(); });
          });
      }, function (err) { T.showError(ctx.alert, err); });
    }

    function reload() {
      T.loadRegion(box, "Loading academic classes", function () {
        return Promise.all([
          api.listClasses(ctx.token, { archived: view === "archived" }),
          live.listSchedules ? live.listSchedules().catch(function () { return null; }) : Promise.resolve(null),
        ]).then(function (r) {
          var classes = r[0], schedules = r[1];
          box.innerHTML = "";
          if (!classes.length) {
            return T.empty(box, view === "archived" ? "No closed classes" : "No active classes",
              view === "archived" ? "Classes you remove or that the Super Admin closes are kept here."
                : "Upload your load out in the Upload Center to create your classes, or wait for the Super Admin to assign them.");
          }
          box.appendChild(h("ul", { class: "t-cards" }, classes.map(function (c) {
            var status = c.classStatus || c.assignmentStatus;
            var details = h("div", { class: "t-card cut-frame" }, [
              h("div", { class: "t-card__top" }, [
                h("p", { class: "cr-eyebrow" }, c.subjectCode),
                T.statusChip(status),
              ]),
              h("h2", { class: "t-card__title" }, c.subjectTitle + " · " + c.section),
              h("p", { class: "text-muted t-card__desc" }, c.program + " · Year " + c.yearLevel),
              h("dl", { class: "t-card__facts" }, [
                h("div", null, [h("dt", null, "Academic year"), h("dd", null, c.academicYear)]),
                h("div", null, [h("dt", null, "Semester"), h("dd", null, SEM[c.semester] || c.semester)]),
                h("div", null, [h("dt", null, "Enrollment code"), h("dd", null, c.codeActive ? "Active" : "Not active")]),
              ]),
            ]);
            var mine = (schedules || []).filter(function (s) { return s.classId === c.classId && s.status === "active"; });
            if (schedules && c.classStatus === "active") {
              details.appendChild(h("p", { class: "t-cell-note" }, mine.length
                ? "Meets: " + mine.map(function (s) { return s.text + (s.location ? " · " + s.location : ""); }).join("; ")
                : "No meeting times yet."));
            }
            var isActive = c.classId && c.classStatus === "active" && c.assignmentStatus === "active";
            if (c.classId) {
              details.appendChild(h("div", { class: "t-row-actions" }, [
                ExamApp.teacherClassPanel ? h("a", { class: "btn btn--primary btn--sm", href: R.classes + "?id=" + encodeURIComponent(c.classId),
                  "aria-label": "Open class " + c.subjectCode + " " + c.section }, "Open class") : null,
                ExamApp.teacherTransfer ? T.btn("Students", { onClick: function () { ExamApp.teacherTransfer.classStudents(ctx, c); },
                  aria: "Students of " + c.subjectCode + " " + c.section }) : null,
                isActive ? T.btn("Edit class", { onClick: function () { editClass(c); }, aria: "Edit " + c.subjectCode + " " + c.section }) : null,
                isActive ? h("a", { class: "btn btn--ghost btn--sm", href: R.schedules + "?new=1&class=" + encodeURIComponent(c.classId) }, "Add meeting") : null,
                isActive ? T.btn("Remove", { danger: true, onClick: function () { removeClass(c); }, aria: "Remove " + c.subjectCode + " " + c.section }) : null,
              ]));
            }
            if (c.classStatus === "active" && c.assignmentStatus === "active") codeActions(c, details);
            return h("li", null, details);
          })));
        });
      });
    }
    reload();
  }

  function createDialog(ctx, done) {
    var sub = T.field({ label: "Subject", type: "select", options: [["", "Loading…"]] });
    var sec = T.field({ label: "Section", placeholder: "BSCE - 2C", hint: "Format: PROGRAM - YEAR+LETTER, e.g. BSCE - 2C." });
    var desc = T.field({ label: "Description (optional)", type: "textarea", rows: 3, maxlength: 1000 });
    var key = api.idempotencyKey("cls");
    api.listSubjects(ctx.token).then(function (subs) {
      sub.input.innerHTML = "";
      subs.forEach(function (s) { sub.input.appendChild(h("option", { value: s.id }, s.code + " — " + s.title)); });
    });
    T.dialog({ title: "New class", eyebrow: "Class Management", body: h("div", { class: "stack" }, [sub.wrap, sec.wrap, desc.wrap]),
      actions: [{ label: "Cancel" }, { label: "Create class", primary: true, onClick: function (d) {
        ui.setFieldError(sec.input, "");
        if (!sec.input.value.trim()) { ui.setFieldError(sec.input, "Enter the section."); sec.input.focus(); return true; }
        return api.createClass(ctx.token, { subjectId: sub.input.value, section: sec.input.value, description: desc.input.value, idempotencyKey: key })
          .then(function (c) { T.announce("Class " + c.subjectCode + " · " + c.section + " created."); done(); }, function (err) {
            if (err.details && err.details.field === "section") ui.setFieldError(sec.input, err.message);
            throw err;
          });
      } }] });
  }

  /* ---- detail ------------------------------------------------------------ */

  function detail(ctx, id) {
    var box = h("div");
    ctx.root.appendChild(box);
    function reload() {
      T.loadRegion(box, "Loading class", function () {
        return api.getClass(ctx.token, id).then(function (d) { render(ctx, box, d, reload); });
      });
    }
    reload();
  }

  function render(ctx, box, d, reload) {
    box.innerHTML = "";
    var c = d["class"];
    var archived = c.status === "archived";
    var canArchive = ExamApp.teacherPolicy.can(ctx.profile, "class.archive");
    document.title = d.label + " · Classes · Teacher Portal";
    box.appendChild(T.pageHead(d.label, c.subjectTitle, [
      h("a", { class: "btn btn--ghost btn--sm", href: R.classes }, "All classes"),
      !archived ? T.btn("Edit details", { onClick: function () { editDialog(ctx, c, reload); } }) : null,
      canArchive ? T.btn(archived ? "Restore class" : "Archive class", { danger: !archived, onClick: function () { toggleArchive(ctx, c, reload); } }) : null,
    ]));
    box.appendChild(h("nav", { class: "t-quick", "aria-label": "Related" }, [
      h("a", { class: "btn btn--ghost btn--sm", href: T.links.subject(c.subjectId) }, c.subjectCode + " subject"),
      h("a", { class: "btn btn--ghost btn--sm", href: T.links.students(c.id) }, "Students"),
      !archived ? h("a", { class: "btn btn--ghost btn--sm", href: R.schedules + "?new=1&class=" + encodeURIComponent(c.id) }, "Add schedule") : null,
      !archived ? h("a", { class: "btn btn--ghost btn--sm", href: R.announcements + "?new=1" }, "Post announcement") : null,
      h("a", { class: "btn btn--ghost btn--sm", href: T.links.report(c.subjectId) }, "Report"),
    ]));
    box.appendChild(T.kv([["Status", T.statusChip(c.status)], ["Availability", archived ? "Closed (archived)" : c.availability === "open" ? "Open to students" : "Closed"],
      ["Enrolled students", String(c.studentCount)], ["Schedule", c.schedule || "Not set"], ["Description", c.description || "—"], ["Created", ui.formatDate(c.createdAt)]]));

    if (ExamApp.classMasterlistUI) box.appendChild(ExamApp.classMasterlistUI.section(ctx, c, reload));

    var roster = d.students;
    var cols = [
      { label: "Student no.", render: function (s) { return s.studentNo; } },
      { label: "Name", render: function (s) { return s.fullName; } },
      { label: "Program", render: function (s) { return s.program + " · Year " + s.yearLevel; } },
      { label: "Gmail", render: function (s) { return s.gmail; } },
      { label: "Status", render: function (s) { return T.statusChip(s.enrollmentStatus); } },
    ];
    if (roster.length && "phone" in roster[0]) cols.splice(4, 0, { label: "Phone", render: function (s) { return s.phone; } });
    box.appendChild(T.section("Students (" + roster.length + ")", roster.length ? T.table(cols, roster, { label: "Class roster" }) : emptyNode("No students", "Upload a class masterlist above to admit students who match the registrar's masterlist."),
      { actions: [h("a", { class: "btn btn--ghost btn--sm", href: R.students + "?class=" + encodeURIComponent(c.id) }, "Open in Student Directory")] }));

    box.appendChild(T.section("Schedules", d.schedules.length ? T.table([
      { label: "Meeting", render: function (s) { return s.text; } },
      { label: "Mode", render: function (s) { return s.mode === "online" ? "Online" : "Classroom"; } },
      { label: "Location", render: function (s) { return s.location; } },
      { label: "Status", render: function (s) { return T.statusChip(s.status); } },
    ], d.schedules, { label: "Schedules" }) : emptyNode("No schedule", "Add meeting times in Schedules."),
    { actions: [h("a", { class: "btn btn--ghost btn--sm", href: R.schedules }, "Manage schedules")] }));

    box.appendChild(T.section("Examinations", d.exams.length ? T.table([
      { label: "Title", render: function (e) { return h("a", { href: T.links.exam(e) }, e.title); } },
      { label: "Type", render: function (e) { return e.type; } },
      { label: "Opens", render: function (e) { return e.availableAt ? T.dayTime(e.availableAt) : "Not set"; } },
      { label: "Status", render: function (e) { return T.statusChip(e.status); } },
      { label: "Open", render: function (e) {
        return h("div", { class: "t-row-actions" }, [
          h("a", { class: "btn btn--ghost btn--sm", href: T.links.examPreview(e.id) }, "Preview"),
          e.status === "published" || e.status === "archived" ? h("a", { class: "btn btn--ghost btn--sm", href: T.links.grades(e.id) }, "Grades") : null,
          (e.status === "approved" || e.status === "published") && ExamApp.teacherPolicy.can(ctx.profile, "exam.code") ? h("a", { class: "btn btn--ghost btn--sm", href: T.links.codes(e.id) }, "Codes") : null,
        ]);
      } },
    ], d.exams, { label: "Examinations" }) : emptyNode("No examinations", "Create one in the Examination Center."),
    { actions: [!archived ? h("a", { class: "btn btn--ghost btn--sm", href: R.examEditor + "?class=" + encodeURIComponent(c.id) }, "New examination") : null] }));

    var act = h("ul", { class: "cr-activity" }, d.activity.map(function (a) {
      return h("li", { class: "cr-activity__item t-act" + (a.result === "success" ? "" : " t-act--denied") }, [
        h("span", null, a.label + ": " + a.target), h("time", { class: "cr-activity__time", datetime: a.at, title: ui.formatDate(a.at) }, T.relative(a.at))]);
    }));
    box.appendChild(T.section("Recent activity in this class", d.activity.length ? act : emptyNode("No activity yet", "Your actions for this class are recorded here.")));
  }

  function editDialog(ctx, c, done) {
    var desc = T.field({ label: "Description", type: "textarea", rows: 3, value: c.description, maxlength: 1000 });
    var av = T.field({ label: "Availability to students", type: "select", options: [["open", "Open"], ["closed", "Closed"]], value: c.availability });
    T.dialog({ title: "Edit " + c.subjectCode + " · " + c.section, eyebrow: "Class Management", body: h("div", { class: "stack" }, [desc.wrap, av.wrap]),
      actions: [{ label: "Cancel" }, { label: "Save", primary: true, onClick: function () {
        return api.updateClass(ctx.token, c.id, { description: desc.input.value, availability: av.input.value, baseVersion: c.version })
          .then(function () { T.announce("Class updated."); done(); }, conflict(done));
      } }] });
  }

  function toggleArchive(ctx, c, done) {
    var archiving = c.status !== "archived";
    T.confirm({ title: archiving ? "Archive " + c.section + "?" : "Restore " + c.section + "?", confirmLabel: archiving ? "Archive class" : "Restore class",
      message: archiving ? "Students lose access to the class and its active schedules are cancelled. All records (exams, grades, announcements) are kept and the class can be restored." : "The class becomes active again. Schedules stay cancelled until you add new ones." })
      .then(function (yes) {
        if (!yes) return;
        api.setClassArchived(ctx.token, c.id, archiving, { baseVersion: c.version }).then(function () {
          T.announce(archiving ? "Class archived." : "Class restored."); done();
        }, function (err) { T.showError(ctx.alert, err); if (err.code === "VERSION_CONFLICT") done(); });
      });
  }

  /* A version conflict reloads fresh data; the dialog stays open to show why. */
  function conflict(reload) {
    return function (err) {
      if (err.code === "VERSION_CONFLICT") { reload(); err.message += " The page now shows the latest version — make your change again."; }
      throw err;
    };
  }

  T.page("classes", function (ctx) {
    var id = T.param("id");
    if (id && ctx.session.identitySession && ExamApp.teacherClassPanel) ExamApp.teacherClassPanel.render(ctx, id);
    else if (id && !ctx.session.identitySession) detail(ctx, id);
    else list(ctx);
  });
})(window.ExamApp);
