/* ==========================================================================
   TEACHER ACCESS — My Subjects.
   Only OFFICIALLY assigned subjects (the server filters them). Teachers can
   read assignments but never create or change them: a wrong assignment is
   reported through the Appeal Center.
   subjects.html            → all assigned subjects
   subjects.html?id=<id>    → one subject (re-authorized by the server)
   ========================================================================== */
(function (ExamApp) {
  "use strict";

  var api = ExamApp.teacherApi, T = ExamApp.teacherUI, h = T.h, ui = ExamApp.ui;
  var R = ExamApp.teacherConfig.routes;

  function list(ctx) {
    ctx.root.appendChild(T.pageHead("My Subjects", "Subjects officially assigned to you for " + ctx.profile.academicYear + ", " + ctx.profile.semester + ".",
      [h("a", { class: "btn btn--ghost btn--sm", href: R.appeals + "?new=subject-assignment" }, "Report a wrong assignment")]));
    var box = h("div");
    ctx.root.appendChild(box);
    T.loadRegion(box, "Loading subjects", function () {
      return api.listSubjects(ctx.token).then(function (subs) {
        box.innerHTML = "";
        if (!subs.length) return T.empty(box, "No assigned subjects", "When the registrar assigns a subject to you it appears here.");
        box.appendChild(h("ul", { class: "t-cards" }, subs.map(function (s) {
          return h("li", { class: "t-card cut-frame" }, [
            h("p", { class: "cr-eyebrow" }, s.code + (s.units != null ? " · " + unitsText(s.units) : "")),
            h("h2", { class: "t-card__title" }, h("a", { href: R.subjects + "?id=" + encodeURIComponent(s.id) }, s.title)),
            h("p", { class: "text-muted t-card__desc" }, s.description),
            h("dl", { class: "t-card__facts" }, [
              h("div", null, [h("dt", null, "Sections"), h("dd", null, s.sections.length ? s.sections.join(", ") : "None yet")]),
              h("div", null, [h("dt", null, "Students"), h("dd", null, String(s.studentCount))]),
              h("div", null, [h("dt", null, "Assigned by"), h("dd", null, s.assignedBy)]),
            ]),
          ]);
        })));
      });
    });
  }

  function detail(ctx, id) {
    var box = h("div");
    ctx.root.appendChild(box);
    T.loadRegion(box, "Loading subject", function () {
      return api.getSubject(ctx.token, id).then(function (d) {
        box.innerHTML = "";
        var s = d.subject;
        document.title = s.code + " · My Subjects · Teacher Portal";
        box.appendChild(T.pageHead(s.code + " — " + s.title, s.description, [
          h("a", { class: "btn btn--ghost btn--sm", href: R.subjects }, "All subjects"),
          h("a", { class: "btn btn--ghost btn--sm", href: R.reports + "?subject=" + encodeURIComponent(s.id) }, "Subject report"),
          api.isMock() ? null : T.btn(s.units != null ? "Change units" : "Set units", { onClick: function () { editUnits(ctx, s); } }),
        ]));
        box.appendChild(T.kv([["Units", s.units != null ? unitsText(s.units) : "Not set"], ["Academic year", s.academicYear], ["Semester", s.semester],
          ["Assigned by", s.assignedBy], ["Assigned", ui.formatDate(s.assignedAt)], ["Announcements", String(d.announcementCount)]]));

        box.appendChild(T.section("Your sections", d.classes.length ? T.table([
          { label: "Section", render: function (c) { return h("a", { href: R.classes + "?id=" + encodeURIComponent(c.id) }, c.section); } },
          { label: "Status", render: function (c) { return T.statusChip(c.status); } },
          { label: "Students", num: true, render: function (c) { return String(c.studentCount); } },
          { label: "Schedule", render: function (c) { return c.schedule || "Not set"; } },
          { label: "Exams", num: true, render: function (c) { return String(c.examCount); } },
          { label: "Open", render: function (c) { return h("div", { class: "t-row-actions" }, [
            h("a", { class: "btn btn--ghost btn--sm", href: T.links.students(c.id) }, "Students"),
            h("a", { class: "btn btn--ghost btn--sm", href: T.links.cls(c.id) }, "Class page")]); } },
        ], d.classes, { label: "Sections" }) : emptyNode("No sections", "You have no class sections in this subject yet.")));

        box.appendChild(T.section("Examinations", d.exams.length ? T.table([
          { label: "Title", render: function (e) { return h("a", { href: T.links.exam(e) }, e.title); } },
          { label: "Type", render: function (e) { return e.type; } },
          { label: "Section", render: function (e) { return e.section; } },
          { label: "Opens", render: function (e) { return e.availableAt ? T.dayTime(e.availableAt) : "Not set"; } },
          { label: "Status", render: function (e) { return T.statusChip(e.status); } },
        ], d.exams, { label: "Examinations" }) : emptyNode("No examinations", "Create one in the Examination Center."),
        { actions: [h("a", { class: "btn btn--ghost btn--sm", href: R.exams }, "Examination Center")] }));
      });
    });
  }

  function emptyNode(title, text) { var d = h("div"); T.empty(d, title, text); return d; }

  function unitsText(u) { return u + (Number(u) === 1 ? " unit" : " units"); }

  /* Units are kept per teacher and subject (also filled from a load out's UNITS column). */
  function editUnits(ctx, s) {
    var units = T.field({ label: "Units", type: "number", value: s.units != null ? String(s.units) : "", min: 0.5, max: 10, step: 0.5,
      hint: "From 0.5 to 10, in whole or half units. Leave empty to clear." });
    T.dialog({ title: "Units for " + s.code, eyebrow: "My Subjects", body: h("div", { class: "stack" }, [units.wrap]),
      actions: [{ label: "Cancel" }, { label: "Save", primary: true, onClick: function () {
        var v = String(units.input.value || "").trim();
        ui.setFieldError(units.input, "");
        if (v && !(/^\d{1,2}(\.[05])?$/.test(v) && +v >= 0.5 && +v <= 10)) {
          ui.setFieldError(units.input, "Enter 0.5 to 10, in whole or half units.");
          return Promise.reject(new ExamApp.ApiError("VALIDATION", "Enter 0.5 to 10, in whole or half units."));
        }
        return api.setSubjectUnits(ctx.token, [{ subjectId: s.id, units: v }]).then(function (out) {
          if (out.skipped && out.skipped.length) throw new ExamApp.ApiError("NOT_FOUND", "This subject is no longer assigned to you.");
          T.announce(v ? "Units saved." : "Units cleared.");
          window.location.reload();
        });
      } }] });
  }

  T.page("subjects", function (ctx) {
    var id = T.param("id");
    if (id) detail(ctx, id); else list(ctx);
  });
})(window.ExamApp);
